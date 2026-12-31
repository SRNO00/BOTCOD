import crypto from 'node:crypto';
import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import Character from '../models/Character.js';
import CharacterWallet from '../models/CharacterWallet.js';
import ShopItem from '../models/ShopItem.js';
import PlayerInventory from '../models/PlayerInventory.js';
import { CharacterPayroll } from '../models/PayrollAndTax.js';
import DailyQuest from '../models/DailyQuest.js';
import { getActiveCharacter } from './char.js';
import { buildProfilePanel, formatRoleplayClock } from './profile.js';
import { GAME_META, getGameConfig } from './gamble.js';
import { getOrCreateCurrentDraw, announceLotteryResult } from './lottery.js';
import { LotteryDraw } from '../models/LotteryData.js';
import { getRoleplayDateTime } from '../utils/rpTime.js';
import { PET_SPECIES, getPetPrice } from './pet.js';
import { runAutomatedPayrollAndTax, getPersonalBrackets } from './payroll_tax.js';
import { Mission, MissionProgress } from '../models/Mission.js';
import { TravelLocation, TravelSettings } from '../models/TravelLocation.js';
import { ForageZone, ForageCooldown } from '../models/ForageZone.js';

// ============================================================================
// รวมระบบภารกิจ (Mission Admin), เดินทาง (Travel Admin) และหาของ (Forage Admin)
// ============================================================================

function getCancelFee(mission) {
  const fee = Number(mission?.cancelFee);
  if (!Number.isFinite(fee) || fee <= 0) return 0;
  return Math.floor(fee);
}

export function buildStaffMissionButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('staff_mission_menu')
      .setLabel('📜 ระบบภารกิจ (กระดานเควส)')
      .setStyle(ButtonStyle.Primary)
  );
}

export async function handleStaffMissionInteraction(interaction) {
  const customId = interaction.customId || '';
  const isMissionBtnOrSelect = customId.startsWith('staff_mission_');
  const isMissionModal = interaction.isModalSubmit() && customId.startsWith('staff_modal:mission:');
  if (!isMissionBtnOrSelect && !isMissionModal) return false;

  const guildId = interaction.guild.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  if (interaction.isStringSelectMenu() && customId === 'staff_mission_pick_manage') {
    const missionId = interaction.values[0];
    const m = await Mission.findById(missionId).lean();
    if (!m) {
      await interaction.update({ content: '❌ ไม่พบภารกิจนี้แล้ว', components: [] });
      return true;
    }

    const cancelFee = getCancelFee(m);
    const receiverText = m.receiverUserId
      ? `<@${m.receiverUserId}>`
      : m.receiverRoleId
        ? `<@&${m.receiverRoleId}>`
        : '*ไม่ได้ระบุ*';

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`staff_mission_edit:${m._id}`).setLabel('✏️ แก้ไขรายละเอียด/โควต้า').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`staff_mission_set_recv_user:${m._id}`).setLabel('👤 ตั้งสตาฟรับของ').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`staff_mission_set_recv_role:${m._id}`).setLabel('👥 ตั้งยศรับของ').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`staff_mission_set_allow_role:${m._id}`).setLabel('🔒 ตั้งยศที่รับได้').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`staff_mission_set_reward_role:${m._id}`).setLabel('🏅 ตั้งยศรางวัล').setStyle(ButtonStyle.Secondary)
    );

    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`staff_mission_cancel_fee:${m._id}`).setLabel('💸 ตั้งค่าปรับยกเลิก').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`staff_mission_toggle:${m._id}`).setLabel(m.enabled ? '🔴 ปิดภารกิจชั่วคราว' : '🟢 เปิดภารกิจ').setStyle(m.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`staff_mission_delete:${m._id}`).setLabel('🗑️ ลบภารกิจถาวร').setStyle(ButtonStyle.Danger)
    );

    await interaction.update({
      content:
        `### 📜 จัดการภารกิจ: ${m.title}\n` +
        `• **สถานะ:** ${m.enabled ? '🟢 เปิดใช้งาน' : '🔴 ปิดใช้งาน'}\n` +
        `• **ต้องส่ง:** **${m.requiredItemName}** × \`${m.requiredQty}\`\n` +
        `• **เงินรางวัล:** ${currencyIcon} \`${m.rewardMoney.toLocaleString()}\` ${currencyName}\n` +
        `• **โควต้าต่อตัวละคร:** \`${m.stock === -1 ? 'ไม่จำกัด' : `${m.stock} รอบ/ตัวละคร`}\`\n` +
        `• **ค่าปรับยกเลิก:** ${cancelFee > 0 ? `${currencyIcon} \`${cancelFee.toLocaleString()}\` ${currencyName}` : '`0` (ยกเลิกฟรี)'}\n` +
        `• **ผู้รับของ:** ${receiverText}\n` +
        `• **ยศที่รับได้:** ${m.allowedRoleId ? `<@&${m.allowedRoleId}>` : 'ทุกคน'}\n` +
        `• **ยศรางวัล:** ${m.rewardRoleId ? `<@&${m.rewardRoleId}>` : 'ไม่มี'}`,
      components: [row1, row2],
    });
    return true;
  }

  if (interaction.isUserSelectMenu()) {
    if (customId.startsWith('staff_mission_recv_user_sel:')) {
      const missionId = customId.split(':')[1];
      const pickedUserId = interaction.values[0];
      const m = await Mission.findByIdAndUpdate(missionId, { $set: { receiverUserId: pickedUserId, receiverRoleId: null } }, { returnDocument: 'after' });
      await interaction.update({ content: `✅ ตั้งผู้รับของภารกิจ **${m?.title}** เป็น <@${pickedUserId}> เรียบร้อยแล้ว!`, components: [] });
      return true;
    }

    if (customId === 'staff_mission_reset_user_sel') {
      const pickedUserId = interaction.values[0];
      const member = await interaction.guild.members.fetch(pickedUserId).catch(() => null);
      const char = await getActiveCharacter(guildId, pickedUserId, member);
      if (!char) {
        await interaction.update({ content: `❌ <@${pickedUserId}> ยังไม่มีตัวละครที่อนุมัติ`, components: [] });
        return true;
      }
      await MissionProgress.deleteMany({ guildId, characterId: char._id });
      await interaction.update({ content: `✅ รีเซ็ตประวัติภารกิจทั้งหมดของ **${char.name}** (<@${pickedUserId}>) เรียบร้อยแล้ว!`, components: [] });
      return true;
    }
  }

  if (interaction.isRoleSelectMenu() && customId.startsWith('staff_mission_role_sel:')) {
    const [, field, missionId] = customId.split(':');
    const roleId = interaction.values[0];
    const update = {};
    let label = '';
    if (field === 'recv') { update.receiverRoleId = roleId; update.receiverUserId = null; label = 'ยศผู้รับของ'; }
    else if (field === 'allow') { update.allowedRoleId = roleId; label = 'ยศที่รับภารกิจได้'; }
    else if (field === 'reward') { update.rewardRoleId = roleId; label = 'ยศรางวัลเมื่อส่งสำเร็จ'; }
    const m = await Mission.findByIdAndUpdate(missionId, { $set: update }, { returnDocument: 'after' });
    await interaction.update({ content: `✅ ตั้งค่า **${label}** ของภารกิจ **${m?.title}** เป็น <@&${roleId}> เรียบร้อยแล้ว!`, components: [] });
    return true;
  }

  if (interaction.isButton()) {
    if (customId === 'staff_mission_menu') {
      const missions = await Mission.find({ guildId }).sort({ createdAt: -1 }).lean();
      const preview = missions.length
        ? missions.slice(0, 15).map((m, i) => {
            const fee = getCancelFee(m);
            const feeTag = fee > 0 ? `\`${fee.toLocaleString()}\`` : '`ฟรี`';
            return `**${i + 1}.** ${m.enabled ? '🟢' : '🔴'} **${m.title}** — ส่ง \`${m.requiredItemName}\` x${m.requiredQty} | รางวัล \`${m.rewardMoney}\` | โควต้า: \`${m.stock === -1 ? 'ไม่จำกัด' : `${m.stock} รอบ/คน`}\` | ค่ายกเลิก: ${feeTag}`;
          }).join('\n')
        : '*ยังไม่มีภารกิจในระบบ กดปุ่ม **➕ สร้างภารกิจใหม่** เพื่อเริ่มต้น*';

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('staff_mission_create').setLabel('➕ สร้างภารกิจใหม่').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('staff_mission_reset_menu').setLabel('🔄 รีเซ็ตประวัติผู้เล่น').setStyle(ButtonStyle.Secondary)
      );
      const components = [row];
      if (missions.length > 0) {
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId('staff_mission_pick_manage')
              .setPlaceholder('เลือกภารกิจที่ต้องการแก้ไข / ตั้งผู้รับของ / เปิด-ปิด / ลบ...')
              .addOptions(missions.slice(0, 25).map((m) => ({
                label: `${m.enabled ? '🟢' : '🔴'} ${m.title}`.slice(0, 100),
                description: `ส่ง ${m.requiredItemName} x${m.requiredQty} | รางวัล ${m.rewardMoney} ${currencyName}`.slice(0, 100),
                value: m._id.toString(),
              })))
          )
        );
      }
      await interaction.reply({ content: `### 📜 จัดการระบบภารกิจ (ทั้งหมด ${missions.length} รายการ)\n${preview}`, components, flags: [MessageFlags.Ephemeral] });
      return true;
    }

    if (customId === 'staff_mission_create') {
      const modal = new ModalBuilder().setCustomId('staff_modal:mission:create').setTitle('➕ สร้างภารกิจใหม่').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_title').setLabel('ชื่อภารกิจ').setStyle(TextInputStyle.Short).setPlaceholder('เช่น หาสมุนไพรแผดตะวัน').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_item').setLabel('ชื่อไอเท็มที่ต้องส่ง (ตรงกับในกระเป๋า)').setStyle(TextInputStyle.Short).setPlaceholder('เช่น สมุนไพรแผดตะวัน').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_qty').setLabel('จำนวนไอเท็มที่ต้องส่ง (ตัวเลข)').setStyle(TextInputStyle.Short).setValue('1').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_reward').setLabel('เงินรางวัล (ตัวเลข)').setStyle(TextInputStyle.Short).setValue('100').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_stock').setLabel('โควต้าต่อตัวละคร (-1 = ไม่จำกัด)').setStyle(TextInputStyle.Short).setValue('-1').setRequired(true))
      );
      await interaction.showModal(modal);
      return true;
    }

    if (customId.startsWith('staff_mission_edit:')) {
      const m = await Mission.findById(customId.split(':')[1]);
      if (!m) { await interaction.reply({ content: '❌ ไม่พบภารกิจนี้แล้ว', flags: [MessageFlags.Ephemeral] }); return true; }
      const modal = new ModalBuilder().setCustomId(`staff_modal:mission:edit:${m._id}`).setTitle(`✏️ แก้ไข: ${m.title}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_title').setLabel('ชื่อภารกิจ').setStyle(TextInputStyle.Short).setValue(m.title).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_item').setLabel('ชื่อไอเท็มที่ต้องส่ง').setStyle(TextInputStyle.Short).setValue(m.requiredItemName).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_qty').setLabel('จำนวนไอเท็มที่ต้องส่ง').setStyle(TextInputStyle.Short).setValue(String(m.requiredQty)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_reward').setLabel('เงินรางวัล').setStyle(TextInputStyle.Short).setValue(String(m.rewardMoney)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('m_stock').setLabel('โควต้าต่อตัวละคร (-1 = ไม่จำกัด, 0 = ปิด)').setStyle(TextInputStyle.Short).setValue(String(m.stock)).setRequired(true))
      );
      await interaction.showModal(modal);
      return true;
    }

    if (customId.startsWith('staff_mission_cancel_fee:')) {
      const m = await Mission.findById(customId.split(':')[1]).lean();
      if (!m) { await interaction.reply({ content: '❌ ไม่พบภารกิจนี้แล้ว', flags: [MessageFlags.Ephemeral] }); return true; }
      const currentFee = getCancelFee(m);
      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:mission:cancel_fee:${m._id}`)
        .setTitle(`💸 ค่าปรับยกเลิก: ${m.title}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_cancel_fee')
              .setLabel('ค่าปรับยกเลิก (ตัวเลข, 0 = ยกเลิกฟรี)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(currentFee))
              .setPlaceholder('เช่น 0, 50, 200')
              .setRequired(true)
          )
        );
      await interaction.showModal(modal);
      return true;
    }

    if (customId.startsWith('staff_mission_set_recv_user:')) {
      const missionId = customId.split(':')[1];
      await interaction.update({ content: '👤 **เลือกสตาฟ/ผู้เล่นที่จะได้รับของภารกิจเข้ากระเป๋า:**', components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`staff_mission_recv_user_sel:${missionId}`).setPlaceholder('เลือกผู้รับของภารกิจ...').setMinValues(1).setMaxValues(1))] });
      return true;
    }

    if (customId.startsWith('staff_mission_set_recv_role:') || customId.startsWith('staff_mission_set_allow_role:') || customId.startsWith('staff_mission_set_reward_role:')) {
      const [prefix, missionId] = customId.split(':');
      const field = prefix.includes('recv') ? 'recv' : prefix.includes('allow') ? 'allow' : 'reward';
      const titleMap = { recv: '👥 **เลือกยศที่จะได้รับของภารกิจเข้ากระเป๋า:**', allow: '🔒 **เลือกยศที่สามารถมองเห็นและรับภารกิจนี้ได้:**', reward: '🏅 **เลือกยศรางวัลที่จะมอบให้ผู้เล่นเมื่อส่งสำเร็จ:**' };
      await interaction.update({ content: titleMap[field], components: [new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(`staff_mission_role_sel:${field}:${missionId}`).setPlaceholder('เลือกยศ...').setMinValues(1).setMaxValues(1))] });
      return true;
    }

    if (customId.startsWith('staff_mission_toggle:')) {
      const m = await Mission.findById(customId.split(':')[1]);
      if (!m) { await interaction.update({ content: '❌ ไม่พบภารกิจนี้แล้ว', components: [] }); return true; }
      m.enabled = !m.enabled;
      await m.save();
      await interaction.update({ content: `${m.enabled ? '🟢 เปิดใช้งาน' : '🔴 ปิดใช้งาน'} ภารกิจ **${m.title}** เรียบร้อยแล้ว!`, components: [] });
      return true;
    }

    if (customId.startsWith('staff_mission_delete:')) {
      const m = await Mission.findByIdAndDelete(customId.split(':')[1]);
      if (m) await MissionProgress.deleteMany({ guildId, missionId: m._id });
      await interaction.update({ content: m ? `🗑️ ลบภารกิจ **${m.title}** ออกจากระบบเรียบร้อยแล้ว!` : '❌ ไม่พบภารกิจนี้แล้ว', components: [] });
      return true;
    }

    if (customId === 'staff_mission_reset_menu') {
      await interaction.update({ content: '🔄 **เลือกผู้เล่นที่ต้องการรีเซ็ตประวัติภารกิจทั้งหมดของตัวละครหลัก:**', components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId('staff_mission_reset_user_sel').setPlaceholder('เลือกผู้เล่น...').setMinValues(1).setMaxValues(1))] });
      return true;
    }
  }

  if (isMissionModal) {
    const [, , mode, param1] = customId.split(':');

    if (mode === 'cancel_fee') {
      const rawFeeStr = interaction.fields.getTextInputValue('m_cancel_fee').trim();
      const cancelFee = /^\d+$/.test(rawFeeStr) ? parseInt(rawFeeStr, 10) : NaN;
      if (!Number.isSafeInteger(cancelFee) || cancelFee < 0) {
        await interaction.reply({ content: '❌ กรุณากรอกค่าปรับเป็นตัวเลขจำนวนเต็ม 0 ขึ้นไป', flags: [MessageFlags.Ephemeral] });
        return true;
      }
      const m = await Mission.findByIdAndUpdate(
        param1,
        { $set: { cancelFee } },
        { returnDocument: 'after', strict: false }
      ).lean();
      await interaction.reply({
        content: m
          ? `✅ ตั้งค่าปรับยกเลิกของภารกิจ **${m.title}** เป็น ${cancelFee > 0 ? `${currencyIcon} \`${cancelFee.toLocaleString()}\` ${currencyName}` : '**ฟรี (0)**'} เรียบร้อยแล้ว!`
          : '❌ ไม่พบภารกิจนี้แล้ว',
        flags: [MessageFlags.Ephemeral],
      });
      return true;
    }

    const title = interaction.fields.getTextInputValue('m_title').trim();
    const requiredItemName = interaction.fields.getTextInputValue('m_item').trim();
    const requiredQty = Math.max(1, parseInt(interaction.fields.getTextInputValue('m_qty'), 10) || 1);
    const rewardMoney = Math.max(0, parseInt(interaction.fields.getTextInputValue('m_reward'), 10) || 0);
    const rawStock = parseInt(interaction.fields.getTextInputValue('m_stock'), 10);
    const stock = isNaN(rawStock) || rawStock < -1 ? -1 : rawStock;

    if (mode === 'create') {
      await Mission.create({ guildId, title, requiredItemName, requiredQty, rewardMoney, stock, enabled: true });
      await interaction.reply({ content: `✅ สร้างภารกิจ **${title}** เรียบร้อยแล้ว!\n• ต้องส่ง: **${requiredItemName}** × \`${requiredQty}\`\n• เงินรางวัล: ${currencyIcon} \`${rewardMoney.toLocaleString()}\` ${currencyName}\n• โควต้าต่อตัวละคร: \`${stock === -1 ? 'ไม่จำกัด' : `${stock} รอบ/ตัวละคร`}\``, flags: [MessageFlags.Ephemeral] });
      return true;
    }
    if (mode === 'edit') {
      const m = await Mission.findByIdAndUpdate(param1, { $set: { title, requiredItemName, requiredQty, rewardMoney, stock } }, { returnDocument: 'after' });
      await interaction.reply({ content: m ? `✅ อัปเดตภารกิจ **${m.title}** เรียบร้อยแล้ว!\n• โควต้าต่อตัวละคร: \`${m.stock === -1 ? 'ไม่จำกัด' : `${m.stock} รอบ/ตัวละคร`}\`` : '❌ ไม่พบภารกิจนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      return true;
    }
  }

  return false;
}

// ============================================================================
// ระบบเดินทาง (Travel Admin)
// ============================================================================
const travelPendingCreate = new Map();

export function buildStaffTravelButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('staff_travel_menu')
      .setLabel('🧭 ระบบเดินทาง (เปลี่ยนยศ)')
      .setStyle(ButtonStyle.Primary)
  );
}

async function renderTravelAdminReply(guildId, mode = 'reply', interaction) {
  const config = await GuildConfig.findOne({ guildId });
  const currencyIcon = config?.currencyIcon || '🪙';
  const locations = await TravelLocation.find({ guildId }).sort({ group: 1, name: 1 });
  const settings = await TravelSettings.findOne({ guildId });
  const logText = settings?.logChannelId ? `<#${settings.logChannelId}>` : '*ยังไม่ได้กำหนด*';

  const lines = locations.length
    ? locations.map((l, i) => `**${i + 1}.** ${l.icon} **${l.name}** [${l.group}] (${l.isOpen ? '🟢 เปิด' : '🔴 ปิด'}) — ยศ: <@&${l.roleId}> | ราคา: ${l.cost > 0 ? `${currencyIcon}\`${l.cost}\`` : 'ฟรี'} | CD: \`${l.cooldownSec}s\``).join('\n')
    : '*ยังไม่มีสถานที่เดินทางในระบบ กดปุ่ม **➕ เพิ่มสถานที่ใหม่** เพื่อเริ่มต้น*';

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('staff_travel_add').setLabel('➕ เพิ่มสถานที่ใหม่').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('staff_travel_set_log').setLabel('📢 เลือกห้อง Log เดินทาง').setStyle(ButtonStyle.Secondary)
  );
  const components = [row1];
  if (locations.length > 0) {
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('staff_travel_manage_select')
          .setPlaceholder('เลือกสถานที่เพื่อ แก้ไข / เปิด-ปิด / เปลี่ยนยศ / ลบ...')
          .addOptions(locations.slice(0, 25).map((l) => ({
            label: `${l.icon} ${l.name} (${l.group})`.slice(0, 100),
            description: `${l.isOpen ? 'เปิดอยู่' : 'ปิดอยู่'} | ค่าเดินทาง ${l.cost} | CD ${l.cooldownSec}s`.slice(0, 100),
            value: l._id.toString(),
          })))
      )
    );
  }
  const payload = {
    content: `### 🧭 จัดการระบบเดินทาง (เปลี่ยนยศอัตโนมัติ)\n• **ห้องแจ้งเตือนการเดินทาง:** ${logText}\n• *สถานที่ที่มีชื่อ **กลุ่มพื้นที่** เดียวกัน จะถอดยศเก่าออกและแทนที่ด้วยยศใหม่ให้อัตโนมัติ*\n\n${lines}`,
    components,
    flags: mode === 'reply' ? [MessageFlags.Ephemeral] : undefined,
  };
  return mode === 'update' ? interaction.update(payload) : interaction.reply(payload);
}

export async function handleStaffTravelInteraction(interaction) {
  const id = interaction.customId;
  if (!id || !id.startsWith('staff_travel_')) return false;
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  if (interaction.isButton() && id === 'staff_travel_menu') { await renderTravelAdminReply(guildId, 'reply', interaction); return true; }
  if (interaction.isButton() && id === 'staff_travel_add') {
    const modal = new ModalBuilder().setCustomId('staff_travel_modal_add').setTitle('➕ เพิ่มสถานที่เดินทางใหม่').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('ชื่อสถานที่ (เช่น ทวีปตะวันออก)').setStyle(TextInputStyle.Short).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('group').setLabel('กลุ่มพื้นที่ (เช่น ทวีป หรือ เมือง)').setStyle(TextInputStyle.Short).setValue('ทวีป').setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('desc').setLabel('คำอธิบายสถานที่สั้นๆ').setStyle(TextInputStyle.Short).setValue('เดินทางไปยังพื้นที่นี้').setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cost').setLabel('ค่าเดินทาง (ใส่ 0 ถ้าฟรี)').setStyle(TextInputStyle.Short).setValue('0').setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cooldown').setLabel('คูลดาวน์ (วินาที, 0=ไม่มี)').setStyle(TextInputStyle.Short).setValue('0').setRequired(true))
    );
    await interaction.showModal(modal);
    return true;
  }
  if (interaction.isModalSubmit() && id === 'staff_travel_modal_add') {
    const name = interaction.fields.getTextInputValue('name').trim();
    const group = interaction.fields.getTextInputValue('group').trim() || 'ทวีป';
    const description = interaction.fields.getTextInputValue('desc').trim() || 'พื้นที่เดินทาง';
    const cost = Math.max(0, parseInt(interaction.fields.getTextInputValue('cost'), 10) || 0);
    const cooldownSec = Math.max(0, parseInt(interaction.fields.getTextInputValue('cooldown'), 10) || 0);
    travelPendingCreate.set(userId, { name, group, description, cost, cooldownSec });
    await interaction.reply({ content: `🏷️ ขั้นตอนสุดท้าย: เลือก **ยศ Discord** สำหรับสถานที่ **${name}** *(กลุ่ม: ${group})*`, components: [new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('staff_travel_pick_role_new').setPlaceholder('เลือกยศ Discord ที่ผูกกับสถานที่นี้...').setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    return true;
  }
  if (interaction.isRoleSelectMenu() && id === 'staff_travel_pick_role_new') {
    const data = travelPendingCreate.get(userId);
    if (!data) { await interaction.update({ content: '⚠️ ข้อมูลการสร้างหมดอายุ กรุณากดเพิ่มสถานที่ใหม่อีกครั้ง', components: [] }); return true; }
    const roleId = interaction.values[0];
    await TravelLocation.create({ guildId, name: data.name, group: data.group, description: data.description, cost: data.cost, cooldownSec: data.cooldownSec, roleId, isOpen: true });
    travelPendingCreate.delete(userId);
    await interaction.update({ content: `✅ สร้างสถานที่ **${data.name}** *(กลุ่ม: ${data.group})* ผูกกับยศ <@&${roleId}> เรียบร้อยแล้ว!`, components: [] });
    return true;
  }
  if (interaction.isStringSelectMenu() && id === 'staff_travel_manage_select') {
    const loc = await TravelLocation.findOne({ _id: interaction.values[0], guildId });
    if (!loc) { await interaction.update({ content: '⚠️ ไม่พบสถานที่นี้', components: [] }); return true; }
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`staff_travel_edit:${loc._id}`).setLabel('✏️ แก้ไขข้อมูล').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`staff_travel_change_role:${loc._id}`).setLabel('🏷️ เปลี่ยนยศที่ผูก').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`staff_travel_toggle:${loc._id}`).setLabel(loc.isOpen ? '🔴 ปิดเดินทาง' : '🟢 เปิดเดินทาง').setStyle(loc.isOpen ? ButtonStyle.Danger : ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`staff_travel_delete:${loc._id}`).setLabel('🗑️ ลบสถานที่').setStyle(ButtonStyle.Danger)
    );
    await interaction.reply({ content: `⚙️ **จัดการสถานที่:** ${loc.icon} **${loc.name}** [${loc.group}]\n• ยศที่ผูก: <@&${loc.roleId}> | ค่าเดินทาง: \`${loc.cost}\` | คูลดาวน์: \`${loc.cooldownSec}s\` | สถานะ: ${loc.isOpen ? '🟢 เปิด' : '🔴 ปิด'}`, components: [row], flags: [MessageFlags.Ephemeral] });
    return true;
  }
  if (interaction.isButton() && id.startsWith('staff_travel_edit:')) {
    const loc = await TravelLocation.findOne({ _id: id.split(':')[1], guildId });
    if (!loc) { await interaction.reply({ content: '⚠️ ไม่พบสถานที่นี้', flags: [MessageFlags.Ephemeral] }); return true; }
    const modal = new ModalBuilder().setCustomId(`staff_travel_modal_edit:${loc._id}`).setTitle(`✏️ แก้ไข: ${loc.name}`.slice(0, 45)).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('ชื่อสถานที่').setStyle(TextInputStyle.Short).setValue(loc.name).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('group').setLabel('กลุ่มพื้นที่').setStyle(TextInputStyle.Short).setValue(loc.group).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('desc').setLabel('คำอธิบายสถานที่').setStyle(TextInputStyle.Short).setValue(loc.description).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cost').setLabel('ค่าเดินทาง (0 = ฟรี)').setStyle(TextInputStyle.Short).setValue(String(loc.cost)).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cooldown').setLabel('คูลดาวน์ (วินาที)').setStyle(TextInputStyle.Short).setValue(String(loc.cooldownSec)).setRequired(true))
    );
    await interaction.showModal(modal);
    return true;
  }
  if (interaction.isModalSubmit() && id.startsWith('staff_travel_modal_edit:')) {
    const name = interaction.fields.getTextInputValue('name').trim();
    const group = interaction.fields.getTextInputValue('group').trim() || 'ทวีป';
    const description = interaction.fields.getTextInputValue('desc').trim() || 'พื้นที่เดินทาง';
    const cost = Math.max(0, parseInt(interaction.fields.getTextInputValue('cost'), 10) || 0);
    const cooldownSec = Math.max(0, parseInt(interaction.fields.getTextInputValue('cooldown'), 10) || 0);
    await TravelLocation.findOneAndUpdate({ _id: id.split(':')[1], guildId }, { $set: { name, group, description, cost, cooldownSec } });
    await interaction.reply({ content: `✅ อัปเดตสถานที่ **${name}** เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    return true;
  }
  if (interaction.isButton() && id.startsWith('staff_travel_change_role:')) {
    await interaction.update({ content: '🏷️ เลือกยศ Discord ใหม่ที่ต้องการผูกกับสถานที่นี้:', components: [new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(`staff_travel_pick_role_edit:${id.split(':')[1]}`).setPlaceholder('เลือกยศ Discord ใหม่สำหรับสถานที่นี้...').setMinValues(1).setMaxValues(1))] });
    return true;
  }
  if (interaction.isRoleSelectMenu() && id.startsWith('staff_travel_pick_role_edit:')) {
    const loc = await TravelLocation.findOneAndUpdate({ _id: id.split(':')[1], guildId }, { $set: { roleId: interaction.values[0] } }, { returnDocument: 'after' });
    await interaction.update({ content: `✅ เปลี่ยนยศของ **${loc?.name || 'สถานที่'}** เป็น <@&${interaction.values[0]}> เรียบร้อยแล้ว!`, components: [] });
    return true;
  }
  if (interaction.isButton() && id.startsWith('staff_travel_toggle:')) {
    const loc = await TravelLocation.findOne({ _id: id.split(':')[1], guildId });
    if (!loc) return true;
    loc.isOpen = !loc.isOpen;
    await loc.save();
    await interaction.update({ content: `✅ สถานที่ **${loc.name}** ถูกเปลี่ยนสถานะเป็น **${loc.isOpen ? '🟢 เปิดให้เดินทาง' : '🔴 ปิดให้เดินทาง'}** เรียบร้อยแล้ว!`, components: [] });
    return true;
  }
  if (interaction.isButton() && id.startsWith('staff_travel_delete:')) {
    const loc = await TravelLocation.findOneAndDelete({ _id: id.split(':')[1], guildId });
    await interaction.update({ content: `🗑️ ลบสถานที่ **${loc?.name || ''}** ออกจากระบบเรียบร้อยแล้ว!`, components: [] });
    return true;
  }
  if (interaction.isButton() && id === 'staff_travel_set_log') {
    await interaction.reply({ content: '📢 เลือกห้องสำหรับส่งแจ้งเตือนเมื่อมีลูกโรลเดินทาง:', components: [new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('staff_travel_pick_log_channel').setPlaceholder('เลือกห้องแชทสำหรับแจ้งเตือนการเดินทาง...').setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    return true;
  }
  if (interaction.isChannelSelectMenu() && id === 'staff_travel_pick_log_channel') {
    await TravelSettings.findOneAndUpdate({ guildId }, { $set: { logChannelId: interaction.values[0] } }, { upsert: true });
    await interaction.update({ content: `✅ ตั้งค่าห้อง Log การเดินทางเป็น <#${interaction.values[0]}> เรียบร้อยแล้ว!`, components: [] });
    return true;
  }
  return false;
}


// ============================================================================
// รวมระบบหาของ (Forage Admin) ไว้ในไฟล์ staff.js โดยตรง — เชื่อมกับคลังไอเทม (ShopItem)
// ============================================================================
const forageResetCdState = new Map();
const FORAGE_PICKER_PAGE_SIZE = 25;
const LEADING_EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\uFE0F|\u200D(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}))*/u;

function formatForageItem(emoji, name) {
  const cleanName = (name || '').trim();
  const cleanEmoji = (emoji || '').trim();
  if (!cleanEmoji || cleanName.startsWith(cleanEmoji)) return cleanName;
  if (LEADING_EMOJI_RE.test(cleanName) && (cleanEmoji === '📦' || cleanEmoji === '🎁')) {
    return cleanName;
  }
  return `${cleanEmoji} ${cleanName}`;
}

function buildShopItemMaps(shopItems) {
  const byId = new Map();
  const byName = new Map();
  for (const s of shopItems) {
    byId.set(s._id.toString(), s);
    byName.set((s.name || '').trim().toLowerCase(), s);
  }
  return { byId, byName };
}

function findLinkedShopItem(entry, shopById, shopByName) {
  if (entry?.itemId) {
    const byId = shopById.get(entry.itemId.toString());
    if (byId) return byId;
  }
  const nameKey = (entry?.name || '').trim().toLowerCase();
  return nameKey ? shopByName.get(nameKey) || null : null;
}

function findZoneItemForShop(zoneItems, shopItem) {
  const shopIdStr = shopItem._id.toString();
  const nameKey = (shopItem.name || '').trim().toLowerCase();
  return zoneItems.find(
    (i) =>
      (i.itemId && i.itemId.toString() === shopIdStr) ||
      (i.name || '').trim().toLowerCase() === nameKey
  );
}

function findZoneItemIndexByToken(items, token) {
  if (token.startsWith('idx_')) {
    const i = parseInt(token.slice(4), 10);
    return Number.isNaN(i) ? -1 : i;
  }
  return items.findIndex((item) => item._id && item._id.toString() === token);
}

function resolveZoneDisplay(entry, linked) {
  const displayName = linked ? linked.name : entry.name;
  const displayEmoji =
    entry.emoji && entry.emoji !== '🎁' && entry.emoji !== '📦'
      ? entry.emoji
      : linked?.icon || entry.emoji || '🎁';
  return formatForageItem(displayEmoji, displayName);
}

function buildForageRateModal({ customId, title, chance = 10, minQty = 1, maxQty = 1, emoji = '🎁' }) {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('item_chance')
          .setLabel('เรท / น้ำหนักการออก (เช่น 10 หรือ 0.5)')
          .setStyle(TextInputStyle.Short)
          .setValue(String(chance))
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('item_min')
          .setLabel('จำนวนต่ำสุดต่อครั้ง')
          .setStyle(TextInputStyle.Short)
          .setValue(String(minQty))
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('item_max')
          .setLabel('จำนวนสูงสุดต่อครั้ง')
          .setStyle(TextInputStyle.Short)
          .setValue(String(maxQty))
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('item_emoji')
          .setLabel('อิโมจิหน้าชื่อ (เว้นว่างใช้จากคลัง)')
          .setStyle(TextInputStyle.Short)
          .setValue(String(emoji || ''))
          .setRequired(false)
      )
    );
}

export function buildStaffForageButton() {
  return new ButtonBuilder()
    .setCustomId('staff_forage_menu')
    .setLabel('🎲 ระบบหาของ (ตั้งค่า/%)')
    .setStyle(ButtonStyle.Primary);
}

async function renderForageZoneDetail(guildId, channelId, mode = 'update', interaction) {
  const zone = await ForageZone.findOne({ guildId, channelId });
  if (!zone) {
    const payload = { content: `⚠️ ยังไม่มีการตั้งค่าระบบหาของในห้อง <#${channelId}>`, components: [] };
    return mode === 'update' ? interaction.update(payload) : interaction.reply({ ...payload, flags: [MessageFlags.Ephemeral] });
  }

  const shopItems = await ShopItem.find({ guildId });
  const { byId: shopById, byName: shopByName } = buildShopItemMaps(shopItems);

  const totalWeight = zone.items.reduce((s, i) => s + (Number(i.chance) || 0), 0);
  const sortedItems = [...zone.items].sort((a, b) => (Number(b.chance) || 0) - (Number(a.chance) || 0));

  let unlinkedCount = 0;
  const linesArr = sortedItems.map((i) => {
    const linked = findLinkedShopItem(i, shopById, shopByName);
    if (!linked) unlinkedCount++;
    const label = resolveZoneDisplay(i, linked);
    const actual = totalWeight > 0 ? (((Number(i.chance) || 0) / totalWeight) * 100).toFixed(2) : '0.00';
    const qtyText = i.minQty === i.maxQty ? `×${i.minQty}` : `×${i.minQty}-${i.maxQty}`;
    const statusTag = linked ? '' : ' ⚠️ *(ไม่พบในคลังสตาฟ)*';
    return `• **${label}** (${qtyText}) — ค่า: \`${i.chance}\` *(โอกาสจริง ${actual}%)*${statusTag}`;
  });

  const warnText = unlinkedCount > 0
    ? `\n• ⚠️ มีไอเทม **${unlinkedCount}** ชิ้นที่ไม่พบในคลังสตาฟ *(ผู้เล่นจะไม่ได้ของชิ้นนั้นเข้ากระเป๋า)*`
    : '';

  const headerText =
    `### 🎲 จัดการระบบหาของ — <#${channelId}>\n` +
    `• **สถานะ:** ${zone.enabled ? '🟢 เปิดใช้งาน' : '🔴 ปิดใช้งาน'} *(เธรด/โพสต์เชื่อมกับห้องหลักอัตโนมัติ)*\n` +
    `• **จำนวนต่อรอบ:** \`${zone.itemsPerRound}\` ชิ้น | **คูลดาวน์:** \`${zone.cooldownMinutes}\` นาที\n` +
    `• **ผลรวมค่าเรททั้งหมด:** \`${totalWeight.toFixed(2)}\`${warnText}\n\n` +
    `**รายการไอเทม (${zone.items.length} ชิ้น):**\n`;

  let bodyLines = '*ยังไม่มีไอเทมในห้องนี้ — กดปุ่ม **➕ เพิ่มจากคลังสตาฟ** เพื่อเลือกของ*';
  if (linesArr.length > 0) {
    bodyLines = '';
    let shownCount = 0;
    for (const line of linesArr) {
      const candidate = bodyLines ? `${bodyLines}\n${line}` : line;
      if (headerText.length + candidate.length > 1900) break;
      bodyLines = candidate;
      shownCount++;
    }
    if (linesArr.length > shownCount) {
      bodyLines += `\n*... และอีก ${linesArr.length - shownCount} ชิ้น (กด "✏️ แก้เรทของในห้อง" หรือ "🗑️ ลบไอเทม" เพื่อดูทั้งหมด)*`;
    }
  }

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`staff_forage_cfg_btn:${channelId}`)
      .setLabel('⚙️ ตั้งค่าช่อง (ชิ้น/CD/เปิด-ปิด)')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`staff_forage_item_add_btn:${channelId}`)
      .setLabel('➕ เพิ่มจากคลังสตาฟ')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`staff_forage_item_edit_menu:${channelId}`)
      .setLabel('✏️ แก้เรทของในห้อง')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(zone.items.length === 0),
    new ButtonBuilder()
      .setCustomId(`staff_forage_item_del_menu:${channelId}`)
      .setLabel('🗑️ ลบไอเทม')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(zone.items.length === 0)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`staff_forage_toggle:${channelId}`)
      .setLabel(zone.enabled ? '🔴 ปิดห้องนี้' : '🟢 เปิดห้องนี้')
      .setStyle(zone.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`staff_forage_reset_cd_ch:${channelId}`)
      .setLabel('🧹 ล้างคูลดาวน์ผู้เล่นในห้องนี้')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`staff_forage_delete_zone:${channelId}`)
      .setLabel('🗑️ ลบการตั้งค่าห้องนี้')
      .setStyle(ButtonStyle.Danger)
  );

  const payload = {
    content: headerText + bodyLines,
    components: [row1, row2],
  };

  if (mode === 'update') return interaction.update(payload);
  return interaction.reply({ ...payload, flags: [MessageFlags.Ephemeral] });
}

async function renderForageShopPicker(guildId, channelId, page = 0, mode = 'update', interaction, searchQuery = '') {
  const zone = await ForageZone.findOne({ guildId, channelId });
  const zoneItems = zone?.items || [];
  const allShopItems = await ShopItem.find({ guildId });

  const q = (searchQuery || '').trim().toLowerCase();
  const filtered = q
    ? allShopItems.filter((it) => (it.name || '').toLowerCase().includes(q))
    : allShopItems;

  if (filtered.length === 0) {
    const btns = [];
    if (q) {
      btns.push(
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_add_btn:${channelId}`)
          .setLabel('🔄 แสดงทั้งหมด')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_search_btn:${channelId}`)
          .setLabel('🔍 ค้นหาใหม่')
          .setStyle(ButtonStyle.Primary)
      );
    }
    btns.push(
      new ButtonBuilder()
        .setCustomId(`staff_forage_open_zone:${channelId}`)
        .setLabel('🔙 กลับหน้าจัดการห้อง')
        .setStyle(ButtonStyle.Secondary)
    );
    const payload = {
      content: q
        ? `⚠️ ไม่พบไอเทมที่มีคำว่า **"${searchQuery}"** ในคลังสตาฟ`
        : '⚠️ ยังไม่มีไอเทมในคลังสตาฟ กรุณากดปุ่ม **🆕 สร้างไอเท็มใหม่** ในแผงควบคุมสตาฟก่อน',
      components: [new ActionRowBuilder().addComponents(btns)],
    };
    return mode === 'update'
      ? interaction.update(payload)
      : interaction.reply({ ...payload, flags: [MessageFlags.Ephemeral] });
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / FORAGE_PICKER_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const pageItems = q
    ? filtered.slice(0, FORAGE_PICKER_PAGE_SIZE)
    : filtered.slice(safePage * FORAGE_PICKER_PAGE_SIZE, (safePage + 1) * FORAGE_PICKER_PAGE_SIZE);

  const select = new StringSelectMenuBuilder()
    .setCustomId(`staff_forage_item_pick_sel:${channelId}`)
    .setPlaceholder(
      q
        ? `เลือกไอเทมจากผลการค้นหา (${pageItems.length} ชิ้น)...`
        : `เลือกไอเทมจากคลังสตาฟ (หน้า ${safePage + 1}/${totalPages})...`
    )
    .addOptions(
      pageItems.map((it) => {
        const existing = findZoneItemForShop(zoneItems, it);
        const label = `${existing ? '✅ ' : ''}${formatForageItem(it.icon, it.name)}`.slice(0, 100);
        const qtyText = existing
          ? (existing.minQty === existing.maxQty ? `×${existing.minQty}` : `×${existing.minQty}-${existing.maxQty}`)
          : '';
        const description = existing
          ? `อยู่ในห้องนี้แล้ว | เรท ${existing.chance} | ${qtyText}`.slice(0, 100)
          : `ซื้อ ${it.buyPrice} | ขาย ${it.sellPrice} | ${it.inShop ? 'วางขาย' : 'ซ่อนหน้าร้าน'}`.slice(0, 100);
        return { label, description, value: it._id.toString() };
      })
    );

  const navButtons = q
    ? [
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_add_btn:${channelId}`)
          .setLabel('🔄 ดูทั้งหมด')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_search_btn:${channelId}`)
          .setLabel('🔍 ค้นหาใหม่')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`staff_forage_open_zone:${channelId}`)
          .setLabel('🔙 กลับหน้าจัดการห้อง')
          .setStyle(ButtonStyle.Secondary),
      ]
    : [
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_add_page:${channelId}:${safePage - 1}`)
          .setLabel('◀️ ก่อนหน้า')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage <= 0),
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_add_page:${channelId}:${safePage + 1}`)
          .setLabel('ถัดไป ▶️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage >= totalPages - 1),
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_search_btn:${channelId}`)
          .setLabel('🔍 ค้นหาชื่อ')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`staff_forage_open_zone:${channelId}`)
          .setLabel('🔙 กลับหน้าจัดการห้อง')
          .setStyle(ButtonStyle.Secondary),
      ];

  const headerLine = q
    ? `🔍 ผลการค้นหา **"${searchQuery}"** (พบ **${filtered.length}** ชิ้น${filtered.length > FORAGE_PICKER_PAGE_SIZE ? ' — แสดง 25 ชิ้นแรก โปรดพิมพ์คำค้นให้เจาะจงขึ้น' : ''})`
    : `📄 หน้า **${safePage + 1}/${totalPages}** (ทั้งหมด **${filtered.length}** ชิ้น)`;

  const payload = {
    content:
      `### 🔗 เลือกไอเทมจากคลังสตาฟ — <#${channelId}>\n` +
      `${headerLine}\n` +
      '*เลือกไอเทมที่ต้องการเพิ่มหรือแก้เรทในห้องนี้ (`✅` = มีอยู่ในห้องนี้แล้ว)*',
    components: [
      new ActionRowBuilder().addComponents(select),
      new ActionRowBuilder().addComponents(navButtons),
    ],
  };

  return mode === 'update'
    ? interaction.update(payload)
    : interaction.reply({ ...payload, flags: [MessageFlags.Ephemeral] });
}

async function renderForageZoneItemPicker(guildId, channelId, actionType, page = 0, mode = 'update', interaction) {
  const zone = await ForageZone.findOne({ guildId, channelId });
  if (!zone || !zone.items.length) {
    const payload = {
      content: '⚠️ ยังไม่มีไอเทมในห้องนี้',
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`staff_forage_open_zone:${channelId}`)
            .setLabel('🔙 กลับหน้าจัดการห้อง')
            .setStyle(ButtonStyle.Secondary)
        ),
      ],
    };
    return mode === 'update'
      ? interaction.update(payload)
      : interaction.reply({ ...payload, flags: [MessageFlags.Ephemeral] });
  }

  const shopItems = await ShopItem.find({ guildId });
  const { byId: shopById, byName: shopByName } = buildShopItemMaps(shopItems);

  const wrapped = zone.items
    .map((item, origIdx) => ({ item, origIdx }))
    .sort((a, b) => (Number(b.item.chance) || 0) - (Number(a.item.chance) || 0));

  const totalPages = Math.max(1, Math.ceil(wrapped.length / FORAGE_PICKER_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const slice = wrapped.slice(safePage * FORAGE_PICKER_PAGE_SIZE, (safePage + 1) * FORAGE_PICKER_PAGE_SIZE);

  const isDel = actionType === 'del';
  const select = new StringSelectMenuBuilder()
    .setCustomId(isDel ? `staff_forage_item_del_sel:${channelId}` : `staff_forage_item_edit_sel:${channelId}`)
    .setPlaceholder(isDel ? 'เลือกไอเทมที่ต้องการลบ...' : 'เลือกไอเทมที่ต้องการแก้ไขเรท...')
    .addOptions(
      slice.map(({ item, origIdx }) => {
        const linked = findLinkedShopItem(item, shopById, shopByName);
        const label = resolveZoneDisplay(item, linked).slice(0, 100);
        const qtyText = item.minQty === item.maxQty ? `×${item.minQty}` : `×${item.minQty}-${item.maxQty}`;
        const linkNote = linked ? 'เชื่อมคลังแล้ว' : '⚠️ ไม่พบในคลัง';
        return {
          label,
          description: `เรท ${item.chance} | ${qtyText} | ${linkNote}`.slice(0, 100),
          value: item._id ? item._id.toString() : `idx_${origIdx}`,
        };
      })
    );

  const navRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`staff_forage_item_${actionType}_page:${channelId}:${safePage - 1}`)
      .setLabel('◀️ ก่อนหน้า')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePage <= 0),
    new ButtonBuilder()
      .setCustomId(`staff_forage_item_${actionType}_page:${channelId}:${safePage + 1}`)
      .setLabel('ถัดไป ▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePage >= totalPages - 1),
    new ButtonBuilder()
      .setCustomId(`staff_forage_open_zone:${channelId}`)
      .setLabel('🔙 กลับหน้าจัดการห้อง')
      .setStyle(ButtonStyle.Secondary)
  );

  const payload = {
    content: isDel
      ? `🗑️ เลือกไอเทมที่ต้องการลบออกจากห้อง <#${channelId}> *(หน้า ${safePage + 1}/${totalPages})*:`
      : `✏️ เลือกไอเทมที่ต้องการแก้เรท/จำนวนในห้อง <#${channelId}> *(หน้า ${safePage + 1}/${totalPages})*:`,
    components: [new ActionRowBuilder().addComponents(select), navRow],
  };

  return mode === 'update'
    ? interaction.update(payload)
    : interaction.reply({ ...payload, flags: [MessageFlags.Ephemeral] });
}

export async function handleStaffForageInteraction(interaction) {
  const customId = interaction.customId || '';
  const isForage = customId.startsWith('staff_forage_');
  if (!isForage) return false;

  const guildId = interaction.guild.id;

  // หน้าหลักจัดการระบบหาของ
  if (interaction.isButton() && customId === 'staff_forage_menu') {
    const zones = await ForageZone.find({ guildId });
    const preview = zones.length
      ? zones
          .slice(0, 15)
          .map((z, i) => {
            const st = z.enabled ? '🟢' : '🔴';
            return `**${i + 1}.** ${st} <#${z.channelId}> — \`${z.itemsPerRound}\` ชิ้น/รอบ | CD \`${z.cooldownMinutes}\` นาที | ไอเทม \`${z.items.length}\` ชิ้น`;
          })
          .join('\n')
      : '*ยังไม่มีห้องที่ตั้งค่าระบบหาของ กดปุ่ม **➕ ตั้งค่าห้องใหม่** เพื่อเริ่มต้น*';

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_forage_pick_channel')
        .setLabel('➕ ตั้งค่าห้องใหม่ / เลือกห้อง')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_forage_reset_cd_menu')
        .setLabel('🧹 ล้างคูลดาวน์ผู้เล่น')
        .setStyle(ButtonStyle.Secondary)
    );

    const components = [row];
    if (zones.length > 0) {
      components.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId('staff_forage_manage_zone')
            .setPlaceholder('เลือกห้องที่ตั้งค่าไว้เพื่อจัดการไอเทม / % / เปิด-ปิด...')
            .addOptions(
              zones.slice(0, 25).map((z) => {
                const ch = interaction.guild.channels.cache.get(z.channelId);
                return {
                  label: `${z.enabled ? '🟢' : '🔴'} #${ch?.name || z.channelId}`.slice(0, 100),
                  description: `${z.itemsPerRound} ชิ้น/รอบ | CD ${z.cooldownMinutes} นาที | ไอเทม ${z.items.length} ชิ้น`.slice(0, 100),
                  value: z.channelId,
                };
              })
            )
        )
      );
    }

    await interaction.reply({
      content: `### 🎲 จัดการระบบหาของ (ทั้งหมด ${zones.length} ห้อง)\n*ไอเทมที่เพิ่มเชื่อมกับคลังสตาฟโดยตรง และเธรด/โพสต์ใช้คูลดาวน์ร่วมกับห้องหลัก*\n${preview}`,
      components,
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // กลับหน้าจัดการห้องเดิม
  if (interaction.isButton() && customId.startsWith('staff_forage_open_zone:')) {
    const channelId = customId.split(':')[1];
    await renderForageZoneDetail(guildId, channelId, 'update', interaction);
    return true;
  }

  // เลือกห้องใหม่เพื่อสร้าง/จัดการโซนหาของ
  if (interaction.isButton() && customId === 'staff_forage_pick_channel') {
    const chRow = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('staff_forage_channel_selected')
        .setPlaceholder('เลือกห้องแชท / ฟอรัม / ประกาศสำหรับหาของ...')
        .setChannelTypes(
          ChannelType.GuildText,
          ChannelType.GuildForum,
          ChannelType.GuildAnnouncement
        )
        .setMinValues(1)
        .setMaxValues(1)
    );
    await interaction.update({
      content: '📍 เลือกห้องหลักที่ต้องการเปิด/ตั้งค่าระบบหาของ *(เธรด/โพสต์ในห้องนั้นจะเชื่อมให้อัตโนมัติ)*:',
      components: [chRow],
    });
    return true;
  }

  if (interaction.isChannelSelectMenu() && customId === 'staff_forage_channel_selected') {
    const selectedCh = interaction.channels?.first() || interaction.guild.channels.cache.get(interaction.values[0]);
    const channelId = selectedCh?.isThread?.() && selectedCh.parentId
      ? selectedCh.parentId
      : interaction.values[0];
    await ForageZone.findOneAndUpdate(
      { guildId, channelId },
      { $setOnInsert: { guildId, channelId, items: [], itemsPerRound: 5, cooldownMinutes: 60, enabled: true } },
      { upsert: true, returnDocument: 'after' }
    );
    await renderForageZoneDetail(guildId, channelId, 'update', interaction);
    return true;
  }

  // เลือกห้องที่มีอยู่แล้วจาก dropdown
  if (interaction.isStringSelectMenu() && customId === 'staff_forage_manage_zone') {
    const channelId = interaction.values[0];
    await renderForageZoneDetail(guildId, channelId, 'update', interaction);
    return true;
  }

  // เปิด Modal ตั้งค่าห้อง (ชิ้นต่อรอบ / คูลดาวน์ / เปิด-ปิด)
  if (interaction.isButton() && customId.startsWith('staff_forage_cfg_btn:')) {
    const channelId = customId.split(':')[1];
    const zone = await ForageZone.findOne({ guildId, channelId });
    const modal = new ModalBuilder()
      .setCustomId(`staff_forage_modal_cfg:${channelId}`)
      .setTitle('⚙️ ตั้งค่าห้องหาของ')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('items_per_round')
            .setLabel('จำนวนชิ้นที่หาได้ต่อรอบ (ค่าเริ่มต้น 5)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(zone?.itemsPerRound ?? 5))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('cooldown_minutes')
            .setLabel('คูลดาวน์เป็นนาที (เช่น 60 = 1 ชม.)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(zone?.cooldownMinutes ?? 60))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('enabled')
            .setLabel('เปิดใช้งาน (1 = เปิด, 0 = ปิด)')
            .setStyle(TextInputStyle.Short)
            .setValue(zone?.enabled === false ? '0' : '1')
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return true;
  }

  if (interaction.isModalSubmit() && customId.startsWith('staff_forage_modal_cfg:')) {
    const channelId = customId.split(':')[1];
    const itemsPerRound = Math.max(1, parseInt(interaction.fields.getTextInputValue('items_per_round'), 10) || 5);
    const cooldownMinutes = Math.max(0, parseInt(interaction.fields.getTextInputValue('cooldown_minutes'), 10) || 0);
    const enabled = interaction.fields.getTextInputValue('enabled').trim() !== '0';

    const zone = await ForageZone.findOneAndUpdate(
      { guildId, channelId },
      { $set: { itemsPerRound, cooldownMinutes, enabled }, $setOnInsert: { guildId, channelId } },
      { upsert: true, returnDocument: 'after' }
    );

    const navRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_forage_open_zone:${channelId}`)
        .setLabel('📋 กลับหน้าจัดการห้องนี้')
        .setStyle(ButtonStyle.Primary)
    );
    await interaction.reply({
      content:
        `✅ อัปเดตการตั้งค่าห้อง <#${channelId}> แล้ว!\n` +
        `• สถานะ: **${zone.enabled ? '🟢 เปิดใช้งาน' : '🔴 ปิด'}**\n` +
        `• จำนวนต่อรอบ: **${zone.itemsPerRound} ชิ้น**\n` +
        `• คูลดาวน์: **${zone.cooldownMinutes} นาที**`,
      components: [navRow],
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เปิดรายการเลือกไอเทมจากคลังสตาฟ (ShopItem)
  if (interaction.isButton() && customId.startsWith('staff_forage_item_add_btn:')) {
    const channelId = customId.split(':')[1];
    await renderForageShopPicker(guildId, channelId, 0, 'update', interaction);
    return true;
  }

  if (interaction.isButton() && customId.startsWith('staff_forage_item_add_page:')) {
    const [, channelId, pageStr] = customId.split(':');
    await renderForageShopPicker(guildId, channelId, Math.max(0, parseInt(pageStr, 10) || 0), 'update', interaction);
    return true;
  }

  // ค้นหาไอเทมจากคลังสตาฟด้วยชื่อ
  if (interaction.isButton() && customId.startsWith('staff_forage_item_search_btn:')) {
    const channelId = customId.split(':')[1];
    const modal = new ModalBuilder()
      .setCustomId(`staff_forage_modal_search:${channelId}`)
      .setTitle('🔍 ค้นหาไอเทมจากคลังสตาฟ')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('keyword')
            .setLabel('พิมพ์ชื่อไอเทมที่ต้องการค้นหา')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('เช่น ใบไม้ หรือ หญ้า')
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return true;
  }

  if (interaction.isModalSubmit() && customId.startsWith('staff_forage_modal_search:')) {
    const channelId = customId.split(':')[1];
    const keyword = interaction.fields.getTextInputValue('keyword').trim();
    await renderForageShopPicker(guildId, channelId, 0, 'reply', interaction, keyword);
    return true;
  }

  // เมื่อเลือกไอเทมจากคลังสตาฟ -> เปิด Modal กรอกเรท & จำนวน
  if (interaction.isStringSelectMenu() && customId.startsWith('staff_forage_item_pick_sel:')) {
    const channelId = customId.split(':')[1];
    const shopItemId = interaction.values[0];
    const shopItem = await ShopItem.findOne({ _id: shopItemId, guildId });
    if (!shopItem) {
      await interaction.reply({ content: '❌ ไม่พบไอเทมนี้ในคลังสตาฟแล้ว', flags: [MessageFlags.Ephemeral] });
      return true;
    }

    const zone = await ForageZone.findOne({ guildId, channelId });
    const existing = zone ? findZoneItemForShop(zone.items, shopItem) : null;
    const defaultEmoji = existing?.emoji || (LEADING_EMOJI_RE.test((shopItem.name || '').trim()) ? '' : (shopItem.icon || '🎁'));

    const modal = buildForageRateModal({
      customId: `staff_forage_modal_item:${channelId}:${shopItem._id}`,
      title: `ตั้งค่าเรท: ${shopItem.name}`,
      chance: existing?.chance ?? 10,
      minQty: existing?.minQty ?? 1,
      maxQty: existing?.maxQty ?? 1,
      emoji: defaultEmoji,
    });
    await interaction.showModal(modal);
    return true;
  }

  // บันทึกเรท & จำนวนของไอเทมที่เชื่อมกับคลังสตาฟ
  if (interaction.isModalSubmit() && customId.startsWith('staff_forage_modal_item:')) {
    const [, channelId, shopItemId] = customId.split(':');
    const shopItem = await ShopItem.findOne({ _id: shopItemId, guildId });
    if (!shopItem) {
      await interaction.reply({ content: '❌ ไม่พบไอเทมนี้ในคลังสตาฟแล้ว (อาจถูกลบไปก่อนหน้า)', flags: [MessageFlags.Ephemeral] });
      return true;
    }

    const parsedChance = parseFloat(interaction.fields.getTextInputValue('item_chance').trim());
    if (Number.isNaN(parsedChance) || parsedChance <= 0) {
      await interaction.reply({ content: '❌ กรุณากรอกค่าเรทเป็นตัวเลขมากกว่า 0 (เช่น 10 หรือ 0.5)', flags: [MessageFlags.Ephemeral] });
      return true;
    }
    const chance = parsedChance;
    const minQty = Math.max(1, parseInt(interaction.fields.getTextInputValue('item_min'), 10) || 1);
    const maxQty = Math.max(minQty, parseInt(interaction.fields.getTextInputValue('item_max'), 10) || minQty);
    const rawEmoji = (interaction.fields.getTextInputValue('item_emoji') || '').trim();
    const emoji = rawEmoji || shopItem.icon || '🎁';

    let zone = await ForageZone.findOne({ guildId, channelId });
    if (!zone) zone = new ForageZone({ guildId, channelId, items: [] });

    const existing = findZoneItemForShop(zone.items, shopItem);
    if (existing) {
      existing.itemId = shopItem._id;
      existing.name = shopItem.name;
      existing.chance = chance;
      existing.emoji = emoji;
      existing.minQty = minQty;
      existing.maxQty = maxQty;
    } else {
      zone.items.push({ itemId: shopItem._id, name: shopItem.name, chance, emoji, minQty, maxQty });
    }
    await zone.save();

    const total = zone.items.reduce((s, i) => s + (Number(i.chance) || 0), 0);
    const actual = total > 0 ? ((chance / total) * 100).toFixed(2) : '0.00';
    const qtyText = minQty === maxQty ? `×${minQty}` : `×${minQty}-${maxQty}`;
    const navRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_forage_item_add_btn:${channelId}`)
        .setLabel('➕ เลือกเพิ่ม/แก้ไอเทมอื่นต่อ')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`staff_forage_open_zone:${channelId}`)
        .setLabel('📋 ดูรายการของในห้องนี้')
        .setStyle(ButtonStyle.Primary)
    );

    await interaction.reply({
      content:
        `✅ ${existing ? 'อัปเดต' : 'เพิ่ม'}ไอเทม **${formatForageItem(emoji, shopItem.name)}** (${qtyText}) ในห้อง <#${channelId}> เรียบร้อย!\n` +
        `📊 เรท: \`${chance}\` *(โอกาสจริง ${actual}%)* | ผลรวมค่าเรทปัจจุบัน: **${total.toFixed(2)}**`,
      components: [navRow],
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เลือกแก้เรทของที่มีอยู่ในห้องแล้ว (รองรับแบ่งหน้า)
  if (interaction.isButton() && customId.startsWith('staff_forage_item_edit_menu:')) {
    const channelId = customId.split(':')[1];
    await renderForageZoneItemPicker(guildId, channelId, 'edit', 0, 'update', interaction);
    return true;
  }

  if (interaction.isButton() && customId.startsWith('staff_forage_item_edit_page:')) {
    const [, channelId, pageStr] = customId.split(':');
    await renderForageZoneItemPicker(guildId, channelId, 'edit', Math.max(0, parseInt(pageStr, 10) || 0), 'update', interaction);
    return true;
  }

  if (interaction.isStringSelectMenu() && customId.startsWith('staff_forage_item_edit_sel:')) {
    const channelId = customId.split(':')[1];
    const token = interaction.values[0];
    const zone = await ForageZone.findOne({ guildId, channelId });
    if (!zone || !zone.items.length) {
      await interaction.reply({ content: '⚠️ ไม่พบไอเทมนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      return true;
    }
    const idx = findZoneItemIndexByToken(zone.items, token);
    if (idx < 0 || idx >= zone.items.length) {
      await interaction.reply({ content: '⚠️ ไม่พบไอเทมนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      return true;
    }
    const entry = zone.items[idx];
    const shopItems = await ShopItem.find({ guildId });
    const { byId: shopById, byName: shopByName } = buildShopItemMaps(shopItems);
    const linked = findLinkedShopItem(entry, shopById, shopByName);
    const displayName = linked ? linked.name : entry.name;
    const rawEmoji = entry.emoji || linked?.icon || '🎁';
    const defaultEmoji = (LEADING_EMOJI_RE.test((displayName || '').trim()) && (rawEmoji === '📦' || rawEmoji === '🎁'))
      ? ''
      : rawEmoji;

    const modal = buildForageRateModal({
      customId: linked
        ? `staff_forage_modal_item:${channelId}:${linked._id}`
        : `staff_forage_modal_legacy:${channelId}:${token}`,
      title: `แก้ไขเรท: ${displayName}`,
      chance: entry.chance ?? 10,
      minQty: entry.minQty ?? 1,
      maxQty: entry.maxQty ?? 1,
      emoji: defaultEmoji,
    });
    await interaction.showModal(modal);
    return true;
  }

  // กรณีแก้เรทของรายการเก่าที่ยังไม่พบในคลังสตาฟ
  if (interaction.isModalSubmit() && customId.startsWith('staff_forage_modal_legacy:')) {
    const [, channelId, token] = customId.split(':');
    const parsedChance = parseFloat(interaction.fields.getTextInputValue('item_chance').trim());
    if (Number.isNaN(parsedChance) || parsedChance <= 0) {
      await interaction.reply({ content: '❌ กรุณากรอกค่าเรทเป็นตัวเลขมากกว่า 0 (เช่น 10 หรือ 0.5)', flags: [MessageFlags.Ephemeral] });
      return true;
    }
    const zone = await ForageZone.findOne({ guildId, channelId });
    const idx = zone ? findZoneItemIndexByToken(zone.items, token) : -1;
    if (!zone || idx < 0 || idx >= zone.items.length) {
      await interaction.reply({ content: '⚠️ ไม่พบไอเทมนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      return true;
    }

    const entry = zone.items[idx];
    entry.chance = parsedChance;
    entry.minQty = Math.max(1, parseInt(interaction.fields.getTextInputValue('item_min'), 10) || 1);
    entry.maxQty = Math.max(entry.minQty, parseInt(interaction.fields.getTextInputValue('item_max'), 10) || entry.minQty);
    entry.emoji = (interaction.fields.getTextInputValue('item_emoji') || '').trim() || entry.emoji || '🎁';
    await zone.save();

    const total = zone.items.reduce((s, i) => s + (Number(i.chance) || 0), 0);
    const actual = total > 0 ? ((entry.chance / total) * 100).toFixed(2) : '0.00';
    const qtyText = entry.minQty === entry.maxQty ? `×${entry.minQty}` : `×${entry.minQty}-${entry.maxQty}`;
    const navRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_forage_open_zone:${channelId}`)
        .setLabel('📋 กลับหน้าจัดการห้องนี้')
        .setStyle(ButtonStyle.Primary)
    );

    await interaction.reply({
      content:
        `✅ อัปเดตเรท **${formatForageItem(entry.emoji, entry.name)}** (${qtyText}) ในห้อง <#${channelId}> แล้ว\n` +
        `📊 เรท: \`${entry.chance}\` *(โอกาสจริง ${actual}%)* | ⚠️ *รายการนี้ยังไม่พบในคลังสตาฟ กรุณาลบแล้วเพิ่มใหม่จากคลังเพื่อให้ของเข้ากระเป๋าผู้เล่น*`,
      components: [navRow],
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เลือกลบไอเทมออกจากห้อง (รองรับแบ่งหน้า)
  if (interaction.isButton() && customId.startsWith('staff_forage_item_del_menu:')) {
    const channelId = customId.split(':')[1];
    await renderForageZoneItemPicker(guildId, channelId, 'del', 0, 'update', interaction);
    return true;
  }

  if (interaction.isButton() && customId.startsWith('staff_forage_item_del_page:')) {
    const [, channelId, pageStr] = customId.split(':');
    await renderForageZoneItemPicker(guildId, channelId, 'del', Math.max(0, parseInt(pageStr, 10) || 0), 'update', interaction);
    return true;
  }

  if (interaction.isStringSelectMenu() && customId.startsWith('staff_forage_item_del_sel:')) {
    const channelId = customId.split(':')[1];
    const token = interaction.values[0];
    const zone = await ForageZone.findOne({ guildId, channelId });
    const idx = zone ? findZoneItemIndexByToken(zone.items, token) : -1;
    if (!zone || idx < 0 || idx >= zone.items.length) {
      await interaction.update({ content: '⚠️ ไม่พบไอเทมนี้แล้ว', components: [] });
      return true;
    }
    const [removed] = zone.items.splice(idx, 1);
    await zone.save();

    const btns = [
      new ButtonBuilder()
        .setCustomId(`staff_forage_open_zone:${channelId}`)
        .setLabel('📋 กลับหน้าจัดการห้องนี้')
        .setStyle(ButtonStyle.Primary),
    ];
    if (zone.items.length > 0) {
      btns.unshift(
        new ButtonBuilder()
          .setCustomId(`staff_forage_item_del_menu:${channelId}`)
          .setLabel('🗑️ ลบไอเทมอื่นต่อ')
          .setStyle(ButtonStyle.Danger)
      );
    }

    await interaction.update({
      content: `🗑️ ลบไอเทม **${formatForageItem(removed.emoji, removed.name)}** ออกจากห้อง <#${channelId}> เรียบร้อยแล้ว!`,
      components: [new ActionRowBuilder().addComponents(btns)],
    });
    return true;
  }

  // เปิด/ปิดห้องหาของ
  if (interaction.isButton() && customId.startsWith('staff_forage_toggle:')) {
    const channelId = customId.split(':')[1];
    const zone = await ForageZone.findOne({ guildId, channelId });
    if (!zone) {
      await interaction.update({ content: '⚠️ ไม่พบการตั้งค่าห้องนี้', components: [] });
      return true;
    }
    zone.enabled = !zone.enabled;
    await zone.save();
    await renderForageZoneDetail(guildId, channelId, 'update', interaction);
    return true;
  }

  // ลบการตั้งค่าห้องหาของ
  if (interaction.isButton() && customId.startsWith('staff_forage_delete_zone:')) {
    const channelId = customId.split(':')[1];
    await ForageZone.findOneAndDelete({ guildId, channelId });
    await ForageCooldown.deleteMany({ guildId, channelId });
    await interaction.update({
      content: `🗑️ ลบการตั้งค่าระบบหาของของห้อง <#${channelId}> เรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  // ล้างคูลดาวน์ผู้เล่น (จากหน้าหลัก -> เลือกห้อง -> เลือกคน)
  if (interaction.isButton() && customId === 'staff_forage_reset_cd_menu') {
    const chRow = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('staff_forage_reset_cd_pick_ch')
        .setPlaceholder('เลือกห้องหลักที่ต้องการล้างคูลดาวน์...')
        .setChannelTypes(
          ChannelType.GuildText,
          ChannelType.GuildForum,
          ChannelType.GuildAnnouncement
        )
        .setMinValues(1)
        .setMaxValues(1)
    );
    await interaction.update({
      content: '🧹 เลือกห้องหลักที่ต้องการล้างคูลดาวน์หาของให้ผู้เล่น *(มีผลกับทุกเธรดในห้องนั้น)*:',
      components: [chRow],
    });
    return true;
  }

  if (interaction.isChannelSelectMenu() && customId === 'staff_forage_reset_cd_pick_ch') {
    const selectedCh = interaction.channels?.first() || interaction.guild.channels.cache.get(interaction.values[0]);
    const channelId = selectedCh?.isThread?.() && selectedCh.parentId
      ? selectedCh.parentId
      : interaction.values[0];
    forageResetCdState.set(interaction.user.id, channelId);
    const userRow = new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`staff_forage_reset_cd_pick_user:${channelId}`)
        .setPlaceholder('เลือกผู้เล่นที่ต้องการล้างคูลดาวน์...')
        .setMinValues(1)
        .setMaxValues(1)
    );
    await interaction.update({
      content: `🧹 เลือกผู้เล่นที่ต้องการล้างคูลดาวน์หาของในห้อง <#${channelId}>:`,
      components: [userRow],
    });
    return true;
  }

  if (interaction.isButton() && customId.startsWith('staff_forage_reset_cd_ch:')) {
    const channelId = customId.split(':')[1];
    const userRow = new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`staff_forage_reset_cd_pick_user:${channelId}`)
        .setPlaceholder('เลือกผู้เล่นที่ต้องการล้างคูลดาวน์...')
        .setMinValues(1)
        .setMaxValues(1)
    );
    await interaction.update({
      content: `🧹 เลือกผู้เล่นที่ต้องการล้างคูลดาวน์หาของในห้อง <#${channelId}>:`,
      components: [userRow],
    });
    return true;
  }

  if (interaction.isUserSelectMenu() && customId.startsWith('staff_forage_reset_cd_pick_user:')) {
    const channelId = customId.split(':')[1] || forageResetCdState.get(interaction.user.id);
    const targetUserId = interaction.values[0];
    await ForageCooldown.deleteOne({ guildId, channelId, userId: targetUserId });
    forageResetCdState.delete(interaction.user.id);
    await interaction.update({
      content: `✅ ล้างคูลดาวน์หาของของ <@${targetUserId}> ในห้อง <#${channelId}> เรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  return false;
}

const ITEMS_PER_PAGE = 10;
const VIEW_PER_PAGE = 10;
const staffState = new Map();

function getState(userId) {
  if (!staffState.has(userId)) staffState.set(userId, { page: 0 });
  return staffState.get(userId);
}

async function buildAllViewPanel(guildId, mode, page = 0, filterUserId = null, config = null) {
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  if (mode === 'money') {
    const query = { guildId };
    if (filterUserId) query.userId = filterUserId;
    const allWallets = await CharacterWallet.find(query).populate('characterId').sort({ balance: -1 });
    const valid = allWallets.filter((w) => w.characterId);
    const totalPages = Math.max(1, Math.ceil(valid.length / VIEW_PER_PAGE));
    const safePage = Math.min(Math.max(0, page), totalPages - 1);
    const startIdx = safePage * VIEW_PER_PAGE;
    const pageItems = valid.slice(startIdx, startIdx + VIEW_PER_PAGE);
    const totalBalance = valid.reduce((sum, w) => sum + (w.balance || 0), 0);
    const headerTitle = filterUserId ? `### 📜 บัญชีการเงินของ <@${filterUserId}> (มีทั้งหมด ${valid.length} ตัวละคร)` : `### 📜 บัญชีรายชื่อการเงินทุกตัวละคร (ทั้งหมด ${valid.length} ตัว)`;
    const summaryLine = filterUserId ? `💰 **ยอดเงินรวมทุกตัวละครของคนนี้:** ${currencyIcon} **\`${totalBalance.toLocaleString()}\`** ${currencyName}\n\n` : `💰 **ยอดเงินหมุนเวียนรวมทั้งเซิร์ฟเวอร์:** ${currencyIcon} **\`${totalBalance.toLocaleString()}\`** ${currencyName}\n\n`;
    const listText = pageItems.length ? pageItems.map((w, idx) => `**${startIdx + idx + 1}.** ${w.characterId.isActive ? '🟢' : '⚪'} **${w.characterId.name}** (<@${w.userId}>) — ${currencyIcon} \`${w.balance.toLocaleString()}\` ${currencyName}`).join('\n') : '*ไม่พบข้อมูลกระเป๋าเงิน*';
    const container = new ContainerBuilder().setAccentColor(0x10b981).addTextDisplayComponents(new TextDisplayBuilder().setContent(`${headerTitle}\n📄 หน้า **${safePage + 1}/${totalPages}**\n${summaryLine}${listText}`)).addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`staff_view_filter_user:money`).setPlaceholder('🔍 เลือกผู้เล่นเพื่อดูว่ามีกี่ตัวละครและยอดเงินแต่ละตัว...').setMinValues(1).setMaxValues(1)));
    const navButtons = [
      new ButtonBuilder().setCustomId(`staff_view_page:money:${safePage - 1}:${filterUserId || 'all'}`).setLabel('◀️ ก่อนหน้า').setStyle(ButtonStyle.Secondary).setDisabled(safePage <= 0),
      new ButtonBuilder().setCustomId(`staff_view_page:money:${safePage + 1}:${filterUserId || 'all'}`).setLabel('ถัดไป ▶️').setStyle(ButtonStyle.Secondary).setDisabled(safePage >= totalPages - 1),
    ];
    if (filterUserId) navButtons.push(new ButtonBuilder().setCustomId('staff_view_page:money:0:all').setLabel('🔄 ดูทุกคนทั้งหมด').setStyle(ButtonStyle.Primary));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(navButtons));
    return container;
  }

  if (mode === 'inv') {
    const query = { guildId };
    if (filterUserId) query.userId = filterUserId;
    const allInvs = await PlayerInventory.find(query).populate('characterId').populate('items.itemId');
    const valid = allInvs.filter((inv) => inv.characterId).sort((a, b) => a.userId !== b.userId ? a.userId.localeCompare(b.userId) : (b.characterId.isActive ? 1 : 0) - (a.characterId.isActive ? 1 : 0));
    const totalPages = Math.max(1, Math.ceil(valid.length / VIEW_PER_PAGE));
    const safePage = Math.min(Math.max(0, page), totalPages - 1);
    const startIdx = safePage * VIEW_PER_PAGE;
    const pageItems = valid.slice(startIdx, startIdx + VIEW_PER_PAGE);
    const headerTitle = filterUserId ? `### 🎒 กระเป๋าไอเท็มของ <@${filterUserId}> (มีทั้งหมด ${valid.length} ตัวละคร)` : `### 🎒 กระเป๋าไอเท็มทุกตัวละครในเซิร์ฟเวอร์ (ทั้งหมด ${valid.length} ตัว)`;
    const listText = pageItems.length ? pageItems.map((inv, idx) => { const owned = (inv.items || []).filter((e) => e.itemId && e.quantity > 0); return `**${startIdx + idx + 1}.** ${inv.characterId.isActive ? '🟢' : '⚪'} **${inv.characterId.name}** (<@${inv.userId}>)\n> ${owned.length ? owned.map((e) => `${e.itemId.icon || '📦'} ${e.itemId.name} \`x${e.quantity}\``).join(', ') : '*กระเป๋าว่างเปล่า*'}`; }).join('\n') : '*ไม่พบข้อมูลกระเป๋าไอเท็ม*';
    const container = new ContainerBuilder().setAccentColor(0x0ea5e9).addTextDisplayComponents(new TextDisplayBuilder().setContent(`${headerTitle}\n📄 หน้า **${safePage + 1}/${totalPages}**\n\n${listText}`)).addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`staff_view_filter_user:inv`).setPlaceholder('🔍 เลือกผู้เล่นเพื่อดูไอเท็มในกระเป๋าทุกตัวละครของคนนั้น...').setMinValues(1).setMaxValues(1)));
    const navButtons = [
      new ButtonBuilder().setCustomId(`staff_view_page:inv:${safePage - 1}:${filterUserId || 'all'}`).setLabel('◀️ ก่อนหน้า').setStyle(ButtonStyle.Secondary).setDisabled(safePage <= 0),
      new ButtonBuilder().setCustomId(`staff_view_page:inv:${safePage + 1}:${filterUserId || 'all'}`).setLabel('ถัดไป ▶️').setStyle(ButtonStyle.Secondary).setDisabled(safePage >= totalPages - 1),
    ];
    if (filterUserId) navButtons.push(new ButtonBuilder().setCustomId('staff_view_page:inv:0:all').setLabel('🔄 ดูทุกคนทั้งหมด').setStyle(ButtonStyle.Primary));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(navButtons));
    return container;
  }

  const query = { guildId, status: 'approved' };
  if (filterUserId) query.userId = filterUserId;
  const allChars = await Character.find(query).sort({ userId: 1, isActive: -1, createdAt: 1 });
  const totalPages = Math.max(1, Math.ceil(allChars.length / VIEW_PER_PAGE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const startIdx = safePage * VIEW_PER_PAGE;
  const pageItems = allChars.slice(startIdx, startIdx + VIEW_PER_PAGE);
  const uniqueOwners = new Set(allChars.map((c) => c.userId)).size;
  const headerTitle = filterUserId ? `### 🎭 ตัวละครของ <@${filterUserId}> (มีทั้งหมด ${allChars.length} ตัวละคร)` : `### 🎭 รายชื่อตัวละครที่อนุมัติแล้วทั้งหมด (${allChars.length} ตัว | ผู้เล่น ${uniqueOwners} คน)`;
  const listText = pageItems.length ? pageItems.map((c, idx) => `**${startIdx + idx + 1}.** ${c.isActive ? '🟢 [ตัวหลัก]' : '⚪ [ตัวรอง]'} **${c.name}** (${c.race || '-'} | ${c.job || '-'} | ${c.faction || '-'}) — <@${c.userId}>`).join('\n') : '*ไม่พบข้อมูลตัวละคร*';
  const container = new ContainerBuilder().setAccentColor(0x6366f1).addTextDisplayComponents(new TextDisplayBuilder().setContent(`${headerTitle}\n📄 หน้า **${safePage + 1}/${totalPages}**\n\n${listText}`)).addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  container.addActionRowComponents(new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`staff_view_filter_user:char`).setPlaceholder('🔍 เลือกผู้เล่นเพื่อเช็กว่ามีกี่ตัวละครและรายละเอียด...').setMinValues(1).setMaxValues(1)));
  const navButtons = [
    new ButtonBuilder().setCustomId(`staff_view_page:char:${safePage - 1}:${filterUserId || 'all'}`).setLabel('◀️ ก่อนหน้า').setStyle(ButtonStyle.Secondary).setDisabled(safePage <= 0),
    new ButtonBuilder().setCustomId(`staff_view_page:char:${safePage + 1}:${filterUserId || 'all'}`).setLabel('ถัดไป ▶️').setStyle(ButtonStyle.Secondary).setDisabled(safePage >= totalPages - 1),
  ];
  if (filterUserId) navButtons.push(new ButtonBuilder().setCustomId('staff_view_page:char:0:all').setLabel('🔄 ดูทุกคนทั้งหมด').setStyle(ButtonStyle.Primary));
  container.addActionRowComponents(new ActionRowBuilder().addComponents(navButtons));
  return container;
}

export async function buildStaffPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const clockText = formatRoleplayClock(config);

  const items = await ShopItem.find({ guildId });
  const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  const startIdx = state.page * ITEMS_PER_PAGE;
  const pageItems = items.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const itemListText = pageItems.length
    ? pageItems.map((it, i) => {
        const stockLabel = it.stock === -1 ? 'ไม่จำกัด' : `${it.stock} ชิ้น`;
        const status = it.inShop ? `🟢 ขาย (${stockLabel})` : '🔴 ปิด/หมด';
        const statTag = (it.hpBonus || it.mpBonus) ? ` [HP:${it.hpBonus || 0} MP:${it.mpBonus || 0}]` : '';
        const luxTag = it.isLuxury ? ' 💎[ฟุ่มเฟือย]' : '';
        return `**${startIdx + i + 1}.** ${it.icon} **${it.name}** [${status}] — ซื้อ: \`${it.buyPrice.toLocaleString()}\` | ขาย: \`${it.sellPrice.toLocaleString()}\`${statTag}${luxTag}`;
      }).join('\n')
    : '*ยังไม่มีไอเท็มในระบบ กดปุ่ม **🆕 สร้างไอเท็มใหม่** เพื่อเริ่มต้น*';

  const selectedItem = items.find((it) => it._id.toString() === state.selectedItemId);
  let detailText = '';
  if (selectedItem) {
    const stockDetail = selectedItem.stock === -1 ? 'ไม่จำกัดจำนวน' : `${selectedItem.stock} ชิ้น`;
    detailText = `\n\n📌 **ไอเท็มที่เลือก:** ${selectedItem.icon} **${selectedItem.name}** (${selectedItem.inShop ? `🟢 วางขายหน้าร้าน: ${stockDetail}` : '🔴 ซ่อนจากหน้าร้าน'})\n> ${selectedItem.description}\n> ราคาซื้อ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${selectedItem.sellPrice.toLocaleString()}\` ${currencyName} | โบนัสใช้แล้ว: HP \`${selectedItem.hpBonus || 0}\`, MP \`${selectedItem.mpBonus || 0}\` | สินค้าฟุ่มเฟือย: **${selectedItem.isLuxury ? 'ใช่ 💎' : 'ไม่'}**`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### 🛠️ แผงควบคุมสตาฟ (รวมทุกคำสั่ง)\n${clockText}\n\n📦 รายการไอเท็มทั้งหมด (หน้า ${state.page + 1}/${totalPages} | ทั้งหมด ${items.length} ชิ้น)\n${itemListText}${detailText}`))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new UserSelectMenuBuilder().setCustomId('staff_select_target').setPlaceholder('1️⃣ เลือกผู้เล่นเป้าหมาย (โปรไฟล์, เงินเดือน, เงิน, เสกของ, แต้มเด็กดี, ลบตัวละคร)').setMinValues(1).setMaxValues(1)
  ));

  if (pageItems.length > 0) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('staff_select_item').setPlaceholder('2️⃣ เลือกไอเท็มในหน้านี้ (แก้ราคา / ตั้งเพิ่ม HP-MP / ตั้งฟุ่มเฟือย / เปิดขาย)')
        .addOptions(pageItems.map((it) => ({
          label: `${it.icon || '📦'} ${it.name} (ซื้อ: ${it.buyPrice} | ขาย: ${it.sellPrice})`.slice(0, 100),
          description: (it.description || 'ไม่มีคำอธิบาย').slice(0, 100),
          value: it._id.toString(),
          default: it._id.toString() === state.selectedItemId,
        })))
    ));
  }

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('staff_page_prev').setLabel('◀️ ก่อนหน้า').setStyle(ButtonStyle.Secondary).setDisabled(state.page <= 0),
    new ButtonBuilder().setCustomId('staff_page_next').setLabel('ถัดไป ▶️').setStyle(ButtonStyle.Secondary).setDisabled(state.page >= totalPages - 1),
    new ButtonBuilder().setCustomId('staff_btn_refresh').setLabel('🔄 รีเฟรช').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('staff_view_all_hub').setLabel('🔍 ดูข้อมูลทั้งหมด').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('staff_clock_set').setLabel('⏰ ตั้งนาฬิกาโรล').setStyle(ButtonStyle.Primary)
  ));

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('staff_prof_hub').setLabel('🪪 แก้โปรไฟล์/สเตตัส/หมายเหตุ').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('staff_money_hub').setLabel('💰 เพิ่ม/ลบเงินผู้เล่น').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('staff_payroll_char_menu').setLabel('💼 เงินเดือน/ธุรกิจ').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('staff_delete_hub').setLabel('🗑️ ลบตัวละคร/สัตว์เลี้ยง').setStyle(ButtonStyle.Danger)
  ));

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('staff_item_create').setLabel('🆕 สร้างไอเท็มใหม่').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('staff_item_hub').setLabel('⚙️ แก้ไข/ตั้งค่าไอเท็ม').setStyle(ButtonStyle.Primary).setDisabled(!selectedItem),
    new ButtonBuilder().setCustomId('staff_inv_give').setLabel('🎁 เสกไอเท็ม').setStyle(ButtonStyle.Primary).setDisabled(!selectedItem),
    new ButtonBuilder().setCustomId('staff_item_delete').setLabel('🗑️ ลบไอเท็มถาวร').setStyle(ButtonStyle.Danger).setDisabled(!selectedItem)
  ));

  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('staff_tax_menu').setLabel('🏛️ ระบบภาษี & เงินเดือน').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('staff_gamble_menu').setLabel('🎲 เกมพนัน').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('staff_lottery_menu').setLabel('🎟️ ระบบหวย').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('staff_pet_menu').setLabel('🐾 สัตว์เลี้ยง & ข้อความ').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('staff_daily_menu').setLabel('📅 ภารกิจ & แต้มเด็กดี').setStyle(ButtonStyle.Success)
  ));

  // แถวปุ่มที่ 5: รวม ภารกิจ (กระดานเควส), เดินทาง (เปลี่ยนยศ) และ หาของ (ตั้งค่า/%)
  container.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('staff_mission_menu').setLabel('📜 ระบบภารกิจ').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('staff_travel_menu').setLabel('🧭 ระบบเดินทาง').setStyle(ButtonStyle.Primary),
    buildStaffForageButton()
  ));

  return container;
}

export async function handleStaffInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);
  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  if (!isStaff) {
    return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่ใช้งานเมนูนี้ได้', flags: [MessageFlags.Ephemeral] });
  }

  if (await handleStaffMissionInteraction(interaction)) return;
  if (await handleStaffTravelInteraction(interaction)) return;
  if (await handleStaffForageInteraction(interaction)) return;

  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  if (interaction.isUserSelectMenu() && interaction.customId === 'staff_select_target') {
    state.targetUserId = interaction.values[0];
    return interaction.deferUpdate();
  }

  if (interaction.isUserSelectMenu() && interaction.customId.startsWith('staff_view_filter_user:')) {
    const mode = interaction.customId.split(':')[1];
    const container = await buildAllViewPanel(guildId, mode, 0, interaction.values[0], config);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_select_item') {
    state.selectedItemId = interaction.values[0];
    const container = await buildStaffPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_daily_del_q_select') {
    const idx = parseInt(interaction.values[0], 10);
    const questions = [...(config?.dailyQuestSettings?.questions || [])];
    if (idx >= 0 && idx < questions.length) {
      const removed = questions.splice(idx, 1)[0];
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'dailyQuestSettings.questions': questions } });
      return interaction.update({ content: `🗑️ ลบคำถาม: *"${removed.question}"* เรียบร้อยแล้ว!`, components: [] });
    }
    return interaction.update({ content: '⚠️ ไม่พบคำถามที่เลือก', components: [] });
  }

  if (interaction.isRoleSelectMenu() && interaction.customId.startsWith('staff_money_role_select:')) {
    const mode = interaction.customId.split(':')[1];
    const roleId = interaction.values[0];
    const modal = new ModalBuilder().setCustomId(`staff_modal:money_role:${mode}:${roleId}`).setTitle(mode === 'add' ? '👥 เพิ่มเงินตามยศ' : '👥 หักเงินตามยศ').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount_input').setLabel('ระบุจำนวนเงินต่อคน (ตัวเลขเท่านั้น)').setStyle(TextInputStyle.Short).setPlaceholder('เช่น 500').setRequired(true))
    );
    return interaction.showModal(modal);
  }

  if (interaction.isRoleSelectMenu() && interaction.customId === 'staff_tax_collector_role_select') {
    await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'taxAndPayrollSettings.taxCollectorRoleId': interaction.values[0] } });
    return interaction.update({ content: `✅ ตั้งค่า **ยศรับเงินภาษี** เป็น <@&${interaction.values[0]}> เรียบร้อยแล้ว!`, components: [] });
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === 'staff_tax_log_channel_select') {
    await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'taxAndPayrollSettings.taxLogChannelId': interaction.values[0] } });
    return interaction.update({ content: `✅ ตั้งค่าห้องส่ง **ใบแจ้งรายการหักภาษี** เป็น <#${interaction.values[0]}> เรียบร้อยแล้ว!`, components: [] });
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === 'staff_gamble_alert_channel_select') {
    await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'gambleSettings.winAlertChannelId': interaction.values[0] } });
    return interaction.update({ content: `✅ ตั้งค่าห้องแจ้งเตือนสตาฟเมื่อมีคนชนะพนันเป็น <#${interaction.values[0]}> เรียบร้อยแล้ว!`, components: [] });
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === 'staff_lottery_channel_select') {
    await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'lotterySettings.announceChannelId': interaction.values[0] } });
    return interaction.update({ content: `✅ ตั้งค่าห้องส่ง **ประกาศผลหวย** เป็น <#${interaction.values[0]}> เรียบร้อยแล้ว!`, components: [] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('staff_payroll_select_char:')) {
    const targetUserId = interaction.customId.replace('staff_payroll_select_char:', '');
    const char = await Character.findById(interaction.values[0]);
    if (!char) return interaction.update({ content: '⚠️ ไม่พบตัวละครนี้', components: [] });
    let payroll = await CharacterPayroll.findOne({ guildId, characterId: char._id });
    if (!payroll) payroll = await CharacterPayroll.create({ guildId, characterId: char._id, userId: targetUserId, accountType: 'personal', businessOrOrgName: 'บุคคลธรรมดา', businessTier: 'none', monthlySalary: 0 });
    const modal = new ModalBuilder().setCustomId(`staff_modal:payroll_char:${char._id}:${targetUserId}`).setTitle(`💼 เงินเดือน: ${char.name}`.slice(0, 45)).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('org_name').setLabel('ชื่อธุรกิจ / หน่วยงาน / ยศบำนาญ').setStyle(TextInputStyle.Short).setValue((payroll.businessOrOrgName || 'บุคคลธรรมดา').slice(0, 100)).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('account_type').setLabel('ประเภท: personal / business / pension').setStyle(TextInputStyle.Short).setValue(payroll.accountType || 'personal').setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('business_tier').setLabel('ระดับธุรกิจ: small / medium / large / none').setStyle(TextInputStyle.Short).setValue(payroll.businessTier || 'none').setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('monthly_salary').setLabel('เงินเดือน / บำนาญต่อเดือน (ตัวเลข)').setStyle(TextInputStyle.Short).setValue(String(payroll.monthlySalary || 0)).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('monthly_profit').setLabel('กำไรสุทธิธุรกิจเดือนนี้ (คิดภาษีวันที่ 30)').setStyle(TextInputStyle.Short).setValue(String(payroll.monthlyNetProfit || 0)).setRequired(true))
    );
    return interaction.showModal(modal);
  }

  if (interaction.isStringSelectMenu() && ['staff_pet_species_select', 'staff_pet_species_select_2'].includes(interaction.customId)) {
    const speciesKey = interaction.values[0];
    const sp = PET_SPECIES.find((s) => s.key === speciesKey);
    const modal = new ModalBuilder().setCustomId(`staff_modal:pet_species:${speciesKey}`).setTitle(`🐾 ตั้งค่า: ${sp.name}`.slice(0, 45)).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('species_price').setLabel(`ราคาขาย ${sp.name} (ตัวเลข)`.slice(0, 45)).setStyle(TextInputStyle.Short).setValue(String(getPetPrice(config, speciesKey))).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('species_enabled').setLabel('สถานะ (1 = เปิดขาย, 0 = ปิดขาย)').setStyle(TextInputStyle.Short).setValue((config?.petSettings?.disabledSpecies || []).includes(speciesKey) ? '0' : '1').setRequired(true))
    );
    return interaction.showModal(modal);
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_pet_del_msg_select') {
    const idx = parseInt(interaction.values[0], 10);
    const pool = [...(config?.petSettings?.dialoguePool || [])];
    if (idx >= 0 && idx < pool.length) {
      const removed = pool.splice(idx, 1)[0];
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'petSettings.dialoguePool': pool } });
      return interaction.update({ content: `🗑️ ลบข้อความสัตว์เลี้ยง: *"${removed}"* เรียบร้อยแล้ว!`, components: [] });
    }
    return interaction.update({ content: '⚠️ ไม่พบข้อความที่เลือก', components: [] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('staff_select_delete_char:')) {
    const targetUserId = interaction.customId.replace('staff_select_delete_char:', '');
    const char = await Character.findById(interaction.values[0]);
    if (!char) return interaction.update({ content: '⚠️ ไม่พบข้อมูลตัวละครนี้ หรือถูกลบไปแล้วครับ', components: [] });
    return interaction.update({
      content: `🚨 **ยืนยันการลบตัวละคร (ชั้นที่ 2)**\nคุณแน่ใจหรือไม่ว่าต้องการลบตัวละคร **"${char.name}"** ของ <@${targetUserId}> ทิ้งถาวร?`,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`staff_confirm_delete_char:${targetUserId}:${char._id}`).setLabel('⚠️ ยืนยันการลบทิ้งถาวร').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('staff_cancel_delete_char').setLabel('❌ ยกเลิก').setStyle(ButtonStyle.Secondary)
      )],
    });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_gamble_select') {
    const gameKey = interaction.values[0];
    const meta = GAME_META[gameKey];
    const gCfg = getGameConfig(config, gameKey);
    const modal = new ModalBuilder().setCustomId(`staff_modal:gamble:${gameKey}`).setTitle(`🎲 ตั้งค่า: ${meta.name}`.slice(0, 45)).addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('min_bet').setLabel('เงินเดิมพันขั้นต่ำ (ตัวเลข)').setStyle(TextInputStyle.Short).setValue(String(gCfg.minBet)).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('win_rate').setLabel('โอกาสชนะ % (ใส่ตัวเลข 0 - 100)').setStyle(TextInputStyle.Short).setValue(String(gCfg.winRate)).setRequired(true)),
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('payout_mult').setLabel('ตัวคูณเงินรางวัลเมื่อชนะ (เช่น 2)').setStyle(TextInputStyle.Short).setValue(String(gCfg.payoutMultiplier)).setRequired(true))
    );
    return interaction.showModal(modal);
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'staff_view_all_hub') {
      return interaction.reply({ content: '🔍 **เลือกหมวดหมู่ข้อมูลที่ต้องการตรวจสอบ:**', components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('staff_money_view_all').setLabel('📜 ดูเงินทุกคน').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('staff_char_view_all').setLabel('🎭 ดูตัวละครทุกคน').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('staff_inv_view_all').setLabel('🎒 ดูกระเป๋าทุกคน').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('staff_prof_view').setLabel('🪪 ดูโปรไฟล์ผู้เล่นที่เลือก').setStyle(ButtonStyle.Secondary)
      )], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_prof_hub') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ content: `🪪 **เลือกส่วนที่ต้องการแก้ไขของ <@${state.targetUserId}>:**`, components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('staff_prof_view').setLabel('🪪 ดูโปรไฟล์').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('staff_prof_info').setLabel('✏️ แก้ข้อมูลตัวละคร').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('staff_prof_stat').setLabel('📊 แก้สเตตัส HP/MP').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('staff_prof_note').setLabel('📝 แก้หมายเหตุ').setStyle(ButtonStyle.Secondary)
      )], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_money_hub') {
      return interaction.reply({ content: `💰 **จัดการยอดเงิน** | เป้าหมายรายคน: ${state.targetUserId ? `<@${state.targetUserId}>` : '*ยังไม่ได้เลือกผู้เล่นรายคน*'}`, components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('staff_money_add').setLabel('➕ เพิ่มเงิน (รายคน)').setStyle(ButtonStyle.Success).setDisabled(!state.targetUserId),
        new ButtonBuilder().setCustomId('staff_money_remove').setLabel('➖ หักเงิน (รายคน)').setStyle(ButtonStyle.Danger).setDisabled(!state.targetUserId),
        new ButtonBuilder().setCustomId('staff_money_role_add').setLabel('👥 เพิ่มเงิน (ตามยศ)').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('staff_money_role_remove').setLabel('👥 หักเงิน (ตามยศ)').setStyle(ButtonStyle.Danger)
      )], flags: [MessageFlags.Ephemeral] });
    }
    if (['staff_money_role_add', 'staff_money_role_remove'].includes(interaction.customId)) {
      const mode = interaction.customId === 'staff_money_role_add' ? 'add' : 'remove';
      return interaction.reply({ content: mode === 'add' ? '👥 **เลือกยศที่จะได้รับเงิน:**' : '👥 **เลือกยศที่จะถูกหักเงิน:**', components: [new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(`staff_money_role_select:${mode}`).setPlaceholder('เลือกยศ...').setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_delete_hub') {
      return interaction.reply({ content: '🗑️ **เลือกประเภทข้อมูลที่ต้องการลบออกจากระบบ:**', components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('staff_btn_delete_char').setLabel('🎭 ลบตัวละครของผู้เล่นที่เลือก').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('pet_staff_open').setLabel('🐾 ลบสัตว์เลี้ยงของผู้เล่น').setStyle(ButtonStyle.Danger)
      )], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_item_hub') {
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ content: `⚙️ **ตั้งค่าไอเท็ม:** ${item.icon} **${item.name}**`, components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('staff_item_edit').setLabel('✏️ แก้ราคา/ชื่อ/จำนวน').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('staff_item_stat').setLabel('🧪 ตั้งเพิ่ม HP/MP').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('staff_item_luxury').setLabel(item.isLuxury ? '💎 ยกเลิกฟุ่มเฟือย' : '💎 ตั้งสินค้าฟุ่มเฟือย').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('staff_item_toggle').setLabel(item.inShop ? '🔴 ปิดขายหน้าร้าน' : '🟢 เปิดขายหน้าร้าน').setStyle(item.inShop ? ButtonStyle.Danger : ButtonStyle.Success)
      )], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_daily_menu') {
      const dqCfg = config?.dailyQuestSettings || {};
      const questions = dqCfg.questions || [];
      const qPreview = questions.length ? questions.slice(0, 10).map((q, i) => `**${i + 1}.** ${q.question} *(เฉลยข้อ ${q.answerIndex + 1})*`).join('\n') : '*ยังไม่มีคำถามในคลัง*';
      const allPoints = await DailyQuest.find({ guildId, goodKidPoints: { $gt: 0 } }).populate('characterId').sort({ goodKidPoints: -1 }).limit(10);
      const leaderboard = allPoints.filter((p) => p.characterId).length ? allPoints.filter((p) => p.characterId).map((p, i) => `**${i + 1}.** **${p.characterId.name}** (<@${p.userId}>) — \`${p.goodKidPoints.toLocaleString()}\` แต้ม`).join('\n') : '*ยังไม่มีใครมีแต้มเด็กดีสะสม*';
      return interaction.reply({
        content: `### 📅 จัดการระบบภารกิจรายวัน & แต้มเด็กดี\n• **เงินรางวัลมินิเกม:** ${currencyIcon} \`${(dqCfg.minigameReward ?? 150).toLocaleString()}\` ${currencyName}\n• **แต้มเด็กดีต่อข้อ:** \`+${dqCfg.quizPointsReward ?? 1}\` แต้ม\n\n📚 **คลังคำถาม (${questions.length} ข้อ):**\n${qPreview}\n\n🏆 **อันดับแต้มเด็กดี (Top 10):**\n${leaderboard}`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('staff_daily_edit_cfg').setLabel('⚙️ ปรับเงินรางวัล & แต้มต่อข้อ').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('staff_daily_add_q').setLabel('➕ เพิ่มคำถามใหม่').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('staff_daily_del_q_menu').setLabel('🗑️ ลบคำถาม').setStyle(ButtonStyle.Danger).setDisabled(questions.length === 0),
          new ButtonBuilder().setCustomId('staff_daily_edit_points').setLabel('🌟 ปรับ/ลบแต้มเด็กดีผู้เล่น').setStyle(ButtonStyle.Secondary)
        )],
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (interaction.customId === 'staff_daily_edit_cfg') {
      const dqCfg = config?.dailyQuestSettings || {};
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:daily_cfg:set').setTitle('⚙️ ตั้งค่ารางวัลภารกิจรายวัน').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('minigame_reward').setLabel('เงินรางวัลเมื่อชนะมินิเกม (ตัวเลข)').setStyle(TextInputStyle.Short).setValue(String(dqCfg.minigameReward ?? 150)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('quiz_points').setLabel('จำนวนแต้มเด็กดีเมื่อตอบคำถามถูก').setStyle(TextInputStyle.Short).setValue(String(dqCfg.quizPointsReward ?? 1)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_daily_add_q') {
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:daily_q:add').setTitle('➕ เพิ่มคำถามภารกิจรายวัน').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('q_text').setLabel('โจทย์คำถาม').setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('choices_lines').setLabel('ตัวเลือก 4 ข้อ (ขึ้นบรรทัดใหม่ข้อละ 1 บรรทัด)').setStyle(TextInputStyle.Paragraph).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('correct_num').setLabel('ข้อที่ถูกต้อง (1, 2, 3 หรือ 4)').setStyle(TextInputStyle.Short).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_daily_del_q_menu') {
      const questions = config?.dailyQuestSettings?.questions || [];
      if (!questions.length) return interaction.reply({ content: '⚠️ ไม่มีคำถามให้ลบครับ', flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ content: '🗑️ เลือกคำถามที่ต้องการลบออกจากคลัง:', components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('staff_daily_del_q_select').setPlaceholder('เลือกคำถาม...').addOptions(questions.slice(0, 25).map((q, idx) => ({ label: `#${idx + 1}: ${q.question}`.slice(0, 100), value: String(idx) }))))], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_daily_edit_points') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      const record = await DailyQuest.findOne({ guildId, characterId: targetChar._id });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:daily_pts:${targetChar._id}:${state.targetUserId}`).setTitle(`🌟 แต้มเด็กดี: ${targetChar.name}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('pts_action').setLabel(`แต้มปัจจุบัน ${record?.goodKidPoints || 0} | ใส่ +5, -3 หรือ 0`.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true))
      ));
    }
    if (interaction.customId.startsWith('staff_view_page:')) {
      const [, mode, pageStr, filterRaw] = interaction.customId.split(':');
      const container = await buildAllViewPanel(guildId, mode, parseInt(pageStr, 10) || 0, filterRaw === 'all' ? null : filterRaw, config);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }
    if (interaction.customId === 'staff_payroll_char_menu') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const chars = await Character.find({ guildId, userId: state.targetUserId, status: 'approved' });
      if (!chars.length) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ content: `💼 **เลือกตัวละครของ <@${state.targetUserId}> เพื่อตั้งค่าเงินเดือนและธุรกิจ:**`, components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`staff_payroll_select_char:${state.targetUserId}`).setPlaceholder('เลือกตัวละคร...').addOptions(chars.slice(0, 25).map((c) => ({ label: `${c.isActive ? '🟢' : '⚪'} ${c.name}`.slice(0, 100), value: c._id.toString() }))))], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_tax_menu') {
      const taxCfg = config?.taxAndPayrollSettings || {};
      const taxEnabled = taxCfg.taxEnabled !== false;
      const biz = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };
      const bracketLines = getPersonalBrackets(taxCfg).map((b) => `\`${b.min.toLocaleString()}-${b.max ? b.max.toLocaleString() : 'ขึ้นไป'}\` (${b.rate}%)`).join(' | ');
      return interaction.reply({
        content: `### 🏛️ Government Tax System & ระบบเงินเดือนอัตโนมัติ\n• **สถานะ:** ${taxEnabled ? '🟢 เปิดใช้งาน' : '🔴 ปิดใช้งาน'}\n• **ยศรับเงินภาษี:** ${taxCfg.taxCollectorRoleId ? `<@&${taxCfg.taxCollectorRoleId}>` : '*ไม่ได้กำหนด*'}\n• **คลังรัฐบาล:** ${currencyIcon} \`${(taxCfg.treasuryBalance || 0).toLocaleString()}\` ${currencyName}\n• **วันจ่ายเงินเดือน:** วันที่ \`${taxCfg.payrollDay || 25}\`\n• **ภาษีบุคคลธรรมดา:** ${bracketLines}\n• **ภาษีธุรกิจ:** เล็ก \`${biz.small}%\` | กลาง \`${biz.medium}%\` | ใหญ่ \`${biz.large}%\`\n• **ภาษีฟุ่มเฟือย:** \`${taxCfg.luxuryTaxRate ?? 10}%\` | **ภาษีพนัน:** \`${config?.gambleSettings?.gambleTaxRate ?? 5}%\`\n• **ห้องแจ้งภาษี:** ${taxCfg.taxLogChannelId ? `<#${taxCfg.taxLogChannelId}>` : '*ไม่ได้กำหนด*'}`,
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('staff_tax_toggle_enable').setLabel(taxEnabled ? '🔴 ปิดระบบเก็บภาษี' : '🟢 เปิดระบบเก็บภาษี').setStyle(taxEnabled ? ButtonStyle.Danger : ButtonStyle.Success),
            new ButtonBuilder().setCustomId('staff_tax_edit_rates').setLabel('⚙️ ปรับวันจ่ายเงิน & % ภาษี').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('staff_tax_edit_personal').setLabel('📊 ปรับภาษีบุคคลธรรมดา').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('staff_tax_set_collector_role').setLabel('👑 เลือกยศรับเงินภาษี').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('staff_tax_set_channel').setLabel('📢 เลือกห้องใบแจ้งภาษี').setStyle(ButtonStyle.Secondary)
          ),
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('staff_tax_run_payroll_now').setLabel('💸 รันจ่ายเงินเดือน + หักภาษีทันที').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('staff_tax_run_biz_now').setLabel('🏢 รันหักภาษีธุรกิจทันที').setStyle(ButtonStyle.Primary)
          ),
        ],
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (interaction.customId === 'staff_tax_edit_personal') {
      const b = getPersonalBrackets(config?.taxAndPayrollSettings);
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:tax_personal:brackets').setTitle('📊 ปรับภาษีบุคคลธรรมดา (4 ขั้น)').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tier_1').setLabel('ขั้น 1: รายได้สูงสุด - %').setStyle(TextInputStyle.Short).setValue(`${b[0]?.max ?? 1000} - ${b[0]?.rate ?? 0}`).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tier_2').setLabel('ขั้น 2: รายได้สูงสุด - %').setStyle(TextInputStyle.Short).setValue(`${b[1]?.max ?? 5000} - ${b[1]?.rate ?? 5}`).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tier_3').setLabel('ขั้น 3: รายได้สูงสุด - %').setStyle(TextInputStyle.Short).setValue(`${b[2]?.max ?? 15000} - ${b[2]?.rate ?? 10}`).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('tier_4_rate').setLabel('ขั้น 4 (เกินขั้น 3): อัตราภาษี %').setStyle(TextInputStyle.Short).setValue(String(b[3]?.rate ?? 15)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_tax_set_collector_role') return interaction.reply({ content: '👑 เลือก **ยศรับเงินภาษี**:', components: [new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId('staff_tax_collector_role_select').setPlaceholder('เลือกยศ...').setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    if (interaction.customId === 'staff_tax_toggle_enable') {
      const current = config?.taxAndPayrollSettings?.taxEnabled !== false;
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'taxAndPayrollSettings.taxEnabled': !current } });
      return interaction.update({ content: !current ? '🟢 เปิดใช้งานระบบจัดเก็บภาษีแล้ว!' : '🔴 ปิดใช้งานระบบจัดเก็บภาษีแล้ว!', components: [] });
    }
    if (interaction.customId === 'staff_tax_edit_rates') {
      const taxCfg = config?.taxAndPayrollSettings || {};
      const biz = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:tax_cfg:rates').setTitle('⚙️ ตั้งค่าวันจ่ายเงินเดือนและอัตราภาษี').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('payroll_day').setLabel('วันที่จ่ายเงินเดือนในโรล (1 - 30)').setStyle(TextInputStyle.Short).setValue(String(taxCfg.payrollDay || 25)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('luxury_rate').setLabel('อัตราภาษีสินค้าฟุ่มเฟือย %').setStyle(TextInputStyle.Short).setValue(String(taxCfg.luxuryTaxRate ?? 10)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('biz_small').setLabel('ภาษีธุรกิจขนาดเล็ก %').setStyle(TextInputStyle.Short).setValue(String(biz.small ?? 3)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('biz_medium').setLabel('ภาษีธุรกิจขนาดกลาง %').setStyle(TextInputStyle.Short).setValue(String(biz.medium ?? 5)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('biz_large').setLabel('ภาษีธุรกิจขนาดใหญ่ %').setStyle(TextInputStyle.Short).setValue(String(biz.large ?? 8)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_tax_set_channel') return interaction.reply({ content: '📢 เลือกห้องแจ้งรายการหักภาษี:', components: [new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('staff_tax_log_channel_select').setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    if (interaction.customId === 'staff_tax_run_payroll_now') {
      const res = await runAutomatedPayrollAndTax(interaction.client, guildId, 'payroll');
      return interaction.reply({ content: `💸 รันจ่ายเงินเดือนสำเร็จ **${res.paidCount}** ตัวละคร`, flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_tax_run_biz_now') {
      const res = await runAutomatedPayrollAndTax(interaction.client, guildId, 'business_tax');
      return interaction.reply({ content: `🏢 รันหักภาษีธุรกิจสำเร็จ **${res.businessTaxCount}** ตัวละคร`, flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_item_luxury') {
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });
      item.isLuxury = !item.isLuxury;
      await item.save();
      return interaction.update({ content: `✅ อัปเดต ${item.icon} **${item.name}** เป็น **${item.isLuxury ? '💎 สินค้าฟุ่มเฟือย' : '📦 สินค้าทั่วไป'}**`, components: [] });
    }
    if (interaction.customId === 'staff_lottery_menu') {
      const draw = await getOrCreateCurrentDraw(guildId, config, interaction.client);
      const drawStatusText = draw.winningNumber
        ? `🔴 ออกรางวัลแล้ว (เลขที่ออก: \`${draw.winningNumber}\`)`
        : '🟢 เปิดรับซื้อ';
      return interaction.reply({
        content: `### 🎟️ ตั้งค่าระบบหวย\n• **งวดปัจจุบัน:** ${draw.drawLabel}\n• **สถานะงวด:** ${drawStatusText}\n• **ราคาซื้อ:** ${currencyIcon} \`${(config?.lotterySettings?.ticketPrice ?? 50).toLocaleString()}\`\n• **เงินรางวัล:** ${currencyIcon} \`${(config?.lotterySettings?.prizeAmount ?? 2000).toLocaleString()}\`\n• **ห้องประกาศผล:** ${config?.lotterySettings?.announceChannelId ? `<#${config.lotterySettings.announceChannelId}>` : '*ไม่ได้กำหนด*'}`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('staff_lottery_edit_cfg').setLabel('✏️ ตั้งราคาใบหวย & เงินรางวัล').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('staff_lottery_set_channel').setLabel('📢 เลือกห้องประกาศผลหวย').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('staff_lottery_force_draw').setLabel('🎲 ออกรางวัลงวดนี้ทันที').setStyle(ButtonStyle.Danger).setDisabled(Boolean(draw.winningNumber))
        )],
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (interaction.customId === 'staff_lottery_set_channel') return interaction.reply({ content: '📢 เลือกห้องประกาศผลหวย:', components: [new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('staff_lottery_channel_select').setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    if (interaction.customId === 'staff_lottery_edit_cfg') {
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:lottery:cfg').setTitle('🎟️ ตั้งค่าราคาใบหวย & เงินรางวัล').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('ticket_price').setLabel('ราคาซื้อใบลอตเตอรี่ต่อใบ').setStyle(TextInputStyle.Short).setValue(String(config?.lotterySettings?.ticketPrice ?? 50)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('prize_amount').setLabel('เงินรางวัลเมื่อถูกหวย').setStyle(TextInputStyle.Short).setValue(String(config?.lotterySettings?.prizeAmount ?? 2000)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_lottery_force_draw') {
      const draw = await getOrCreateCurrentDraw(guildId, config, interaction.client);
      if (draw.winningNumber) {
        return interaction.reply({
          content: `⚠️ **${draw.drawLabel}** ออกรางวัลไปแล้ว (เลขที่ออก: **\`${draw.winningNumber}\`**)`,
          flags: [MessageFlags.Ephemeral],
        });
      }
      const winNum = String(crypto.randomInt(0, 100)).padStart(2, '0');
      const updatedDraw = await LotteryDraw.findOneAndUpdate(
        { _id: draw._id, winningNumber: null },
        { $set: { winningNumber: winNum, drawnAt: new Date() } },
        { returnDocument: 'after' }
      );
      if (!updatedDraw) {
        const latestDraw = await LotteryDraw.findById(draw._id).catch(() => null);
        return interaction.reply({
          content: `⚠️ **${draw.drawLabel}** ถูกออกรางวัลไปแล้ว${latestDraw?.winningNumber ? ` (เลขที่ออก: **\`${latestDraw.winningNumber}\`**)` : ''}`,
          flags: [MessageFlags.Ephemeral],
        });
      }
      await announceLotteryResult(interaction.client, guildId, config, updatedDraw);
      return interaction.reply({ content: `🎉 ออกรางวัล **${updatedDraw.drawLabel}** เลข **\`${updatedDraw.winningNumber}\`** เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_pet_menu') {
      const pool = config?.petSettings?.dialoguePool || [];
      return interaction.reply({
        content: `### 🐾 ตั้งค่าระบบสัตว์เลี้ยง & คลังข้อความ\n• **ราคาเริ่มต้น:** ${currencyIcon} \`${(config?.petSettings?.defaultPrice ?? 500).toLocaleString()}\`\n• **โอกาสใบ้เลข:** \`${config?.petSettings?.happyChance ?? 40}%\`\n\n💬 **คลังข้อความ (${pool.length}):**\n${pool.map((t, i) => `**${i + 1}.** "${t}"`).join('\n') || '*ยังไม่มีข้อความ*'}`,
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('staff_pet_edit_general').setLabel('⚙️ ตั้งราคากลาง & เรทใบ้เลข').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('staff_pet_add_msg').setLabel('➕ สร้างข้อความสัตว์เลี้ยง').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('staff_pet_del_msg_menu').setLabel('🗑️ ลบข้อความ').setStyle(ButtonStyle.Danger).setDisabled(pool.length === 0),
            new ButtonBuilder().setCustomId('pet_staff_open').setLabel('🐾 ลบสัตว์เลี้ยงผู้เล่น').setStyle(ButtonStyle.Danger)
          ),
          new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('staff_pet_species_select').setPlaceholder('ปรับราคา / เปิด-ปิด (ชุดที่ 1)...').addOptions(PET_SPECIES.slice(0, 15).map((s) => ({ label: `${s.icon} ${s.name} — ${getPetPrice(config, s.key)}`.slice(0, 100), value: s.key })))),
          new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('staff_pet_species_select_2').setPlaceholder('ปรับราคา / เปิด-ปิด (ชุดที่ 2)...').addOptions(PET_SPECIES.slice(15).map((s) => ({ label: `${s.icon} ${s.name} — ${getPetPrice(config, s.key)}`.slice(0, 100), value: s.key })))),
        ],
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (interaction.customId === 'staff_pet_edit_general') {
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:pet_general:cfg').setTitle('⚙️ ตั้งค่าระบบสัตว์เลี้ยง').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('default_price').setLabel('ราคาขายสัตว์เลี้ยงเริ่มต้น').setStyle(TextInputStyle.Short).setValue(String(config?.petSettings?.defaultPrice ?? 500)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('happy_chance').setLabel('โอกาส % ใบ้เลข (0 - 100)').setStyle(TextInputStyle.Short).setValue(String(config?.petSettings?.happyChance ?? 40)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_pet_add_msg') {
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:pet_msg:add').setTitle('➕ สร้างข้อความคำพูดสัตว์เลี้ยง').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('speech_text').setLabel('ข้อความที่จะสุ่มแสดง').setStyle(TextInputStyle.Paragraph).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_pet_del_msg_menu') {
      const pool = config?.petSettings?.dialoguePool || [];
      if (!pool.length) return interaction.reply({ content: '⚠️ ไม่มีข้อความให้ลบครับ', flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ content: '🗑️ เลือกข้อความที่ต้องการลบ:', components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('staff_pet_del_msg_select').addOptions(pool.slice(0, 25).map((txt, idx) => ({ label: `#${idx + 1}: ${txt}`.slice(0, 100), value: String(idx) }))))], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_btn_delete_char') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const chars = await Character.find({ guildId, userId: state.targetUserId });
      if (!chars.length) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละคร`, flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ content: `🗑️ **เลือกตัวละครของ <@${state.targetUserId}> ที่ต้องการลบ:**`, components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`staff_select_delete_char:${state.targetUserId}`).addOptions(chars.slice(0, 25).map((c) => ({ label: `${c.isActive ? '🟢' : '👤'} ${c.name}`.slice(0, 100), value: c._id.toString() }))))], flags: [MessageFlags.Ephemeral] });
    }
    if (interaction.customId.startsWith('staff_confirm_delete_char:')) {
      const [, targetUserId, targetCharId] = interaction.customId.split(':');
      const char = await Character.findById(targetCharId);
      if (!char) return interaction.update({ content: '⚠️ ไม่พบข้อมูลตัวละครนี้', components: [] });
      await CharacterWallet.deleteOne({ characterId: char._id, guildId });
      await PlayerInventory.deleteOne({ characterId: char._id, guildId });
      await CharacterPayroll.deleteOne({ characterId: char._id, guildId });
      await DailyQuest.deleteOne({ characterId: char._id, guildId });
      await Character.findByIdAndDelete(char._id);
      await getActiveCharacter(guildId, targetUserId);
      return interaction.update({ content: `✅ ลบตัวละคร **"${char.name}"** ของ <@${targetUserId}> เรียบร้อยแล้ว!`, components: [] });
    }
    if (interaction.customId === 'staff_cancel_delete_char') return interaction.update({ content: '❎ ยกเลิกการลบตัวละครเรียบร้อยแล้ว', components: [] });
    if (interaction.customId === 'staff_gamble_edit_tax') {
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:gamble_tax:set').setTitle('💸 ตั้งค่าอัตราภาษีพนัน').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gamble_tax_rate').setLabel('อัตราภาษีพนัน % (0 - 100)').setStyle(TextInputStyle.Short).setValue(String(config?.gambleSettings?.gambleTaxRate ?? 5)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_gamble_set_alert_channel') return interaction.reply({ content: '📢 เลือกห้องแจ้งเตือนชนะพนัน:', components: [new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId('staff_gamble_alert_channel_select').setChannelTypes(ChannelType.GuildText).setMinValues(1).setMaxValues(1))], flags: [MessageFlags.Ephemeral] });
    if (interaction.customId === 'staff_gamble_menu') {
      const gambleTaxRate = config?.gambleSettings?.gambleTaxRate ?? 5;
      const lines = Object.entries(GAME_META).map(([key, info]) => { const g = getGameConfig(config, key); return `${info.icon} **${info.name}** — ขั้นต่ำ: \`${g.minBet}\` | ชนะ: \`${g.winRate}%\` | คูณ: \`${g.payoutMultiplier}x\``; });
      return interaction.reply({
        content: `🎲 **ตั้งค่าเกมพนัน**\n• **ภาษีพนัน:** \`${gambleTaxRate}%\`\n• **ห้องแจ้งเตือน:** ${config?.gambleSettings?.winAlertChannelId ? `<#${config.gambleSettings.winAlertChannelId}>` : '*ไม่ได้กำหนด*'}\n\n${lines.join('\n')}`,
        components: [
          new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('staff_gamble_select').setPlaceholder('เลือกเกมพนัน...').addOptions(Object.entries(GAME_META).map(([key, info]) => ({ label: `${info.icon} ${info.name}`, value: key })))),
          new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('staff_gamble_edit_tax').setLabel(`💸 ตั้งภาษีพนัน (${gambleTaxRate}%)`).setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('staff_gamble_set_alert_channel').setLabel('📢 เลือกห้องแจ้งเตือนชนะพนัน').setStyle(ButtonStyle.Success)
          ),
        ],
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (interaction.customId === 'staff_page_prev') { state.page = Math.max(0, state.page - 1); return interaction.update({ components: [await buildStaffPanel(interaction)], flags: [MessageFlags.IsComponentsV2] }); }
    if (interaction.customId === 'staff_page_next') { state.page += 1; return interaction.update({ components: [await buildStaffPanel(interaction)], flags: [MessageFlags.IsComponentsV2] }); }
    if (interaction.customId === 'staff_btn_refresh') { return interaction.update({ components: [await buildStaffPanel(interaction)], flags: [MessageFlags.IsComponentsV2] }); }
    if (interaction.customId === 'staff_clock_set') {
      const rp = getRoleplayDateTime(config);
      const currentTimeStr = `${String(rp.hour).padStart(2, '0')}:${String(rp.minute).padStart(2, '0')}`;
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:clock:set').setTitle('⏰ ตั้งนาฬิกาเฉพาะของโรล').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('era_label').setLabel('วันที่ / เดือน / ปี ของโรล').setStyle(TextInputStyle.Short).setValue(rp.displayDate).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('time_str').setLabel('เวลาเริ่มต้น (HH:MM)').setStyle(TextInputStyle.Short).setValue(currentTimeStr).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('time_speed').setLabel('ความเร็วเวลา (1=ปกติ, 0=หยุด)').setStyle(TextInputStyle.Short).setValue(String(config?.rpTimeSpeed ?? 1)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_prof_view') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      return interaction.reply({ components: [await buildProfilePanel(interaction, targetChar, true)], flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] });
    }
    if (interaction.customId === 'staff_prof_info') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:prof_info:${targetChar._id}`).setTitle(`✏️ แก้ข้อมูลโปรไฟล์: ${targetChar.name}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('char_name').setLabel('ชื่อตัวละคร').setStyle(TextInputStyle.Short).setValue(targetChar.name).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('char_race').setLabel('เผ่าพันธุ์').setStyle(TextInputStyle.Short).setValue(targetChar.race || 'ไม่ระบุ').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('char_age').setLabel('อายุ').setStyle(TextInputStyle.Short).setValue(targetChar.age || 'ไม่ระบุ').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('char_job').setLabel('อาชีพ').setStyle(TextInputStyle.Short).setValue(targetChar.job || 'ไม่ระบุ').setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('char_faction').setLabel('ฝ่าย / สังกัด').setStyle(TextInputStyle.Short).setValue(targetChar.faction || 'ไม่ระบุ').setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_prof_stat') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:prof_stat:${targetChar._id}`).setTitle(`📊 แก้สเตตัส: ${targetChar.name}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('hp_val').setLabel('ค่า HP ปัจจุบัน').setStyle(TextInputStyle.Short).setValue(String(targetChar.hp ?? 100)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('mp_val').setLabel('ค่า MP ปัจจุบัน').setStyle(TextInputStyle.Short).setValue(String(targetChar.mp ?? 50)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_prof_note') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:prof_note:${targetChar._id}`).setTitle(`📝 หมายเหตุ: ${targetChar.name}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('note_text').setLabel('ข้อความหมายเหตุ').setStyle(TextInputStyle.Paragraph).setValue(targetChar.note || 'ไม่มีหมายเหตุ').setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_item_stat') {
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:item_stat:${item._id}`).setTitle(`🧪 โบนัสสเตตัส: ${item.name}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('hp_bonus').setLabel('เพิ่มค่า HP เมื่อกดใช้').setStyle(TextInputStyle.Short).setValue(String(item.hpBonus || 0)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('mp_bonus').setLabel('เพิ่มค่า MP เมื่อกดใช้').setStyle(TextInputStyle.Short).setValue(String(item.mpBonus || 0)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_money_view_all') return interaction.reply({ components: [await buildAllViewPanel(guildId, 'money', 0, null, config)], flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] });
    if (['staff_money_add', 'staff_money_remove'].includes(interaction.customId)) {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      const mode = interaction.customId === 'staff_money_add' ? 'add' : 'remove';
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:money:${mode}:${state.targetUserId}`).setTitle(mode === 'add' ? '➕ เพิ่มเงินเข้ากระเป๋า' : '➖ ลบเงินออกจากกระเป๋า').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('amount_input').setLabel('ระบุจำนวนเงิน (ตัวเลขเท่านั้น)').setStyle(TextInputStyle.Short).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_item_create') {
      return interaction.showModal(new ModalBuilder().setCustomId('staff_modal:item:create').setTitle('🆕 สร้างไอเท็มใหม่เข้าระบบ').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_name').setLabel('ชื่อไอเท็ม').setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_desc').setLabel('คำอธิบาย / คุณสมบัติไอเท็ม').setStyle(TextInputStyle.Paragraph).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_buy_price').setLabel('ราคาซื้อในร้านค้า').setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_sell_price').setLabel('ราคาขายคืน').setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_stock').setLabel('จำนวน (-1 = ไม่จำกัด)').setStyle(TextInputStyle.Short).setValue('-1').setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_item_edit') {
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:item:edit:${item._id}`).setTitle('✏️ แก้ไขไอเท็ม').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_name').setLabel('ชื่อไอเท็ม').setStyle(TextInputStyle.Short).setValue(`${item.icon !== '📦' ? `${item.icon} ` : ''}${item.name}`).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_desc').setLabel('คำอธิบาย').setStyle(TextInputStyle.Paragraph).setValue(item.description).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_buy_price').setLabel('ราคาซื้อ').setStyle(TextInputStyle.Short).setValue(String(item.buyPrice)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_sell_price').setLabel('ราคาขายคืน').setStyle(TextInputStyle.Short).setValue(String(item.sellPrice)).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_stock').setLabel('จำนวน (-1 = ไม่จำกัด)').setStyle(TextInputStyle.Short).setValue(String(item.stock ?? -1)).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_item_toggle') {
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });
      if (item.inShop) { item.inShop = false; await item.save(); return interaction.update({ content: `🔴 ปิดวางขาย ${item.icon} **${item.name}** เรียบร้อยแล้ว!`, components: [] }); }
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:item:open_shop:${item._id}`).setTitle(`🟢 เปิดวางขาย: ${item.name}`.slice(0, 45)).addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('item_stock').setLabel('จำนวนชิ้นที่จะวางขาย (-1 = ไม่จำกัด)').setStyle(TextInputStyle.Short).setValue(item.stock > 0 ? String(item.stock) : '-1').setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_item_delete') {
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      await ShopItem.findByIdAndDelete(state.selectedItemId); state.selectedItemId = null;
      return interaction.update({ components: [await buildStaffPanel(interaction)], flags: [MessageFlags.IsComponentsV2] });
    }
    if (interaction.customId === 'staff_inv_give') {
      if (!state.targetUserId) return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายก่อน', flags: [MessageFlags.Ephemeral] });
      if (!state.selectedItemId) return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      return interaction.showModal(new ModalBuilder().setCustomId(`staff_modal:inv:give:${state.targetUserId}:${state.selectedItemId}`).setTitle('🎁 ระบุจำนวนชิ้นที่จะเสก').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('qty_input').setLabel('จำนวนชิ้น (ตัวเลขเท่านั้น)').setStyle(TextInputStyle.Short).setRequired(true))
      ));
    }
    if (interaction.customId === 'staff_char_view_all') return interaction.reply({ components: [await buildAllViewPanel(guildId, 'char', 0, null, config)], flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] });
    if (interaction.customId === 'staff_inv_view_all') return interaction.reply({ components: [await buildAllViewPanel(guildId, 'inv', 0, null, config)], flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] });
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('staff_modal:')) {
    const [, category, mode, param1, param2] = interaction.customId.split(':');

    if (category === 'money_role') {
      const amount = parseInt(interaction.fields.getTextInputValue('amount_input'), 10);
      if (isNaN(amount) || amount <= 0) return interaction.reply({ content: '❌ กรุณากรอกตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
      await interaction.guild.members.fetch();
      const roleMembers = interaction.guild.members.cache.filter((m) => !m.user.bot && m.roles.cache.has(param1));
      let updatedCount = 0; let skippedCount = 0;
      for (const member of roleMembers.values()) {
        const targetChar = await getActiveCharacter(guildId, member.id, member);
        if (!targetChar) { skippedCount++; continue; }
        if (mode === 'add') await CharacterWallet.findOneAndUpdate({ characterId: targetChar._id, guildId }, { $inc: { balance: amount }, $setOnInsert: { userId: member.id } }, { upsert: true });
        else { const w = await CharacterWallet.findOne({ characterId: targetChar._id, guildId }); await CharacterWallet.findOneAndUpdate({ characterId: targetChar._id, guildId }, { $set: { balance: Math.max(0, (w?.balance || 0) - amount) }, $setOnInsert: { userId: member.id } }, { upsert: true }); }
        updatedCount++;
      }
      return interaction.editReply({ content: `✅ **${mode === 'add' ? 'เพิ่มเงิน' : 'หักเงิน'}ตามยศ <@&${param1}> สำเร็จ!** (${updatedCount} ตัวละคร${skippedCount ? `, ข้าม ${skippedCount} คน` : ''})` });
    }
    if (category === 'gamble_tax') {
      const rate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('gamble_tax_rate')) || 0));
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'gambleSettings.gambleTaxRate': rate } });
      return interaction.reply({ content: `✅ ตั้งค่า **ภาษีพนัน** เป็น \`${rate}%\` เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'daily_cfg') {
      const minigameReward = Math.max(0, parseInt(interaction.fields.getTextInputValue('minigame_reward'), 10) || 0);
      const quizPoints = Math.max(1, parseInt(interaction.fields.getTextInputValue('quiz_points'), 10) || 1);
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'dailyQuestSettings.minigameReward': minigameReward, 'dailyQuestSettings.quizPointsReward': quizPoints } });
      return interaction.reply({ content: `✅ อัปเดตรางวัลภารกิจรายวันเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'daily_q' && mode === 'add') {
      const question = interaction.fields.getTextInputValue('q_text').trim();
      const rawLines = interaction.fields.getTextInputValue('choices_lines').split('\n').map((l) => l.trim()).filter(Boolean);
      const correctNum = parseInt(interaction.fields.getTextInputValue('correct_num'), 10);
      if (rawLines.length !== 4 || isNaN(correctNum) || correctNum < 1 || correctNum > 4) return interaction.reply({ content: '❌ กรุณากรอกตัวเลือก 4 บรรทัด และเลขคำตอบ 1-4', flags: [MessageFlags.Ephemeral] });
      await GuildConfig.findOneAndUpdate({ guildId }, { $push: { 'dailyQuestSettings.questions': { question, choices: rawLines, answerIndex: correctNum - 1 } } });
      return interaction.reply({ content: `✅ เพิ่มคำถามใหม่เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'daily_pts') {
      const char = await Character.findById(mode);
      if (!char) return interaction.reply({ content: '⚠️ ไม่พบตัวละครนี้', flags: [MessageFlags.Ephemeral] });
      let record = await DailyQuest.findOne({ guildId, characterId: char._id });
      if (!record) record = await DailyQuest.create({ guildId, characterId: char._id, userId: param1, goodKidPoints: 0 });
      const rawVal = interaction.fields.getTextInputValue('pts_action').trim();
      if (rawVal === '0') record.goodKidPoints = 0;
      else { const delta = parseInt(rawVal, 10); if (isNaN(delta)) return interaction.reply({ content: '❌ รูปแบบไม่ถูกต้อง', flags: [MessageFlags.Ephemeral] }); record.goodKidPoints = Math.max(0, record.goodKidPoints + delta); }
      await record.save();
      return interaction.reply({ content: `✅ อัปเดตแต้มเด็กดีของ **${char.name}** คงเหลือ \`${record.goodKidPoints.toLocaleString()}\` แต้ม`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'tax_personal') {
      const parseTier = (raw, fm, fr) => { const p = raw.split(/[-:,/]/).map((s) => s.trim()); return { max: Math.max(1, parseInt(p[0], 10) || fm), rate: Math.min(100, Math.max(0, parseFloat(p[1]) ?? fr)) }; };
      const sorted = [parseTier(interaction.fields.getTextInputValue('tier_1'), 1000, 0), parseTier(interaction.fields.getTextInputValue('tier_2'), 5000, 5), parseTier(interaction.fields.getTextInputValue('tier_3'), 15000, 10)].sort((a, b) => a.max - b.max);
      const t4Rate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('tier_4_rate')) || 0));
      const newBrackets = [{ min: 0, max: sorted[0].max, rate: sorted[0].rate }, { min: sorted[0].max + 1, max: sorted[1].max, rate: sorted[1].rate }, { min: sorted[1].max + 1, max: sorted[2].max, rate: sorted[2].rate }, { min: sorted[2].max + 1, max: null, rate: t4Rate }];
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'taxAndPayrollSettings.personalTaxBrackets': newBrackets } });
      return interaction.reply({ content: `✅ อัปเดตตารางภาษีเงินได้บุคคลธรรมดาเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'payroll_char') {
      const rawType = interaction.fields.getTextInputValue('account_type').trim().toLowerCase();
      const rawTier = interaction.fields.getTextInputValue('business_tier').trim().toLowerCase();
      await CharacterPayroll.findOneAndUpdate({ guildId, characterId: mode }, { $set: { userId: param1, businessOrOrgName: interaction.fields.getTextInputValue('org_name').trim() || 'บุคคลธรรมดา', accountType: ['personal', 'business', 'pension'].includes(rawType) ? rawType : 'personal', businessTier: ['small', 'medium', 'large', 'none'].includes(rawTier) ? rawTier : 'none', monthlySalary: Math.max(0, parseInt(interaction.fields.getTextInputValue('monthly_salary'), 10) || 0), monthlyNetProfit: Math.max(0, parseInt(interaction.fields.getTextInputValue('monthly_profit'), 10) || 0) } }, { upsert: true });
      return interaction.reply({ content: `✅ อัปเดตข้อมูลเงินเดือน & ธุรกิจเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'tax_cfg') {
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'taxAndPayrollSettings.payrollDay': Math.min(30, Math.max(1, parseInt(interaction.fields.getTextInputValue('payroll_day'), 10) || 25)), 'taxAndPayrollSettings.luxuryTaxRate': Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('luxury_rate')) || 0)), 'taxAndPayrollSettings.businessTaxRates': { small: Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('biz_small')) || 0)), medium: Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('biz_medium')) || 0)), large: Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('biz_large')) || 0)) } } });
      return interaction.reply({ content: `✅ อัปเดตอัตราภาษีและวันจ่ายเงินเดือนเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'lottery') {
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'lotterySettings.ticketPrice': Math.max(1, parseInt(interaction.fields.getTextInputValue('ticket_price'), 10) || 50), 'lotterySettings.prizeAmount': Math.max(1, parseInt(interaction.fields.getTextInputValue('prize_amount'), 10) || 2000) } });
      return interaction.reply({ content: `✅ อัปเดตการตั้งค่าระบบหวยเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'pet_general') {
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'petSettings.defaultPrice': Math.max(0, parseInt(interaction.fields.getTextInputValue('default_price'), 10) || 500), 'petSettings.happyChance': Math.min(100, Math.max(0, parseInt(interaction.fields.getTextInputValue('happy_chance'), 10) || 40)) } });
      return interaction.reply({ content: `✅ อัปเดตการตั้งค่าระบบสัตว์เลี้ยงเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'pet_species') {
      const price = Math.max(0, parseInt(interaction.fields.getTextInputValue('species_price'), 10) || 0);
      const enabled = interaction.fields.getTextInputValue('species_enabled').trim() !== '0';
      const disabledList = new Set(config?.petSettings?.disabledSpecies || []);
      if (enabled) disabledList.delete(mode); else disabledList.add(mode);
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { [`petSettings.customPrices.${mode}`]: price, 'petSettings.disabledSpecies': Array.from(disabledList) } });
      return interaction.reply({ content: `✅ อัปเดตข้อมูลสัตว์เลี้ยงเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'pet_msg' && mode === 'add') {
      const speech = interaction.fields.getTextInputValue('speech_text').trim();
      if (!speech) return interaction.reply({ content: '❌ กรุณากรอกข้อความ', flags: [MessageFlags.Ephemeral] });
      await GuildConfig.findOneAndUpdate({ guildId }, { $push: { 'petSettings.dialoguePool': speech } });
      return interaction.reply({ content: `✅ เพิ่มข้อความคำพูดสัตว์เลี้ยงเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'gamble') {
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { [`gambleSettings.${mode}`]: { minBet: Math.max(1, parseInt(interaction.fields.getTextInputValue('min_bet'), 10) || 10), winRate: Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('win_rate')) || 50)), payoutMultiplier: Math.max(1.1, parseFloat(interaction.fields.getTextInputValue('payout_mult')) || 2) } } });
      return interaction.reply({ content: `✅ อัปเดตการตั้งค่าเกมพนันเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'clock') {
      const eraLabelInput = interaction.fields.getTextInputValue('era_label').trim();
      const dayMatch = eraLabelInput.match(/วันที่\s*(\d+)/);
      const monthMatch = eraLabelInput.match(/เดือน(?:ที่)?\s*(\d+)/);
      const yearMatch = eraLabelInput.match(/ปี(?:ศักราช|ที่)?\s*(\d+)/);
      if (!dayMatch || !monthMatch || !yearMatch) {
        return interaction.reply({ content: '❌ รูปแบบวันที่ไม่ถูกต้อง กรุณาระบุให้ครบทั้ง วันที่ เดือน และ ปี (เช่น `วันที่ 1 เดือน 1 ปีที่ 1`)', flags: [MessageFlags.Ephemeral] });
      }
      const dayVal = parseInt(dayMatch[1], 10);
      const monthVal = parseInt(monthMatch[1], 10);
      const yearVal = parseInt(yearMatch[1], 10);
      if (dayVal < 1 || dayVal > 30 || monthVal < 1 || monthVal > 12 || yearVal < 1) {
        return interaction.reply({ content: '❌ ค่าวันที่ต้องอยู่ระหว่าง 1-30, เดือน 1-12 และปีต้องมากกว่าหรือเท่ากับ 1', flags: [MessageFlags.Ephemeral] });
      }
      const match = interaction.fields.getTextInputValue('time_str').trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!match) return interaction.reply({ content: '❌ รูปแบบเวลาไม่ถูกต้อง (HH:MM)', flags: [MessageFlags.Ephemeral] });
      const hourVal = parseInt(match[1], 10);
      const minuteVal = parseInt(match[2], 10);
      if (hourVal < 0 || hourVal > 23 || minuteVal < 0 || minuteVal > 59) {
        return interaction.reply({ content: '❌ เวลาต้องอยู่ระหว่าง 00:00 ถึง 23:59', flags: [MessageFlags.Ephemeral] });
      }
      const speed = parseFloat(interaction.fields.getTextInputValue('time_speed').trim());
      if (!Number.isFinite(speed) || speed < 0) {
        return interaction.reply({ content: '❌ ความเร็วเวลาต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป (1=ปกติ, 0=หยุด)', flags: [MessageFlags.Ephemeral] });
      }
      const baseDate = new Date(Date.UTC(2026, 0, 1, hourVal, minuteVal, 0));
      const updatedCfg = await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { rpEraLabel: eraLabelInput, rpBaseTimestamp: baseDate.getTime(), rpRealUpdatedAt: Date.now(), rpTimeSpeed: speed } },
        { returnDocument: 'after' }
      );
      return interaction.reply({ content: `✅ ตั้งนาฬิกาเฉพาะของโรลเรียบร้อยแล้ว!\n${formatRoleplayClock(updatedCfg)}`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'prof_info') {
      await Character.findByIdAndUpdate(mode, { $set: { name: interaction.fields.getTextInputValue('char_name').trim(), race: interaction.fields.getTextInputValue('char_race').trim(), age: interaction.fields.getTextInputValue('char_age').trim(), job: interaction.fields.getTextInputValue('char_job').trim(), faction: interaction.fields.getTextInputValue('char_faction').trim() } });
      return interaction.reply({ content: `✅ อัปเดตข้อมูลโปรไฟล์เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'prof_stat') {
      const hp = parseInt(interaction.fields.getTextInputValue('hp_val'), 10);
      const mp = parseInt(interaction.fields.getTextInputValue('mp_val'), 10);
      if (isNaN(hp) || isNaN(mp)) return interaction.reply({ content: '❌ กรุณากรอกค่า HP และ MP เป็นตัวเลข', flags: [MessageFlags.Ephemeral] });
      await Character.findByIdAndUpdate(mode, { $set: { hp, mp } });
      return interaction.reply({ content: `✅ อัปเดตสเตตัส HP/MP เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'prof_note') {
      await Character.findByIdAndUpdate(mode, { $set: { note: interaction.fields.getTextInputValue('note_text').trim() } });
      return interaction.reply({ content: `✅ อัปเดตหมายเหตุเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'item_stat') {
      await ShopItem.findByIdAndUpdate(mode, { $set: { hpBonus: parseInt(interaction.fields.getTextInputValue('hp_bonus'), 10) || 0, mpBonus: parseInt(interaction.fields.getTextInputValue('mp_bonus'), 10) || 0 } });
      return interaction.reply({ content: `✅ ตั้งค่าโบนัสสเตตัสไอเท็มเรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'money') {
      const amount = parseInt(interaction.fields.getTextInputValue('amount_input'), 10);
      if (isNaN(amount) || amount <= 0) return interaction.reply({ content: '❌ กรุณากรอกตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, param1);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${param1}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      if (mode === 'add') {
        const w = await CharacterWallet.findOneAndUpdate({ characterId: targetChar._id, guildId }, { $inc: { balance: amount }, $setOnInsert: { userId: param1 } }, { upsert: true, returnDocument: 'after' });
        return interaction.reply({ content: `✅ เพิ่มเงิน **${amount.toLocaleString()}** ${currencyName} ให้ **${targetChar.name}** (ยอดใหม่: \`${w.balance.toLocaleString()}\`)`, flags: [MessageFlags.Ephemeral] });
      }
      const w = await CharacterWallet.findOne({ characterId: targetChar._id, guildId });
      const newBal = Math.max(0, (w?.balance || 0) - amount);
      await CharacterWallet.findOneAndUpdate({ characterId: targetChar._id, guildId }, { $set: { balance: newBal }, $setOnInsert: { userId: param1 } }, { upsert: true });
      return interaction.reply({ content: `✅ หักเงิน **${amount.toLocaleString()}** ${currencyName} จาก **${targetChar.name}** (คงเหลือ: \`${newBal.toLocaleString()}\`)`, flags: [MessageFlags.Ephemeral] });
    }
    if (category === 'item') {
      if (mode === 'open_shop') {
        const rawStock = parseInt(interaction.fields.getTextInputValue('item_stock'), 10);
        if (isNaN(rawStock) || rawStock === 0 || rawStock < -1) return interaction.reply({ content: '❌ ระบุจำนวนไม่ถูกต้อง', flags: [MessageFlags.Ephemeral] });
        const updatedItem = await ShopItem.findByIdAndUpdate(param1, { $set: { inShop: true, stock: rawStock } }, { returnDocument: 'after' });
        return interaction.reply({ content: `🟢 เปิดวางขาย ${updatedItem.icon} **${updatedItem.name}** เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
      }
      const name = interaction.fields.getTextInputValue('item_name').trim();
      const description = interaction.fields.getTextInputValue('item_desc').trim();
      const buyPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_buy_price'), 10) || 0);
      const sellPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_sell_price'), 10) || 0);
      const rawStock = parseInt(interaction.fields.getTextInputValue('item_stock'), 10);
      const stock = isNaN(rawStock) || rawStock < -1 ? -1 : rawStock;
      const inShop = buyPrice > 0 && (stock === -1 || stock > 0);
      if (mode === 'create') { await ShopItem.create({ guildId, name, icon: '📦', description, buyPrice, sellPrice, stock, inShop }); return interaction.reply({ content: `✅ สร้างไอเท็ม **${name}** เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] }); }
      if (mode === 'edit') {
        const oldItem = await ShopItem.findById(param1);
        await ShopItem.findByIdAndUpdate(param1, { $set: { name, icon: '📦', description, buyPrice, sellPrice, stock, inShop } });
        if (oldItem && oldItem.name !== name) {
          const oldKey = (oldItem.name || '').trim().toLowerCase();
          const zonesToSync = await ForageZone.find({ guildId });
          for (const z of zonesToSync) {
            let changed = false;
            for (const zi of z.items) {
              if ((zi.itemId && zi.itemId.toString() === param1) || (zi.name || '').trim().toLowerCase() === oldKey) {
                zi.name = name;
                changed = true;
              }
            }
            if (changed) await z.save();
          }
        }
        return interaction.reply({ content: `✅ อัปเดตไอเท็ม **${name}** เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
      }
    }
    if (category === 'inv') {
      const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
      if (isNaN(qty) || qty <= 0) return interaction.reply({ content: '❌ ระบุจำนวนมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      const targetChar = await getActiveCharacter(guildId, param1);
      if (!targetChar) return interaction.reply({ content: `⚠️ <@${param1}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(param2);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้ในระบบ', flags: [MessageFlags.Ephemeral] });
      let targetInv = await PlayerInventory.findOne({ characterId: targetChar._id, guildId });
      if (!targetInv) targetInv = await PlayerInventory.create({ characterId: targetChar._id, userId: param1, guildId, items: [] });
      const existingIdx = targetInv.items.findIndex((e) => e.itemId.toString() === param2);
      if (existingIdx >= 0) targetInv.items[existingIdx].quantity += qty; else targetInv.items.push({ itemId: param2, quantity: qty });
      await targetInv.save();
      return interaction.reply({ content: `🎁 เสก ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น ให้ **${targetChar.name}** เรียบร้อยแล้ว!`, flags: [MessageFlags.Ephemeral] });
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('สตาฟ')
    .setDescription('เปิดแผงควบคุมสำหรับสตาฟ (จัดการระบบทั้งหมดในเซิร์ฟเวอร์)'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId) return interaction.reply({ content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า กรุณาพิมพ์ `/ตั้งค่า` ก่อน', flags: [MessageFlags.Ephemeral] });
    if (!interaction.member.roles.cache.has(config.staffRoleId)) return interaction.reply({ content: '🚫 เฉพาะผู้ที่มี **ยศสตาฟ** เท่านั้นที่ใช้งานคำสั่งนี้ได้', flags: [MessageFlags.Ephemeral] });
    return interaction.reply({ components: [await buildStaffPanel(interaction)], flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] });
  },
};
