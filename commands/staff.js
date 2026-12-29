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
import { PET_SPECIES, getPetPrice } from './pet.js';
import { runAutomatedPayrollAndTax, getPersonalBrackets } from './payroll_tax.js';
import { Mission, MissionProgress } from '../models/Mission.js';
import { TravelLocation, TravelSettings } from '../models/TravelLocation.js';

// ============================================================================
// รวมระบบภารกิจ (Mission Admin) และระบบเดินทาง (Travel Admin) ไว้ในไฟล์นี้โดยตรง
// ============================================================================

/**
 * เรียกใช้ฟังก์ชันนี้เพื่อสร้างแถวปุ่ม "📜 ระบบภารกิจ (กระดานเควส)" ไปวางในแผง /สตาฟ
 */
export function buildStaffMissionButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('staff_mission_menu')
      .setLabel('📜 ระบบภารกิจ (กระดานเควส)')
      .setStyle(ButtonStyle.Primary)
  );
}

/**
 * จัดการ interaction ที่ customId ขึ้นต้นด้วย staff_mission_ หรือ staff_modal:mission:
 * คืนค่า true หากจัดการแล้ว, false หากไม่ใช่ interaction ของระบบภารกิจ
 */
export async function handleStaffMissionInteraction(interaction) {
  const customId = interaction.customId || '';
  const isMissionBtnOrSelect = customId.startsWith('staff_mission_');
  const isMissionModal = interaction.isModalSubmit() && customId.startsWith('staff_modal:mission:');
  if (!isMissionBtnOrSelect && !isMissionModal) return false;

  const guildId = interaction.guild.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  // --- StringSelectMenu ---
  if (interaction.isStringSelectMenu() && customId === 'staff_mission_pick_manage') {
    const missionId = interaction.values[0];
    const m = await Mission.findById(missionId);
    if (!m) {
      await interaction.update({ content: '❌ ไม่พบภารกิจนี้แล้ว', components: [] });
      return true;
    }

    const receiverText = m.receiverUserId
      ? `<@${m.receiverUserId}>`
      : m.receiverRoleId
        ? `<@&${m.receiverRoleId}>`
        : '*ไม่ได้ระบุ*';

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_mission_edit:${m._id}`)
        .setLabel('✏️ แก้ไขรายละเอียด/โควต้า')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`staff_mission_set_recv_user:${m._id}`)
        .setLabel('👤 ตั้งสตาฟรับของ')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`staff_mission_set_recv_role:${m._id}`)
        .setLabel('👥 ตั้งยศรับของ')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`staff_mission_set_allow_role:${m._id}`)
        .setLabel('🔒 ตั้งยศที่รับได้')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`staff_mission_set_reward_role:${m._id}`)
        .setLabel('🏅 ตั้งยศรางวัล')
        .setStyle(ButtonStyle.Secondary)
    );

    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_mission_toggle:${m._id}`)
        .setLabel(m.enabled ? '🔴 ปิดภารกิจชั่วคราว' : '🟢 เปิดภารกิจ')
        .setStyle(m.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`staff_mission_delete:${m._id}`)
        .setLabel('🗑️ ลบภารกิจถาวร')
        .setStyle(ButtonStyle.Danger)
    );

    await interaction.update({
      content:
        `### 📜 จัดการภารกิจ: ${m.title}\n` +
        `• **สถานะ:** ${m.enabled ? '🟢 เปิดใช้งาน' : '🔴 ปิดใช้งาน'}\n` +
        `• **ต้องส่ง:** **${m.requiredItemName}** × \`${m.requiredQty}\`\n` +
        `• **เงินรางวัล:** ${currencyIcon} \`${m.rewardMoney.toLocaleString()}\` ${currencyName}\n` +
        `• **โควต้าคงเหลือ:** \`${m.stock === -1 ? 'ไม่จำกัด' : `${m.stock} รอบ`}\`\n` +
        `• **ผู้รับของ:** ${receiverText}\n` +
        `• **ยศที่รับได้:** ${m.allowedRoleId ? `<@&${m.allowedRoleId}>` : 'ทุกคน'}\n` +
        `• **ยศรางวัล:** ${m.rewardRoleId ? `<@&${m.rewardRoleId}>` : 'ไม่มี'}`,
      components: [row1, row2],
    });
    return true;
  }

  // --- UserSelectMenu ---
  if (interaction.isUserSelectMenu()) {
    if (customId.startsWith('staff_mission_recv_user_sel:')) {
      const missionId = customId.split(':')[1];
      const pickedUserId = interaction.values[0];
      const m = await Mission.findByIdAndUpdate(
        missionId,
        { $set: { receiverUserId: pickedUserId, receiverRoleId: null } },
        { new: true }
      );
      await interaction.update({
        content: `✅ ตั้งผู้รับของภารกิจ **${m?.title}** เป็น <@${pickedUserId}> เรียบร้อยแล้ว!`,
        components: [],
      });
      return true;
    }

    if (customId === 'staff_mission_reset_user_sel') {
      const pickedUserId = interaction.values[0];
      const member = await interaction.guild.members.fetch(pickedUserId).catch(() => null);
      const char = await getActiveCharacter(guildId, pickedUserId, member);
      if (!char) {
        await interaction.update({
          content: `❌ <@${pickedUserId}> ยังไม่มีตัวละครที่อนุมัติ`,
          components: [],
        });
        return true;
      }
      await MissionProgress.deleteMany({ guildId, characterId: char._id });
      await interaction.update({
        content: `✅ รีเซ็ตประวัติภารกิจทั้งหมดของ **${char.name}** (<@${pickedUserId}>) เรียบร้อยแล้ว!`,
        components: [],
      });
      return true;
    }
  }

  // --- RoleSelectMenu ---
  if (interaction.isRoleSelectMenu() && customId.startsWith('staff_mission_role_sel:')) {
    const [, field, missionId] = customId.split(':');
    const roleId = interaction.values[0];

    const update = {};
    let label = '';
    if (field === 'recv') {
      update.receiverRoleId = roleId;
      update.receiverUserId = null;
      label = 'ยศผู้รับของ';
    } else if (field === 'allow') {
      update.allowedRoleId = roleId;
      label = 'ยศที่รับภารกิจได้';
    } else if (field === 'reward') {
      update.rewardRoleId = roleId;
      label = 'ยศรางวัลเมื่อส่งสำเร็จ';
    }

    const m = await Mission.findByIdAndUpdate(missionId, { $set: update }, { new: true });
    await interaction.update({
      content: `✅ ตั้งค่า **${label}** ของภารกิจ **${m?.title}** เป็น <@&${roleId}> เรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  // --- Buttons ---
  if (interaction.isButton()) {
    if (customId === 'staff_mission_menu') {
      const missions = await Mission.find({ guildId }).sort({ createdAt: -1 });
      const preview = missions.length
        ? missions
            .slice(0, 15)
            .map((m, i) => {
              const status = m.enabled ? '🟢' : '🔴';
              const stockText = m.stock === -1 ? 'ไม่จำกัด' : `เหลือ ${m.stock}`;
              return `**${i + 1}.** ${status} **${m.title}** — ส่ง \`${m.requiredItemName}\` x${m.requiredQty} | รางวัล \`${m.rewardMoney}\` | โควต้า: \`${stockText}\``;
            })
            .join('\n')
        : '*ยังไม่มีภารกิจในระบบ กดปุ่ม **➕ สร้างภารกิจใหม่** เพื่อเริ่มต้น*';

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_mission_create')
          .setLabel('➕ สร้างภารกิจใหม่')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_mission_reset_menu')
          .setLabel('🔄 รีเซ็ตประวัติผู้เล่น')
          .setStyle(ButtonStyle.Secondary)
      );

      const components = [row];
      if (missions.length > 0) {
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId('staff_mission_pick_manage')
              .setPlaceholder('เลือกภารกิจที่ต้องการแก้ไข / ตั้งผู้รับของ / เปิด-ปิด / ลบ...')
              .addOptions(
                missions.slice(0, 25).map((m) => ({
                  label: `${m.enabled ? '🟢' : '🔴'} ${m.title}`.slice(0, 100),
                  description: `ส่ง ${m.requiredItemName} x${m.requiredQty} | รางวัล ${m.rewardMoney} ${currencyName}`.slice(0, 100),
                  value: m._id.toString(),
                }))
              )
          )
        );
      }

      await interaction.reply({
        content: `### 📜 จัดการระบบภารกิจ (ทั้งหมด ${missions.length} รายการ)\n${preview}`,
        components,
        flags: [MessageFlags.Ephemeral],
      });
      return true;
    }

    if (customId === 'staff_mission_create') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:mission:create')
        .setTitle('➕ สร้างภารกิจใหม่')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_title')
              .setLabel('ชื่อภารกิจ')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น หาสมุนไพรแผดตะวัน')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_item')
              .setLabel('ชื่อไอเท็มที่ต้องส่ง (ตรงกับในกระเป๋า)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น สมุนไพรแผดตะวัน')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_qty')
              .setLabel('จำนวนไอเท็มที่ต้องส่ง (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue('1')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_reward')
              .setLabel('เงินรางวัล (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue('100')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_stock')
              .setLabel('โควต้าทั้งเซิร์ฟ (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setValue('-1')
              .setRequired(true)
          )
        );
      await interaction.showModal(modal);
      return true;
    }

    if (customId.startsWith('staff_mission_edit:')) {
      const missionId = customId.split(':')[1];
      const m = await Mission.findById(missionId);
      if (!m) {
        await interaction.reply({ content: '❌ ไม่พบภารกิจนี้แล้ว', flags: [MessageFlags.Ephemeral] });
        return true;
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:mission:edit:${m._id}`)
        .setTitle(`✏️ แก้ไข: ${m.title}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_title')
              .setLabel('ชื่อภารกิจ')
              .setStyle(TextInputStyle.Short)
              .setValue(m.title)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_item')
              .setLabel('ชื่อไอเท็มที่ต้องส่ง')
              .setStyle(TextInputStyle.Short)
              .setValue(m.requiredItemName)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_qty')
              .setLabel('จำนวนไอเท็มที่ต้องส่ง')
              .setStyle(TextInputStyle.Short)
              .setValue(String(m.requiredQty))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_reward')
              .setLabel('เงินรางวัล')
              .setStyle(TextInputStyle.Short)
              .setValue(String(m.rewardMoney))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('m_stock')
              .setLabel('โควต้า (-1 = ไม่จำกัด, 0 = ปิดรับ)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(m.stock))
              .setRequired(true)
          )
        );
      await interaction.showModal(modal);
      return true;
    }

    if (customId.startsWith('staff_mission_set_recv_user:')) {
      const missionId = customId.split(':')[1];
      await interaction.update({
        content: '👤 **เลือกสตาฟ/ผู้เล่นที่จะได้รับของภารกิจเข้ากระเป๋า:**',
        components: [
          new ActionRowBuilder().addComponents(
            new UserSelectMenuBuilder()
              .setCustomId(`staff_mission_recv_user_sel:${missionId}`)
              .setPlaceholder('เลือกผู้รับของภารกิจ...')
              .setMinValues(1)
              .setMaxValues(1)
          ),
        ],
      });
      return true;
    }

    if (
      customId.startsWith('staff_mission_set_recv_role:') ||
      customId.startsWith('staff_mission_set_allow_role:') ||
      customId.startsWith('staff_mission_set_reward_role:')
    ) {
      const [prefix, missionId] = customId.split(':');
      const field = prefix.includes('recv') ? 'recv' : prefix.includes('allow') ? 'allow' : 'reward';
      const titleMap = {
        recv: '👥 **เลือกยศที่จะได้รับของภารกิจเข้ากระเป๋า:**',
        allow: '🔒 **เลือกยศที่สามารถมองเห็นและรับภารกิจนี้ได้:**',
        reward: '🏅 **เลือกยศรางวัลที่จะมอบให้ผู้เล่นเมื่อส่งสำเร็จ:**',
      };
      await interaction.update({
        content: titleMap[field],
        components: [
          new ActionRowBuilder().addComponents(
            new RoleSelectMenuBuilder()
              .setCustomId(`staff_mission_role_sel:${field}:${missionId}`)
              .setPlaceholder('เลือกยศ...')
              .setMinValues(1)
              .setMaxValues(1)
          ),
        ],
      });
      return true;
    }

    if (customId.startsWith('staff_mission_toggle:')) {
      const missionId = customId.split(':')[1];
      const m = await Mission.findById(missionId);
      if (!m) {
        await interaction.update({ content: '❌ ไม่พบภารกิจนี้แล้ว', components: [] });
        return true;
      }
      m.enabled = !m.enabled;
      await m.save();
      await interaction.update({
        content: `${m.enabled ? '🟢 เปิดใช้งาน' : '🔴 ปิดใช้งาน'} ภารกิจ **${m.title}** เรียบร้อยแล้ว!`,
        components: [],
      });
      return true;
    }

    if (customId.startsWith('staff_mission_delete:')) {
      const missionId = customId.split(':')[1];
      const m = await Mission.findByIdAndDelete(missionId);
      if (m) await MissionProgress.deleteMany({ guildId, missionId: m._id });
      await interaction.update({
        content: m ? `🗑️ ลบภารกิจ **${m.title}** ออกจากระบบเรียบร้อยแล้ว!` : '❌ ไม่พบภารกิจนี้แล้ว',
        components: [],
      });
      return true;
    }

    if (customId === 'staff_mission_reset_menu') {
      await interaction.update({
        content: '🔄 **เลือกผู้เล่นที่ต้องการรีเซ็ตประวัติภารกิจทั้งหมดของตัวละครหลัก:**',
        components: [
          new ActionRowBuilder().addComponents(
            new UserSelectMenuBuilder()
              .setCustomId('staff_mission_reset_user_sel')
              .setPlaceholder('เลือกผู้เล่น...')
              .setMinValues(1)
              .setMaxValues(1)
          ),
        ],
      });
      return true;
    }
  }

  // --- Modal Submit ---
  if (isMissionModal) {
    const [, , mode, param1] = customId.split(':');
    const title = interaction.fields.getTextInputValue('m_title').trim();
    const requiredItemName = interaction.fields.getTextInputValue('m_item').trim();
    const requiredQty = Math.max(1, parseInt(interaction.fields.getTextInputValue('m_qty'), 10) || 1);
    const rewardMoney = Math.max(0, parseInt(interaction.fields.getTextInputValue('m_reward'), 10) || 0);
    const rawStock = parseInt(interaction.fields.getTextInputValue('m_stock'), 10);
    const stock = isNaN(rawStock) || rawStock < -1 ? -1 : rawStock;

    if (mode === 'create') {
      await Mission.create({
        guildId,
        title,
        requiredItemName,
        requiredQty,
        rewardMoney,
        stock,
        enabled: true,
      });
      await interaction.reply({
        content:
          `✅ สร้างภารกิจ **${title}** เรียบร้อยแล้ว!\n` +
          `• ต้องส่ง: **${requiredItemName}** × \`${requiredQty}\`\n` +
          `• เงินรางวัล: ${currencyIcon} \`${rewardMoney.toLocaleString()}\` ${currencyName}\n` +
          `• โควต้า: \`${stock === -1 ? 'ไม่จำกัด' : `${stock} รอบ`}\`\n` +
          `*(กดปุ่ม **📜 ระบบภารกิจ** อีกครั้งแล้วเลือกภารกิจนี้เพื่อตั้ง **สตาฟผู้รับของ / ยศที่รับได้ / ยศรางวัล**)*`,
        flags: [MessageFlags.Ephemeral],
      });
      return true;
    }

    if (mode === 'edit') {
      const m = await Mission.findByIdAndUpdate(
        param1,
        { $set: { title, requiredItemName, requiredQty, rewardMoney, stock } },
        { new: true }
      );
      await interaction.reply({
        content: m
          ? `✅ อัปเดตภารกิจ **${m.title}** เรียบร้อยแล้ว! (ส่ง \`${m.requiredItemName}\` x${m.requiredQty} | รางวัล \`${m.rewardMoney}\` | โควต้า \`${m.stock === -1 ? 'ไม่จำกัด' : m.stock}\`)`
          : '❌ ไม่พบภารกิจนี้แล้ว',
        flags: [MessageFlags.Ephemeral],
      });
      return true;
    }
  }

  return false;
}

// เก็บข้อมูลชั่วคราวตอนสร้างสถานที่ใหม่ (ก่อนขั้นตอนเลือกยศ)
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
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const locations = await TravelLocation.find({ guildId }).sort({ group: 1, name: 1 });
  const settings = await TravelSettings.findOne({ guildId });
  const logText = settings?.logChannelId ? `<#${settings.logChannelId}>` : '*ยังไม่ได้กำหนด*';

  const lines = locations.length
    ? locations
        .map((l, i) => {
          const st = l.isOpen ? '🟢 เปิด' : '🔴 ปิด';
          const costStr = l.cost > 0 ? `${currencyIcon}\`${l.cost}\`` : 'ฟรี';
          return `**${i + 1}.** ${l.icon} **${l.name}** [${l.group}] (${st}) — ยศ: <@&${l.roleId}> | ราคา: ${costStr} | CD: \`${l.cooldownSec}s\``;
        })
        .join('\n')
    : '*ยังไม่มีสถานที่เดินทางในระบบ กดปุ่ม **➕ เพิ่มสถานที่ใหม่** เพื่อเริ่มต้น*';

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('staff_travel_add')
      .setLabel('➕ เพิ่มสถานที่ใหม่')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('staff_travel_set_log')
      .setLabel('📢 เลือกห้อง Log เดินทาง')
      .setStyle(ButtonStyle.Secondary)
  );

  const components = [row1];

  if (locations.length > 0) {
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('staff_travel_manage_select')
          .setPlaceholder('เลือกสถานที่เพื่อ แก้ไข / เปิด-ปิด / เปลี่ยนยศ / ลบ...')
          .addOptions(
            locations.slice(0, 25).map((l) => ({
              label: `${l.icon} ${l.name} (${l.group})`.slice(0, 100),
              description: `${l.isOpen ? 'เปิดอยู่' : 'ปิดอยู่'} | ค่าเดินทาง ${l.cost} | CD ${l.cooldownSec}s`.slice(0, 100),
              value: l._id.toString(),
            }))
          )
      )
    );
  }

  const payload = {
    content:
      `### 🧭 จัดการระบบเดินทาง (เปลี่ยนยศอัตโนมัติ)\n` +
      `• **ห้องแจ้งเตือนการเดินทาง:** ${logText}\n` +
      `• *สถานที่ที่มีชื่อ **กลุ่มพื้นที่** เดียวกัน จะถอดยศเก่าออกและแทนที่ด้วยยศใหม่ให้ลูกโรลอัตโนมัติ*\n\n` +
      `${lines}`,
    components,
    flags: mode === 'reply' ? [MessageFlags.Ephemeral] : undefined,
  };

  if (mode === 'update') return interaction.update(payload);
  return interaction.reply(payload);
}

export async function handleStaffTravelInteraction(interaction) {
  const id = interaction.customId;
  if (!id || !id.startsWith('staff_travel_')) return false;

  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  // เปิดหน้าหลักจัดการระบบเดินทาง
  if (interaction.isButton() && id === 'staff_travel_menu') {
    await renderTravelAdminReply(guildId, 'reply', interaction);
    return true;
  }

  // เปิด Modal เพิ่มสถานที่ใหม่
  if (interaction.isButton() && id === 'staff_travel_add') {
    const modal = new ModalBuilder()
      .setCustomId('staff_travel_modal_add')
      .setTitle('➕ เพิ่มสถานที่เดินทางใหม่')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('name')
            .setLabel('ชื่อสถานที่ (เช่น ทวีปตะวันออก)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('group')
            .setLabel('กลุ่มพื้นที่ (เช่น ทวีป หรือ เมือง)')
            .setStyle(TextInputStyle.Short)
            .setValue('ทวีป')
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('desc')
            .setLabel('คำอธิบายสถานที่สั้นๆ')
            .setStyle(TextInputStyle.Short)
            .setValue('เดินทางไปยังพื้นที่นี้')
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('cost')
            .setLabel('ค่าเดินทาง (ใส่ 0 ถ้าฟรี)')
            .setStyle(TextInputStyle.Short)
            .setValue('0')
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('cooldown')
            .setLabel('คูลดาวน์ก่อนเดินทางครั้งต่อไป (วินาที, 0=ไม่มี)')
            .setStyle(TextInputStyle.Short)
            .setValue('0')
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return true;
  }

  // รับค่า Modal สร้างสถานที่ → ให้เลือกยศ Discord
  if (interaction.isModalSubmit() && id === 'staff_travel_modal_add') {
    const name = interaction.fields.getTextInputValue('name').trim();
    const group = interaction.fields.getTextInputValue('group').trim() || 'ทวีป';
    const description = interaction.fields.getTextInputValue('desc').trim() || 'พื้นที่เดินทาง';
    const cost = Math.max(0, parseInt(interaction.fields.getTextInputValue('cost'), 10) || 0);
    const cooldownSec = Math.max(0, parseInt(interaction.fields.getTextInputValue('cooldown'), 10) || 0);

    travelPendingCreate.set(userId, { name, group, description, cost, cooldownSec });

    const roleRow = new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId('staff_travel_pick_role_new')
        .setPlaceholder('เลือกยศ Discord ที่ผูกกับสถานที่นี้...')
        .setMinValues(1)
        .setMaxValues(1)
    );

    await interaction.reply({
      content: `🏷️ ขั้นตอนสุดท้าย: เลือก **ยศ Discord** สำหรับสถานที่ **${name}** *(กลุ่ม: ${group})*`,
      components: [roleRow],
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // บันทึกสถานที่ใหม่หลังเลือกยศ
  if (interaction.isRoleSelectMenu() && id === 'staff_travel_pick_role_new') {
    const data = travelPendingCreate.get(userId);
    if (!data) {
      await interaction.update({
        content: '⚠️ ข้อมูลการสร้างหมดอายุ กรุณากดเพิ่มสถานที่ใหม่อีกครั้ง',
        components: [],
      });
      return true;
    }

    const roleId = interaction.values[0];
    await TravelLocation.create({
      guildId,
      name: data.name,
      group: data.group,
      description: data.description,
      cost: data.cost,
      cooldownSec: data.cooldownSec,
      roleId,
      isOpen: true,
    });
    travelPendingCreate.delete(userId);

    await interaction.update({
      content: `✅ สร้างสถานที่ **${data.name}** *(กลุ่ม: ${data.group})* ผูกกับยศ <@&${roleId}> เรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  // เลือกสถานที่เพื่อจัดการต่อ
  if (interaction.isStringSelectMenu() && id === 'staff_travel_manage_select') {
    const locId = interaction.values[0];
    const loc = await TravelLocation.findOne({ _id: locId, guildId });
    if (!loc) {
      await interaction.update({ content: '⚠️ ไม่พบสถานที่นี้', components: [] });
      return true;
    }

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_travel_edit:${loc._id}`)
        .setLabel('✏️ แก้ไขข้อมูล')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`staff_travel_change_role:${loc._id}`)
        .setLabel('🏷️ เปลี่ยนยศที่ผูก')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`staff_travel_toggle:${loc._id}`)
        .setLabel(loc.isOpen ? '🔴 ปิดเดินทาง' : '🟢 เปิดเดินทาง')
        .setStyle(loc.isOpen ? ButtonStyle.Danger : ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`staff_travel_delete:${loc._id}`)
        .setLabel('🗑️ ลบสถานที่')
        .setStyle(ButtonStyle.Danger)
    );

    await interaction.reply({
      content:
        `⚙️ **จัดการสถานที่:** ${loc.icon} **${loc.name}** [${loc.group}]\n` +
        `• ยศที่ผูก: <@&${loc.roleId}> | ค่าเดินทาง: \`${loc.cost}\` | คูลดาวน์: \`${loc.cooldownSec}s\` | สถานะ: ${loc.isOpen ? '🟢 เปิด' : '🔴 ปิด'}`,
      components: [row],
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เปิด Modal แก้ไขข้อมูลสถานที่
  if (interaction.isButton() && id.startsWith('staff_travel_edit:')) {
    const locId = id.split(':')[1];
    const loc = await TravelLocation.findOne({ _id: locId, guildId });
    if (!loc) {
      await interaction.reply({ content: '⚠️ ไม่พบสถานที่นี้', flags: [MessageFlags.Ephemeral] });
      return true;
    }

    const modal = new ModalBuilder()
      .setCustomId(`staff_travel_modal_edit:${loc._id}`)
      .setTitle(`✏️ แก้ไข: ${loc.name}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('name')
            .setLabel('ชื่อสถานที่')
            .setStyle(TextInputStyle.Short)
            .setValue(loc.name)
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('group')
            .setLabel('กลุ่มพื้นที่')
            .setStyle(TextInputStyle.Short)
            .setValue(loc.group)
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('desc')
            .setLabel('คำอธิบายสถานที่')
            .setStyle(TextInputStyle.Short)
            .setValue(loc.description)
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('cost')
            .setLabel('ค่าเดินทาง (0 = ฟรี)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(loc.cost))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('cooldown')
            .setLabel('คูลดาวน์ (วินาที)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(loc.cooldownSec))
            .setRequired(true)
        )
      );
    await interaction.showModal(modal);
    return true;
  }

  // รับค่า Modal แก้ไขสถานที่
  if (interaction.isModalSubmit() && id.startsWith('staff_travel_modal_edit:')) {
    const locId = id.split(':')[1];
    const name = interaction.fields.getTextInputValue('name').trim();
    const group = interaction.fields.getTextInputValue('group').trim() || 'ทวีป';
    const description = interaction.fields.getTextInputValue('desc').trim() || 'พื้นที่เดินทาง';
    const cost = Math.max(0, parseInt(interaction.fields.getTextInputValue('cost'), 10) || 0);
    const cooldownSec = Math.max(0, parseInt(interaction.fields.getTextInputValue('cooldown'), 10) || 0);

    await TravelLocation.findOneAndUpdate(
      { _id: locId, guildId },
      { $set: { name, group, description, cost, cooldownSec } }
    );

    await interaction.reply({
      content: `✅ อัปเดตสถานที่ **${name}** เรียบร้อยแล้ว!`,
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เปลี่ยนยศที่ผูกกับสถานที่
  if (interaction.isButton() && id.startsWith('staff_travel_change_role:')) {
    const locId = id.split(':')[1];
    const roleRow = new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId(`staff_travel_pick_role_edit:${locId}`)
        .setPlaceholder('เลือกยศ Discord ใหม่สำหรับสถานที่นี้...')
        .setMinValues(1)
        .setMaxValues(1)
    );
    await interaction.update({
      content: '🏷️ เลือกยศ Discord ใหม่ที่ต้องการผูกกับสถานที่นี้:',
      components: [roleRow],
    });
    return true;
  }

  if (interaction.isRoleSelectMenu() && id.startsWith('staff_travel_pick_role_edit:')) {
    const locId = id.split(':')[1];
    const roleId = interaction.values[0];
    const loc = await TravelLocation.findOneAndUpdate(
      { _id: locId, guildId },
      { $set: { roleId } },
      { new: true }
    );
    await interaction.update({
      content: `✅ เปลี่ยนยศของ **${loc?.name || 'สถานที่'}** เป็น <@&${roleId}> เรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  // เปิด/ปิดสถานที่
  if (interaction.isButton() && id.startsWith('staff_travel_toggle:')) {
    const locId = id.split(':')[1];
    const loc = await TravelLocation.findOne({ _id: locId, guildId });
    if (!loc) return true;
    loc.isOpen = !loc.isOpen;
    await loc.save();
    await interaction.update({
      content: `✅ สถานที่ **${loc.name}** ถูกเปลี่ยนสถานะเป็น **${loc.isOpen ? '🟢 เปิดให้เดินทาง' : '🔴 ปิดให้เดินทาง'}** เรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  // ลบสถานที่
  if (interaction.isButton() && id.startsWith('staff_travel_delete:')) {
    const locId = id.split(':')[1];
    const loc = await TravelLocation.findOneAndDelete({ _id: locId, guildId });
    await interaction.update({
      content: `🗑️ ลบสถานที่ **${loc?.name || ''}** ออกจากระบบเรียบร้อยแล้ว!`,
      components: [],
    });
    return true;
  }

  // ตั้งค่าห้อง Log การเดินทาง
  if (interaction.isButton() && id === 'staff_travel_set_log') {
    const chRow = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('staff_travel_pick_log_channel')
        .setPlaceholder('เลือกห้องแชทสำหรับแจ้งเตือนการเดินทาง...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1)
    );
    await interaction.reply({
      content: '📢 เลือกห้องสำหรับส่งแจ้งเตือนเมื่อมีลูกโรลเดินทาง:',
      components: [chRow],
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  if (interaction.isChannelSelectMenu() && id === 'staff_travel_pick_log_channel') {
    const logChannelId = interaction.values[0];
    await TravelSettings.findOneAndUpdate(
      { guildId },
      { $set: { logChannelId } },
      { upsert: true }
    );
    await interaction.update({
      content: `✅ ตั้งค่าห้อง Log การเดินทางเป็น <#${logChannelId}> เรียบร้อยแล้ว!`,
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

// ============================================================================
// ตัวสร้างหน้าต่าง "ดูเงินทุกคน", "ดูตัวละครทุกคน" และ "ดูกระเป๋าทุกคน"
// ============================================================================
async function buildAllViewPanel(guildId, mode, page = 0, filterUserId = null, config = null) {
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  if (mode === 'money') {
    const query = { guildId };
    if (filterUserId) query.userId = filterUserId;

    const allWallets = await CharacterWallet.find(query)
      .populate('characterId')
      .sort({ balance: -1 });
    const valid = allWallets.filter((w) => w.characterId);

    const totalPages = Math.max(1, Math.ceil(valid.length / VIEW_PER_PAGE));
    const safePage = Math.min(Math.max(0, page), totalPages - 1);
    const startIdx = safePage * VIEW_PER_PAGE;
    const pageItems = valid.slice(startIdx, startIdx + VIEW_PER_PAGE);

    const totalBalance = valid.reduce((sum, w) => sum + (w.balance || 0), 0);
    const headerTitle = filterUserId
      ? `### 📜 บัญชีการเงินของ <@${filterUserId}> (มีทั้งหมด ${valid.length} ตัวละคร)`
      : `### 📜 บัญชีรายชื่อการเงินทุกตัวละคร (ทั้งหมด ${valid.length} ตัว)`;

    const summaryLine = filterUserId
      ? `💰 **ยอดเงินรวมทุกตัวละครของคนนี้:** ${currencyIcon} **\`${totalBalance.toLocaleString()}\`** ${currencyName}\n\n`
      : `💰 **ยอดเงินหมุนเวียนรวมทั้งเซิร์ฟเวอร์:** ${currencyIcon} **\`${totalBalance.toLocaleString()}\`** ${currencyName}\n\n`;

    const listText = pageItems.length
      ? pageItems
          .map((w, idx) => {
            const activeBadge = w.characterId.isActive ? '🟢' : '⚪';
            return `**${startIdx + idx + 1}.** ${activeBadge} **${w.characterId.name}** (<@${w.userId}>) — ${currencyIcon} \`${w.balance.toLocaleString()}\` ${currencyName}`;
          })
          .join('\n')
      : filterUserId
        ? `*ไม่พบข้อมูลกระเป๋าเงินหรือตัวละครของ <@${filterUserId}>*`
        : '*ยังไม่มีข้อมูลกระเป๋าเงินในเซิร์ฟเวอร์นี้*';

    const container = new ContainerBuilder()
      .setAccentColor(0x10b981)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `${headerTitle}\n` +
            `📄 หน้า **${safePage + 1}/${totalPages}**\n` +
            `${summaryLine}` +
            `${listText}`
        )
      )
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      );

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`staff_view_filter_user:money`)
          .setPlaceholder('🔍 เลือกผู้เล่นเพื่อดูว่ามีกี่ตัวละครและยอดเงินแต่ละตัว...')
          .setMinValues(1)
          .setMaxValues(1)
      )
    );

    const navButtons = [
      new ButtonBuilder()
        .setCustomId(`staff_view_page:money:${safePage - 1}:${filterUserId || 'all'}`)
        .setLabel('◀️ ก่อนหน้า')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePage <= 0),
      new ButtonBuilder()
        .setCustomId(`staff_view_page:money:${safePage + 1}:${filterUserId || 'all'}`)
        .setLabel('ถัดไป ▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePage >= totalPages - 1),
    ];

    if (filterUserId) {
      navButtons.push(
        new ButtonBuilder()
          .setCustomId('staff_view_page:money:0:all')
          .setLabel('🔄 ดูทุกคนทั้งหมด')
          .setStyle(ButtonStyle.Primary)
      );
    }

    container.addActionRowComponents(new ActionRowBuilder().addComponents(navButtons));
    return container;
  }

  if (mode === 'inv') {
    const query = { guildId };
    if (filterUserId) query.userId = filterUserId;

    const allInvs = await PlayerInventory.find(query)
      .populate('characterId')
      .populate('items.itemId');

    const valid = allInvs
      .filter((inv) => inv.characterId)
      .sort((a, b) => {
        if (a.userId !== b.userId) return a.userId.localeCompare(b.userId);
        return (b.characterId.isActive ? 1 : 0) - (a.characterId.isActive ? 1 : 0);
      });

    const totalPages = Math.max(1, Math.ceil(valid.length / VIEW_PER_PAGE));
    const safePage = Math.min(Math.max(0, page), totalPages - 1);
    const startIdx = safePage * VIEW_PER_PAGE;
    const pageItems = valid.slice(startIdx, startIdx + VIEW_PER_PAGE);

    const headerTitle = filterUserId
      ? `### 🎒 กระเป๋าไอเท็มของ <@${filterUserId}> (มีทั้งหมด ${valid.length} ตัวละคร)`
      : `### 🎒 กระเป๋าไอเท็มทุกตัวละครในเซิร์ฟเวอร์ (ทั้งหมด ${valid.length} ตัว)`;

    const listText = pageItems.length
      ? pageItems
          .map((inv, idx) => {
            const activeBadge = inv.characterId.isActive ? '🟢' : '⚪';
            const ownedItems = (inv.items || []).filter((e) => e.itemId && e.quantity > 0);
            const itemsSummary = ownedItems.length
              ? ownedItems
                  .map((e) => `${e.itemId.icon || '📦'} ${e.itemId.name} \`x${e.quantity}\``)
                  .join(', ')
              : '*กระเป๋าว่างเปล่า*';
            return `**${startIdx + idx + 1}.** ${activeBadge} **${inv.characterId.name}** (<@${inv.userId}>)\n> ${itemsSummary}`;
          })
          .join('\n')
      : filterUserId
        ? `*ไม่พบข้อมูลกระเป๋าไอเท็มของ <@${filterUserId}>*`
        : '*ยังไม่มีข้อมูลกระเป๋าไอเท็มในเซิร์ฟเวอร์นี้*';

    const container = new ContainerBuilder()
      .setAccentColor(0x0ea5e9)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `${headerTitle}\n` +
            `📄 หน้า **${safePage + 1}/${totalPages}**\n\n` +
            `${listText}`
        )
      )
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      );

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`staff_view_filter_user:inv`)
          .setPlaceholder('🔍 เลือกผู้เล่นเพื่อดูไอเท็มในกระเป๋าทุกตัวละครของคนนั้น...')
          .setMinValues(1)
          .setMaxValues(1)
      )
    );

    const navButtons = [
      new ButtonBuilder()
        .setCustomId(`staff_view_page:inv:${safePage - 1}:${filterUserId || 'all'}`)
        .setLabel('◀️ ก่อนหน้า')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePage <= 0),
      new ButtonBuilder()
        .setCustomId(`staff_view_page:inv:${safePage + 1}:${filterUserId || 'all'}`)
        .setLabel('ถัดไป ▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(safePage >= totalPages - 1),
    ];

    if (filterUserId) {
      navButtons.push(
        new ButtonBuilder()
          .setCustomId('staff_view_page:inv:0:all')
          .setLabel('🔄 ดูทุกคนทั้งหมด')
          .setStyle(ButtonStyle.Primary)
      );
    }

    container.addActionRowComponents(new ActionRowBuilder().addComponents(navButtons));
    return container;
  }

  // mode === 'char'
  const query = { guildId, status: 'approved' };
  if (filterUserId) query.userId = filterUserId;

  const allChars = await Character.find(query).sort({ userId: 1, isActive: -1, createdAt: 1 });
  const totalPages = Math.max(1, Math.ceil(allChars.length / VIEW_PER_PAGE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const startIdx = safePage * VIEW_PER_PAGE;
  const pageItems = allChars.slice(startIdx, startIdx + VIEW_PER_PAGE);

  const uniqueOwners = new Set(allChars.map((c) => c.userId)).size;

  const headerTitle = filterUserId
    ? `### 🎭 ตัวละครของ <@${filterUserId}> (มีทั้งหมด ${allChars.length} ตัวละคร)`
    : `### 🎭 รายชื่อตัวละครที่อนุมัติแล้วทั้งหมด (${allChars.length} ตัว | ผู้เล่น ${uniqueOwners} คน)`;

  const listText = pageItems.length
    ? pageItems
        .map((c, idx) => {
          const activeTag = c.isActive ? '🟢 [ตัวหลัก]' : '⚪ [ตัวรอง]';
          return `**${startIdx + idx + 1}.** ${activeTag} **${c.name}** (${c.race || '-'} | ${c.job || '-'} | ${c.faction || '-'}) — <@${c.userId}>`;
        })
        .join('\n')
    : filterUserId
      ? `*<@${filterUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติในเซิร์ฟเวอร์นี้*`
      : '*ยังไม่มีตัวละครที่อนุมัติในเซิร์ฟเวอร์นี้*';

  const container = new ContainerBuilder()
    .setAccentColor(0x6366f1)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${headerTitle}\n` +
          `📄 หน้า **${safePage + 1}/${totalPages}**\n\n` +
          `${listText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`staff_view_filter_user:char`)
        .setPlaceholder('🔍 เลือกผู้เล่นเพื่อเช็กว่ามีกี่ตัวละครและรายละเอียด...')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  const navButtons = [
    new ButtonBuilder()
      .setCustomId(`staff_view_page:char:${safePage - 1}:${filterUserId || 'all'}`)
      .setLabel('◀️ ก่อนหน้า')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePage <= 0),
    new ButtonBuilder()
      .setCustomId(`staff_view_page:char:${safePage + 1}:${filterUserId || 'all'}`)
      .setLabel('ถัดไป ▶️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(safePage >= totalPages - 1),
  ];

  if (filterUserId) {
    navButtons.push(
      new ButtonBuilder()
        .setCustomId('staff_view_page:char:0:all')
        .setLabel('🔄 ดูทุกคนทั้งหมด')
        .setStyle(ButtonStyle.Primary)
    );
  }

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
    ? pageItems
      .map((it, i) => {
        const stockLabel = it.stock === -1 ? 'ไม่จำกัด' : `${it.stock} ชิ้น`;
        const status = it.inShop ? `🟢 ขาย (${stockLabel})` : '🔴 ปิด/หมด';
        const statTag = (it.hpBonus || it.mpBonus) ? ` [HP:${it.hpBonus || 0} MP:${it.mpBonus || 0}]` : '';
        const luxTag = it.isLuxury ? ' 💎[ฟุ่มเฟือย]' : '';
        return `**${startIdx + i + 1}.** ${it.icon} **${it.name}** [${status}] — ซื้อ: \`${it.buyPrice.toLocaleString()}\` | ขาย: \`${it.sellPrice.toLocaleString()}\`${statTag}${luxTag}`;
      })
      .join('\n')
    : '*ยังไม่มีไอเท็มในระบบ กดปุ่ม **🆕 สร้างไอเท็มใหม่** เพื่อเริ่มต้น*';

  const selectedItem = items.find((it) => it._id.toString() === state.selectedItemId);
  let detailText = '';
  if (selectedItem) {
    const stockDetail = selectedItem.stock === -1 ? 'ไม่จำกัดจำนวน' : `${selectedItem.stock} ชิ้น`;
    detailText =
      `\n\n📌 **ไอเท็มที่เลือก:** ${selectedItem.icon} **${selectedItem.name}** (${selectedItem.inShop ? `🟢 วางขายหน้าร้าน: ${stockDetail}` : '🔴 ซ่อนจากหน้าร้าน'})\n` +
      `> ${selectedItem.description}\n` +
      `> ราคาซื้อ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${selectedItem.sellPrice.toLocaleString()}\` ${currencyName} | โบนัสใช้แล้ว: HP \`${selectedItem.hpBonus || 0}\`, MP \`${selectedItem.mpBonus || 0}\` | สินค้าฟุ่มเฟือย: **${selectedItem.isLuxury ? 'ใช่ 💎' : 'ไม่'}**`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🛠️ แผงควบคุมสตาฟ (รวมทุกคำสั่ง)\n` +
        `${clockText}\n\n` +
        `📦 รายการไอเท็มทั้งหมด (หน้า ${state.page + 1}/${totalPages} | ทั้งหมด ${items.length} ชิ้น)\n` +
        `${itemListText}${detailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  // 1. เลือกผู้เล่นเป้าหมาย
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId('staff_select_target')
        .setPlaceholder('1️⃣ เลือกผู้เล่นเป้าหมาย (โปรไฟล์, เงินเดือน, เงิน, เสกของ, แต้มเด็กดี, ลบตัวละคร)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 2. เลือกไอเท็มเป้าหมาย
  if (pageItems.length > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('staff_select_item')
          .setPlaceholder('2️⃣ เลือกไอเท็มในหน้านี้ (แก้ราคา / ตั้งเพิ่ม HP-MP / ตั้งฟุ่มเฟือย / เปิดขาย)')
          .addOptions(
            pageItems.map((it) => ({
              label: `${it.icon || '📦'} ${it.name} (ซื้อ: ${it.buyPrice} | ขาย: ${it.sellPrice})`.slice(0, 100),
              description: (it.description || 'ไม่มีคำอธิบาย').slice(0, 100),
              value: it._id.toString(),
              default: it._id.toString() === state.selectedItemId,
            }))
          )
      )
    );
  }

  // แถวปุ่มที่ 1: เปลี่ยนหน้า / รีเฟรช / ดูข้อมูลทั้งหมด / นาฬิกา
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_page_prev')
        .setLabel('◀️ ก่อนหน้า')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page <= 0),
      new ButtonBuilder()
        .setCustomId('staff_page_next')
        .setLabel('ถัดไป ▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page >= totalPages - 1),
      new ButtonBuilder()
        .setCustomId('staff_btn_refresh')
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('staff_view_all_hub')
        .setLabel('🔍 ดูข้อมูลทั้งหมด')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_clock_set')
        .setLabel('⏰ ตั้งนาฬิกาโรล')
        .setStyle(ButtonStyle.Primary)
    )
  );

  // แถวปุ่มที่ 2: จัดการผู้เล่นเป้าหมาย
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_prof_hub')
        .setLabel('🪪 แก้โปรไฟล์/สเตตัส/หมายเหตุ')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_money_hub')
        .setLabel('💰 เพิ่ม/ลบเงินผู้เล่น')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_payroll_char_menu')
        .setLabel('💼 เงินเดือน/ธุรกิจ')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_delete_hub')
        .setLabel('🗑️ ลบตัวละคร/สัตว์เลี้ยง')
        .setStyle(ButtonStyle.Danger)
    )
  );

  // แถวปุ่มที่ 3: จัดการไอเท็มในร้านและกระเป๋า
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_item_create')
        .setLabel('🆕 สร้างไอเท็มใหม่')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_item_hub')
        .setLabel('⚙️ แก้ไข/ตั้งค่าไอเท็ม')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_inv_give')
        .setLabel('🎁 เสกไอเท็ม')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_item_delete')
        .setLabel('🗑️ ลบไอเท็มถาวร')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedItem)
    )
  );

  // แถวปุ่มที่ 4: ระบบต่างๆ
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_tax_menu')
        .setLabel('🏛️ ระบบภาษี & เงินเดือน')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId('staff_gamble_menu')
        .setLabel('🎲 เกมพนัน')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('staff_lottery_menu')
        .setLabel('🎟️ ระบบหวย')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_pet_menu')
        .setLabel('🐾 สัตว์เลี้ยง & ข้อความ')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_daily_menu')
        .setLabel('📅 ภารกิจ & แต้มเด็กดี')
        .setStyle(ButtonStyle.Success)
    )
  );

  // แถวปุ่มที่ 5: ระบบภารกิจ (กระดานเควส)
  container.addActionRowComponents(buildStaffMissionButtonRow());
  // แถวปุ่มที่ 6: ระบบเดินทาง (เปลี่ยนยศอัตโนมัติ)
  container.addActionRowComponents(buildStaffTravelButtonRow());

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

  // จัดการปุ่ม/เมนู/Modal ของระบบภารกิจ (กระดานเควส)
  if (await handleStaffMissionInteraction(interaction)) return;

  // จัดการปุ่ม/เมนู/Modal ของระบบเดินทาง (เปลี่ยนยศอัตโนมัติ)
  if (await handleStaffTravelInteraction(interaction)) return;

  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  if (interaction.isUserSelectMenu() && interaction.customId === 'staff_select_target') {
    state.targetUserId = interaction.values[0];
    return interaction.deferUpdate();
  }

  if (interaction.isUserSelectMenu() && interaction.customId.startsWith('staff_view_filter_user:')) {
    const mode = interaction.customId.split(':')[1];
    const pickedUserId = interaction.values[0];
    const container = await buildAllViewPanel(guildId, mode, 0, pickedUserId, config);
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
      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { 'dailyQuestSettings.questions': questions } }
      );
      return interaction.update({
        content: `🗑️ ลบคำถาม: *"${removed.question}"* เรียบร้อยแล้ว!`,
        components: [],
      });
    }
    return interaction.update({ content: '⚠️ ไม่พบคำถามที่เลือก', components: [] });
  }

  // เลือกยศเพื่อเพิ่ม/หักเงินให้ทุกคนในยศนั้น
  if (interaction.isRoleSelectMenu() && interaction.customId.startsWith('staff_money_role_select:')) {
    const mode = interaction.customId.split(':')[1];
    const roleId = interaction.values[0];
    const modal = new ModalBuilder()
      .setCustomId(`staff_modal:money_role:${mode}:${roleId}`)
      .setTitle(mode === 'add' ? '👥 เพิ่มเงินตามยศ' : '👥 หักเงินตามยศ')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('amount_input')
            .setLabel('ระบุจำนวนเงินต่อคน (ตัวเลขเท่านั้น)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('เช่น 500')
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  if (interaction.isRoleSelectMenu() && interaction.customId === 'staff_tax_collector_role_select') {
    const roleId = interaction.values[0];
    await GuildConfig.findOneAndUpdate(
      { guildId },
      { $set: { 'taxAndPayrollSettings.taxCollectorRoleId': roleId } }
    );
    return interaction.update({
      content: `✅ ตั้งค่า **ยศรับเงินภาษี** เป็น <@&${roleId}> เรียบร้อยแล้ว! *(เงินภาษีที่หักได้ทั้งหมดจะถูกส่งเข้ากระเป๋าตัวละครของผู้ถือยศนี้)*`,
      components: [],
    });
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === 'staff_tax_log_channel_select') {
    const channelId = interaction.values[0];
    await GuildConfig.findOneAndUpdate(
      { guildId },
      { $set: { 'taxAndPayrollSettings.taxLogChannelId': channelId } }
    );
    return interaction.update({
      content: `✅ ตั้งค่าห้องส่ง **ใบแจ้งรายการหักภาษี (Government Tax System)** เป็น <#${channelId}> เรียบร้อยแล้ว!`,
      components: [],
    });
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === 'staff_gamble_alert_channel_select') {
    const channelId = interaction.values[0];
    await GuildConfig.findOneAndUpdate(
      { guildId },
      { $set: { 'gambleSettings.winAlertChannelId': channelId } }
    );
    return interaction.update({
      content: `✅ ตั้งค่าห้องแจ้งเตือนสตาฟเมื่อมีคนชนะพนันเป็น <#${channelId}> เรียบร้อยแล้ว!`,
      components: [],
    });
  }

  if (interaction.isChannelSelectMenu() && interaction.customId === 'staff_lottery_channel_select') {
    const channelId = interaction.values[0];
    await GuildConfig.findOneAndUpdate(
      { guildId },
      { $set: { 'lotterySettings.announceChannelId': channelId } }
    );
    return interaction.update({
      content: `✅ ตั้งค่าห้องส่ง **ประกาศผลหวย (วันที่ 1 และ 16 ในโรล)** เป็น <#${channelId}> เรียบร้อยแล้ว!`,
      components: [],
    });
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('staff_payroll_select_char:')) {
    const targetUserId = interaction.customId.replace('staff_payroll_select_char:', '');
    const charId = interaction.values[0];

    const char = await Character.findById(charId);
    if (!char) {
      return interaction.update({ content: '⚠️ ไม่พบตัวละครนี้', components: [] });
    }

    let payroll = await CharacterPayroll.findOne({ guildId, characterId: char._id });
    if (!payroll) {
      payroll = await CharacterPayroll.create({
        guildId,
        characterId: char._id,
        userId: targetUserId,
        accountType: 'personal',
        businessOrOrgName: 'บุคคลธรรมดา',
        businessTier: 'none',
        monthlySalary: 0,
      });
    }

    const modal = new ModalBuilder()
      .setCustomId(`staff_modal:payroll_char:${char._id}:${targetUserId}`)
      .setTitle(`💼 เงินเดือน: ${char.name}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('org_name')
            .setLabel('ชื่อธุรกิจ / หน่วยงาน / ยศบำนาญ')
            .setStyle(TextInputStyle.Short)
            .setValue((payroll.businessOrOrgName || 'บุคคลธรรมดา').slice(0, 100))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('account_type')
            .setLabel('ประเภท: personal / business / pension')
            .setStyle(TextInputStyle.Short)
            .setValue(payroll.accountType || 'personal')
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('business_tier')
            .setLabel('ระดับธุรกิจ: small / medium / large / none')
            .setStyle(TextInputStyle.Short)
            .setValue(payroll.businessTier || 'none')
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('monthly_salary')
            .setLabel('เงินเดือน / บำนาญต่อเดือน (ตัวเลข)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(payroll.monthlySalary || 0))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('monthly_profit')
            .setLabel('กำไรสุทธิธุรกิจเดือนนี้ (คิดภาษีวันที่ 30)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(payroll.monthlyNetProfit || 0))
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  if (interaction.isStringSelectMenu() && ['staff_pet_species_select', 'staff_pet_species_select_2'].includes(interaction.customId)) {
    const speciesKey = interaction.values[0];
    const sp = PET_SPECIES.find((s) => s.key === speciesKey);
    const currentPrice = getPetPrice(config, speciesKey);
    const isDisabled = (config?.petSettings?.disabledSpecies || []).includes(speciesKey);

    const modal = new ModalBuilder()
      .setCustomId(`staff_modal:pet_species:${speciesKey}`)
      .setTitle(`🐾 ตั้งค่า: ${sp.name}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('species_price')
            .setLabel(`ราคาขาย ${sp.name} (ตัวเลข)`.slice(0, 45))
            .setStyle(TextInputStyle.Short)
            .setValue(String(currentPrice))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('species_enabled')
            .setLabel('สถานะ (1 = เปิดขาย, 0 = ปิดขาย)')
            .setStyle(TextInputStyle.Short)
            .setValue(isDisabled ? '0' : '1')
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_pet_del_msg_select') {
    const idx = parseInt(interaction.values[0], 10);
    const pool = [...(config?.petSettings?.dialoguePool || [])];
    if (idx >= 0 && idx < pool.length) {
      const removed = pool.splice(idx, 1)[0];
      await GuildConfig.findOneAndUpdate({ guildId }, { $set: { 'petSettings.dialoguePool': pool } });
      return interaction.update({
        content: `🗑️ ลบข้อความสัตว์เลี้ยง: *"${removed}"* เรียบร้อยแล้ว!`,
        components: [],
      });
    }
    return interaction.update({ content: '⚠️ ไม่พบข้อความที่เลือก', components: [] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('staff_select_delete_char:')) {
    const targetUserId = interaction.customId.replace('staff_select_delete_char:', '');
    const targetCharId = interaction.values[0];

    const char = await Character.findById(targetCharId);
    if (!char) {
      return interaction.update({
        content: '⚠️ ไม่พบข้อมูลตัวละครนี้ หรือถูกลบไปแล้วครับ',
        components: [],
      });
    }

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_confirm_delete_char:${targetUserId}:${char._id}`)
        .setLabel('⚠️ ยืนยันการลบทิ้งถาวร')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId('staff_cancel_delete_char')
        .setLabel('❌ ยกเลิก')
        .setStyle(ButtonStyle.Secondary)
    );

    return interaction.update({
      content:
        `🚨 **ยืนยันการลบตัวละคร (ชั้นที่ 2)**\n` +
        `คุณแน่ใจหรือไม่ว่าต้องการลบตัวละคร **"${char.name}"** ของ <@${targetUserId}> ทิ้งถาวร?\n` +
        `> • **เผ่าพันธุ์:** ${char.race || '-'} | **อาชีพ:** ${char.job || '-'} | **ฝ่าย:** ${char.faction || '-'}\n` +
        `> ⚠️ *เมื่อกดยืนยันแล้ว ข้อมูลตัวละคร ยอดเงิน และไอเท็มในกระเป๋าของตัวละครนี้จะหายไปทั้งหมดและไม่สามารถกู้คืนได้!*`,
      components: [confirmRow],
    });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_gamble_select') {
    const gameKey = interaction.values[0];
    const meta = GAME_META[gameKey];
    const gCfg = getGameConfig(config, gameKey);

    const modal = new ModalBuilder()
      .setCustomId(`staff_modal:gamble:${gameKey}`)
      .setTitle(`🎲 ตั้งค่า: ${meta.name}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('min_bet')
            .setLabel('เงินเดิมพันขั้นต่ำ (ตัวเลข)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(gCfg.minBet))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('win_rate')
            .setLabel('โอกาสชนะ % (ใส่ตัวเลข 0 - 100)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(gCfg.winRate))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('payout_mult')
            .setLabel('ตัวคูณเงินรางวัลเมื่อชนะ (เช่น 2)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(gCfg.payoutMultiplier))
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'staff_view_all_hub') {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_money_view_all')
          .setLabel('📜 ดูเงินทุกคน')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_char_view_all')
          .setLabel('🎭 ดูตัวละครทุกคน')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_inv_view_all')
          .setLabel('🎒 ดูกระเป๋าทุกคน')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_prof_view')
          .setLabel('🪪 ดูโปรไฟล์ผู้เล่นที่เลือก')
          .setStyle(ButtonStyle.Secondary)
      );
      return interaction.reply({
        content: '🔍 **เลือกหมวดหมู่ข้อมูลที่ต้องการตรวจสอบ:**',
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_prof_hub') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_prof_view')
          .setLabel('🪪 ดูโปรไฟล์')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('staff_prof_info')
          .setLabel('✏️ แก้ข้อมูลตัวละคร')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_prof_stat')
          .setLabel('📊 แก้สเตตัส HP/MP')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_prof_note')
          .setLabel('📝 แก้หมายเหตุ')
          .setStyle(ButtonStyle.Secondary)
      );
      return interaction.reply({
        content: `🪪 **เลือกส่วนที่ต้องการแก้ไขของ <@${state.targetUserId}>:**`,
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_money_hub') {
      const targetLabel = state.targetUserId ? `<@${state.targetUserId}>` : '*ยังไม่ได้เลือกผู้เล่นรายคน*';
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_money_add')
          .setLabel('➕ เพิ่มเงิน (รายคน)')
          .setStyle(ButtonStyle.Success)
          .setDisabled(!state.targetUserId),
        new ButtonBuilder()
          .setCustomId('staff_money_remove')
          .setLabel('➖ หักเงิน (รายคน)')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(!state.targetUserId),
        new ButtonBuilder()
          .setCustomId('staff_money_role_add')
          .setLabel('👥 เพิ่มเงิน (ตามยศ)')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_money_role_remove')
          .setLabel('👥 หักเงิน (ตามยศ)')
          .setStyle(ButtonStyle.Danger)
      );
      return interaction.reply({
        content: `💰 **จัดการยอดเงิน** | เป้าหมายรายคน: ${targetLabel}`,
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (['staff_money_role_add', 'staff_money_role_remove'].includes(interaction.customId)) {
      const mode = interaction.customId === 'staff_money_role_add' ? 'add' : 'remove';
      const select = new RoleSelectMenuBuilder()
        .setCustomId(`staff_money_role_select:${mode}`)
        .setPlaceholder(mode === 'add' ? 'เลือกยศที่ต้องการเพิ่มเงินให้ทุกคน...' : 'เลือกยศที่ต้องการหักเงินจากทุกคน...')
        .setMinValues(1)
        .setMaxValues(1);

      return interaction.reply({
        content:
          mode === 'add'
            ? '👥 **เลือกยศที่จะได้รับเงิน** (ระบบจะโอนเข้าตัวละครหลักที่อนุมัติแล้วของทุกคนที่มียศนี้):'
            : '👥 **เลือกยศที่จะถูกหักเงิน** (ระบบจะหักจากตัวละครหลักที่อนุมัติแล้วของทุกคนที่มียศนี้):',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_delete_hub') {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_btn_delete_char')
          .setLabel('🎭 ลบตัวละครของผู้เล่นที่เลือก')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('pet_staff_open')
          .setLabel('🐾 ลบสัตว์เลี้ยงของผู้เล่น')
          .setStyle(ButtonStyle.Danger)
      );
      return interaction.reply({
        content: '🗑️ **เลือกประเภทข้อมูลที่ต้องการลบออกจากระบบ:**',
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_item_hub') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_item_edit')
          .setLabel('✏️ แก้ราคา/ชื่อ/จำนวน')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_item_stat')
          .setLabel('🧪 ตั้งเพิ่ม HP/MP')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_item_luxury')
          .setLabel(item.isLuxury ? '💎 ยกเลิกฟุ่มเฟือย' : '💎 ตั้งสินค้าฟุ่มเฟือย')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('staff_item_toggle')
          .setLabel(item.inShop ? '🔴 ปิดขายหน้าร้าน' : '🟢 เปิดขายหน้าร้าน')
          .setStyle(item.inShop ? ButtonStyle.Danger : ButtonStyle.Success)
      );
      return interaction.reply({
        content: `⚙️ **ตั้งค่าไอเท็ม:** ${item.icon} **${item.name}**`,
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_daily_menu') {
      const dqCfg = config?.dailyQuestSettings || {};
      const minigameReward = dqCfg.minigameReward ?? 150;
      const quizPointsReward = dqCfg.quizPointsReward ?? 1;
      const questions = dqCfg.questions || [];

      const qPreview = questions.length
        ? questions
            .slice(0, 10)
            .map((q, i) => `**${i + 1}.** ${q.question} *(เฉลยข้อ ${q.answerIndex + 1})*`)
            .join('\n')
        : '*ยังไม่มีคำถามในคลัง*';

      const allPoints = await DailyQuest.find({ guildId, goodKidPoints: { $gt: 0 } })
        .populate('characterId')
        .sort({ goodKidPoints: -1 })
        .limit(10);

      const leaderboard = allPoints.filter((p) => p.characterId).length
        ? allPoints
            .filter((p) => p.characterId)
            .map((p, i) => `**${i + 1}.** **${p.characterId.name}** (<@${p.userId}>) — \`${p.goodKidPoints.toLocaleString()}\` แต้ม`)
            .join('\n')
        : '*ยังไม่มีใครมีแต้มเด็กดีสะสม*';

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_daily_edit_cfg')
          .setLabel('⚙️ ปรับเงินรางวัล & แต้มต่อข้อ')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_daily_add_q')
          .setLabel('➕ เพิ่มคำถามใหม่')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_daily_del_q_menu')
          .setLabel('🗑️ ลบคำถาม')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(questions.length === 0),
        new ButtonBuilder()
          .setCustomId('staff_daily_edit_points')
          .setLabel('🌟 ปรับ/ลบแต้มเด็กดีผู้เล่น')
          .setStyle(ButtonStyle.Secondary)
      );

      return interaction.reply({
        content:
          `### 📅 จัดการระบบภารกิจรายวัน & แต้มเด็กดี *(รีเซ็ตทุก 00:00 น. เวลาไทย)*\n` +
          `• **เงินรางวัลมินิเกม (ถอดรหัส 3 หลัก):** ${currencyIcon} \`${minigameReward.toLocaleString()}\` ${currencyName}\n` +
          `• **แต้มเด็กดีต่อข้อ (ตอบคำถาม):** \`+${quizPointsReward}\` แต้ม\n\n` +
          `📚 **คลังคำถามปัจจุบัน (${questions.length} ข้อ):**\n${qPreview}\n\n` +
          `🏆 **อันดับแต้มเด็กดีสะสม (Top 10):**\n${leaderboard}`,
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_daily_edit_cfg') {
      const dqCfg = config?.dailyQuestSettings || {};
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:daily_cfg:set')
        .setTitle('⚙️ ตั้งค่ารางวัลภารกิจรายวัน')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('minigame_reward')
              .setLabel('เงินรางวัลเมื่อชนะมินิเกม (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(dqCfg.minigameReward ?? 150))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('quiz_points')
              .setLabel('จำนวนแต้มเด็กดีเมื่อตอบคำถามถูก')
              .setStyle(TextInputStyle.Short)
              .setValue(String(dqCfg.quizPointsReward ?? 1))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_daily_add_q') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:daily_q:add')
        .setTitle('➕ เพิ่มคำถามภารกิจรายวัน')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('q_text')
              .setLabel('โจทย์คำถาม')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น เมืองหลวงของอาณาจักรนี้ชื่อว่าอะไร?')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('choices_lines')
              .setLabel('ตัวเลือก 4 ข้อ (ขึ้นบรรทัดใหม่ข้อละ 1 บรรทัด)')
              .setStyle(TextInputStyle.Paragraph)
              .setPlaceholder('ตัวเลือกที่ 1\nตัวเลือกที่ 2\nตัวเลือกที่ 3\nตัวเลือกที่ 4')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('correct_num')
              .setLabel('ข้อที่ถูกต้อง (ใส่ตัวเลข 1, 2, 3 หรือ 4)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_daily_del_q_menu') {
      const questions = config?.dailyQuestSettings?.questions || [];
      if (!questions.length) {
        return interaction.reply({ content: '⚠️ ไม่มีคำถามให้ลบครับ', flags: [MessageFlags.Ephemeral] });
      }

      const select = new StringSelectMenuBuilder()
        .setCustomId('staff_daily_del_q_select')
        .setPlaceholder('เลือกคำถามที่ต้องการลบออกจากคลัง...')
        .addOptions(
          questions.slice(0, 25).map((q, idx) => ({
            label: `#${idx + 1}: ${q.question}`.slice(0, 100),
            description: `เฉลยข้อ ${q.answerIndex + 1}: ${q.choices[q.answerIndex] || ''}`.slice(0, 100),
            value: String(idx),
          }))
        );

      return interaction.reply({
        content: '🗑️ เลือกคำถามที่ต้องการลบออกจากคลัง:',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_daily_edit_points') {
      if (!state.targetUserId) {
        return interaction.reply({
          content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนของแผง `/สตาฟ` ก่อนครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({
          content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const record = await DailyQuest.findOne({ guildId, characterId: targetChar._id });
      const curPts = record?.goodKidPoints || 0;

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:daily_pts:${targetChar._id}:${state.targetUserId}`)
        .setTitle(`🌟 แต้มเด็กดี: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('pts_action')
              .setLabel(`แต้มปัจจุบัน ${curPts} | ใส่ +5, -3 หรือ 0 (รีเซ็ต)`.slice(0, 45))
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น +5 เพื่อเพิ่ม, -2 เพื่อหัก, 0 เพื่อล้างแต้ม')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId.startsWith('staff_view_page:')) {
      const [, mode, pageStr, filterRaw] = interaction.customId.split(':');
      const targetPage = parseInt(pageStr, 10) || 0;
      const filterUserId = filterRaw === 'all' ? null : filterRaw;
      const container = await buildAllViewPanel(guildId, mode, targetPage, filterUserId, config);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_payroll_char_menu') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const chars = await Character.find({ guildId, userId: state.targetUserId, status: 'approved' });
      if (!chars.length) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const select = new StringSelectMenuBuilder()
        .setCustomId(`staff_payroll_select_char:${state.targetUserId}`)
        .setPlaceholder('เลือกตัวละครที่ต้องการตั้งค่าเงินเดือน / ชื่อธุรกิจ / ประเภทภาษี...')
        .addOptions(
          chars.slice(0, 25).map((c) => ({
            label: `${c.isActive ? '🟢' : '⚪'} ${c.name}`.slice(0, 100),
            description: `กดเพื่อตั้งชื่อธุรกิจ เงินเดือน และประเภทการเสียภาษีของ ${c.name}`.slice(0, 100),
            value: c._id.toString(),
          }))
        );

      return interaction.reply({
        content: `💼 **เลือกตัวละครของ <@${state.targetUserId}> เพื่อตั้งค่าเงินเดือนและธุรกิจ:**`,
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_tax_menu') {
      const taxCfg = config?.taxAndPayrollSettings || {};
      const taxEnabled = taxCfg.taxEnabled !== false;
      const payrollDay = taxCfg.payrollDay || 25;
      const luxuryRate = taxCfg.luxuryTaxRate ?? 10;
      const gambleRate = config?.gambleSettings?.gambleTaxRate ?? 5;
      const biz = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };
      const brackets = getPersonalBrackets(taxCfg);
      const treasury = taxCfg.treasuryBalance || 0;
      const logChannelText = taxCfg.taxLogChannelId ? `<#${taxCfg.taxLogChannelId}>` : '*ยังไม่ได้กำหนด*';
      const collectorRoleText = taxCfg.taxCollectorRoleId ? `<@&${taxCfg.taxCollectorRoleId}>` : '*ยังไม่ได้กำหนด (เก็บเข้าคลังรัฐบาลอย่างเดียว)*';

      const bracketLines = brackets
        .map((b) => `\`${b.min.toLocaleString()}-${b.max ? b.max.toLocaleString() : 'ขึ้นไป'}\` (${b.rate}%)`)
        .join(' | ');

      const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_tax_toggle_enable')
          .setLabel(taxEnabled ? '🔴 ปิดระบบเก็บภาษี' : '🟢 เปิดระบบเก็บภาษี')
          .setStyle(taxEnabled ? ButtonStyle.Danger : ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_tax_edit_rates')
          .setLabel('⚙️ ปรับวันจ่ายเงิน & % ภาษี')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_tax_edit_personal')
          .setLabel('📊 ปรับภาษีบุคคลธรรมดา')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_tax_set_collector_role')
          .setLabel('👑 เลือกยศรับเงินภาษี')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_tax_set_channel')
          .setLabel('📢 เลือกห้องใบแจ้งภาษี')
          .setStyle(ButtonStyle.Secondary)
      );

      const row2 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_tax_run_payroll_now')
          .setLabel('💸 รันจ่ายเงินเดือน + หักภาษีทันที')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_tax_run_biz_now')
          .setLabel('🏢 รันหักภาษีธุรกิจทันที')
          .setStyle(ButtonStyle.Primary)
      );

      return interaction.reply({
        content:
          `### 🏛️ Government Tax System & ระบบเงินเดือนอัตโนมัติ *(อิงตามวันเวลาในโรล)*\n` +
          `• **สถานะการเก็บภาษีในเซิร์ฟเวอร์:** ${taxEnabled ? '🟢 **เปิดใช้งาน** *(ยกเว้นผู้ถือยศสตาฟ)*' : '🔴 **ปิดใช้งาน**'}\n` +
          `• **ยศรับเงินภาษีที่ถูกหัก:** ${collectorRoleText}\n` +
          `• **คลังรัฐบาล (ยอดภาษีสะสม):** ${currencyIcon} **\`${treasury.toLocaleString()}\`** ${currencyName}\n` +
          `• **วันจ่ายเงินเดือนประจำเดือน:** ทุกวันที่ **\`${payrollDay}\`** ของเดือนในโรล\n` +
          `• **ภาษีเงินได้บุคคลธรรมดา:** ${bracketLines}\n` +
          `• **ภาษีธุรกิจ (วันที่ 30 ในโรล):** ขนาดเล็ก \`${biz.small}%\` | ขนาดกลาง \`${biz.medium}%\` | ขนาดใหญ่ \`${biz.large}%\`\n` +
          `• **ภาษีสินค้าฟุ่มเฟือย (ตอนซื้อ):** \`${luxuryRate}%\` | **ภาษีพนัน (จากกำไร):** \`${gambleRate}%\`\n` +
          `• **ห้องส่งใบแจ้งหักภาษี:** ${logChannelText}`,
        components: [row1, row2],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_tax_edit_personal') {
      const brackets = getPersonalBrackets(config?.taxAndPayrollSettings);
      const b0 = brackets[0] || { min: 0, max: 1000, rate: 0 };
      const b1 = brackets[1] || { min: 1001, max: 5000, rate: 5 };
      const b2 = brackets[2] || { min: 5001, max: 15000, rate: 10 };
      const b3 = brackets[3] || { min: 15001, max: null, rate: 15 };

      const modal = new ModalBuilder()
        .setCustomId('staff_modal:tax_personal:brackets')
        .setTitle('📊 ปรับภาษีบุคคลธรรมดา (4 ขั้น)')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('tier_1')
              .setLabel('ขั้น 1: รายได้สูงสุด - % (เช่น 1000 - 0)')
              .setStyle(TextInputStyle.Short)
              .setValue(`${b0.max ?? 1000} - ${b0.rate}`)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('tier_2')
              .setLabel('ขั้น 2: รายได้สูงสุด - % (เช่น 5000 - 5)')
              .setStyle(TextInputStyle.Short)
              .setValue(`${b1.max ?? 5000} - ${b1.rate}`)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('tier_3')
              .setLabel('ขั้น 3: รายได้สูงสุด - % (เช่น 15000 - 10)')
              .setStyle(TextInputStyle.Short)
              .setValue(`${b2.max ?? 15000} - ${b2.rate}`)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('tier_4_rate')
              .setLabel('ขั้น 4 (เกินขั้น 3): อัตราภาษี % (เช่น 15)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(b3.rate ?? 15))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_tax_set_collector_role') {
      const select = new RoleSelectMenuBuilder()
        .setCustomId('staff_tax_collector_role_select')
        .setPlaceholder('เลือกยศที่จะได้รับเงินภาษีที่ถูกหักทั้งหมด...')
        .setMinValues(1)
        .setMaxValues(1);

      return interaction.reply({
        content: '👑 เลือก **ยศรับเงินภาษี** (เงินภาษีที่หักได้ทั้งหมดจะถูกโอนเข้ากระเป๋าตัวละครของผู้ถือยศนี้):',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_tax_toggle_enable') {
      const current = config?.taxAndPayrollSettings?.taxEnabled !== false;
      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { 'taxAndPayrollSettings.taxEnabled': !current } }
      );
      return interaction.update({
        content: !current
          ? '🟢 **เปิดใช้งานระบบจัดเก็บภาษีอัตโนมัติ** สำหรับเซิร์ฟเวอร์นี้เรียบร้อยแล้ว!'
          : '🔴 **ปิดใช้งานระบบจัดเก็บภาษี** สำหรับเซิร์ฟเวอร์นี้เรียบร้อยแล้ว (จะไม่หักภาษีใดๆ จนกว่าจะเปิดใหม่)',
        components: [],
      });
    }

    if (interaction.customId === 'staff_tax_edit_rates') {
      const taxCfg = config?.taxAndPayrollSettings || {};
      const biz = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };

      const modal = new ModalBuilder()
        .setCustomId('staff_modal:tax_cfg:rates')
        .setTitle('⚙️ ตั้งค่าวันจ่ายเงินเดือนและอัตราภาษี')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('payroll_day')
              .setLabel('วันที่จ่ายเงินเดือนในโรล (1 - 30)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(taxCfg.payrollDay || 25))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('luxury_rate')
              .setLabel('อัตราภาษีสินค้าฟุ่มเฟือย % (ตอนซื้อ)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(taxCfg.luxuryTaxRate ?? 10))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('biz_small')
              .setLabel('ภาษีธุรกิจขนาดเล็ก % (วันที่ 30)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(biz.small ?? 3))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('biz_medium')
              .setLabel('ภาษีธุรกิจขนาดกลาง % (วันที่ 30)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(biz.medium ?? 5))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('biz_large')
              .setLabel('ภาษีธุรกิจขนาดใหญ่ % (วันที่ 30)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(biz.large ?? 8))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_tax_set_channel') {
      const select = new ChannelSelectMenuBuilder()
        .setCustomId('staff_tax_log_channel_select')
        .setPlaceholder('เลือกห้องแชทสำหรับส่งใบแจ้งรายการหักภาษี...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1);

      return interaction.reply({
        content: '📢 เลือกห้องแชทสำหรับส่งใบแจ้งรายการหักภาษี (Government Tax System):',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_tax_run_payroll_now') {
      const res = await runAutomatedPayrollAndTax(interaction.client, guildId, 'payroll');
      return interaction.reply({
        content: `💸 รันจ่ายเงินเดือนและหักภาษีเงินได้เรียบร้อยแล้ว! (โอนเงินเดือนสำเร็จจำนวน **${res.paidCount}** ตัวละคร)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_tax_run_biz_now') {
      const res = await runAutomatedPayrollAndTax(interaction.client, guildId, 'business_tax');
      return interaction.reply({
        content: `🏢 รันจัดเก็บภาษีธุรกิจประจำเดือนเรียบร้อยแล้ว! (หักภาษีธุรกิจสำเร็จจำนวน **${res.businessTaxCount}** ตัวละคร)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_item_luxury') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      item.isLuxury = !item.isLuxury;
      await item.save();

      return interaction.update({
        content: `✅ อัปเดตสถานะ ${item.icon} **${item.name}** เป็น **${item.isLuxury ? '💎 สินค้าฟุ่มเฟือย' : '📦 สินค้าทั่วไป'}** เรียบร้อยแล้ว!`,
        components: [],
      });
    }

    if (interaction.customId === 'staff_lottery_menu') {
      const ticketPrice = config?.lotterySettings?.ticketPrice ?? 50;
      const prizeAmount = config?.lotterySettings?.prizeAmount ?? 2000;
      const announceChannelId = config?.lotterySettings?.announceChannelId;
      const announceText = announceChannelId ? `<#${announceChannelId}>` : '*ยังไม่ได้กำหนด*';
      const draw = await getOrCreateCurrentDraw(guildId, config, interaction.client);

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_lottery_edit_cfg')
          .setLabel('✏️ ตั้งราคาใบหวย & เงินรางวัล')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_lottery_set_channel')
          .setLabel('📢 เลือกห้องประกาศผลหวย')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_lottery_force_draw')
          .setLabel('🎲 ออกรางวัลงวดนี้ทันที')
          .setStyle(ButtonStyle.Danger)
      );

      return interaction.reply({
        content:
          `### 🎟️ ตั้งค่าระบบหวย *(อิงตามวันเวลาในโรล)*\n` +
          `• **งวดปัจจุบัน:** ${draw.drawLabel}\n` +
          `• **ราคาซื้อใบละ:** ${currencyIcon} \`${ticketPrice.toLocaleString()}\` ${currencyName}\n` +
          `• **เงินรางวัลเมื่อถูกหวย:** ${currencyIcon} **\`${prizeAmount.toLocaleString()}\`** ${currencyName}\n` +
          `• **ห้องประกาศผลหวยให้ทุกคนเห็น:** ${announceText}`,
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_lottery_set_channel') {
      const select = new ChannelSelectMenuBuilder()
        .setCustomId('staff_lottery_channel_select')
        .setPlaceholder('เลือกห้องแชทสำหรับประกาศผลรางวัลหวย...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1);

      return interaction.reply({
        content: '📢 เลือกห้องแชทสำหรับประกาศผลรางวัลหวยทุกวันที่ 1 และ 16 (ตามเวลาในโรล):',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_lottery_edit_cfg') {
      const ticketPrice = config?.lotterySettings?.ticketPrice ?? 50;
      const prizeAmount = config?.lotterySettings?.prizeAmount ?? 2000;

      const modal = new ModalBuilder()
        .setCustomId('staff_modal:lottery:cfg')
        .setTitle('🎟️ ตั้งค่าราคาใบหวย & เงินรางวัล')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('ticket_price')
              .setLabel('ราคาซื้อใบลอตเตอรี่ต่อใบ (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(ticketPrice))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('prize_amount')
              .setLabel('จำนวนเงินรางวัลเมื่อถูกหวย (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(prizeAmount))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_lottery_force_draw') {
      const draw = await getOrCreateCurrentDraw(guildId, config, interaction.client);
      const winNum = String(crypto.randomInt(0, 100)).padStart(2, '0');
      draw.winningNumber = winNum;
      draw.drawnAt = new Date();
      await draw.save();

      await announceLotteryResult(interaction.client, guildId, config, draw);

      return interaction.reply({
        content: `🎉 สตาฟ (<@${userId}>) สั่งออกรางวัล **${draw.drawLabel}** เรียบร้อยแล้ว! เลขรางวัลที่ออกคือ **\`${winNum}\`** *(ประกาศลงห้องแจ้งเตือนแล้ว และผู้เล่นสามารถกดขึ้นเงินรางวัลได้ที่คำสั่ง \`/หวย\`)*`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_pet_menu') {
      const defaultPrice = config?.petSettings?.defaultPrice ?? 500;
      const happyChance = config?.petSettings?.happyChance ?? 40;
      const pool = config?.petSettings?.dialoguePool || [];

      const previewDialogues = pool.length
        ? pool.map((txt, i) => `**${i + 1}.** "${txt}"`).join('\n')
        : '*ยังไม่มีข้อความในคลัง*';

      const rowButtons = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_pet_edit_general')
          .setLabel('⚙️ ตั้งราคากลาง & เรทใบ้เลข')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_pet_add_msg')
          .setLabel('➕ สร้างข้อความสัตว์เลี้ยง')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('staff_pet_del_msg_menu')
          .setLabel('🗑️ ลบข้อความ')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(pool.length === 0),
        new ButtonBuilder()
          .setCustomId('pet_staff_open')
          .setLabel('🐾 ลบสัตว์เลี้ยงผู้เล่น')
          .setStyle(ButtonStyle.Danger)
      );

      const selectPart1 = new StringSelectMenuBuilder()
        .setCustomId('staff_pet_species_select')
        .setPlaceholder('ปรับราคา / เปิด-ปิดการขายสัตว์เลี้ยง (ชุดที่ 1: แมว - ปู)...')
        .addOptions(
          PET_SPECIES.slice(0, 15).map((s) => ({
            label: `${s.icon} ${s.name} — ${getPetPrice(config, s.key).toLocaleString()} ${currencyName}`.slice(0, 100),
            description: (config?.petSettings?.disabledSpecies || []).includes(s.key) ? '🔴 ปิดขายอยู่' : '🟢 เปิดขายอยู่',
            value: s.key,
          }))
        );

      const selectPart2 = new StringSelectMenuBuilder()
        .setCustomId('staff_pet_species_select_2')
        .setPlaceholder('ปรับราคา / เปิด-ปิดการขายสัตว์เลี้ยง (ชุดที่ 2: เต่า - อัลปากา)...')
        .addOptions(
          PET_SPECIES.slice(15).map((s) => ({
            label: `${s.icon} ${s.name} — ${getPetPrice(config, s.key).toLocaleString()} ${currencyName}`.slice(0, 100),
            description: (config?.petSettings?.disabledSpecies || []).includes(s.key) ? '🔴 ปิดขายอยู่' : '🟢 เปิดขายอยู่',
            value: s.key,
          }))
        );

      return interaction.reply({
        content:
          `### 🐾 ตั้งค่าระบบสัตว์เลี้ยง & คลังข้อความ\n` +
          `• **ราคาสัตว์เลี้ยงเริ่มต้น:** ${currencyIcon} \`${defaultPrice.toLocaleString()}\` ${currencyName}\n` +
          `• **โอกาสลูบหัวแล้วพอใจ (ใบ้เลขเข้าใบหวย):** \`${happyChance}%\` *(อีก \`${100 - happyChance}%\` จะสุ่มพูดข้อความด้านล่าง)*\n\n` +
          `💬 **คลังข้อความที่สัตว์เลี้ยงสุ่มพูด (${pool.length} ข้อความ):**\n${previewDialogues}`,
        components: [
          rowButtons,
          new ActionRowBuilder().addComponents(selectPart1),
          new ActionRowBuilder().addComponents(selectPart2),
        ],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_pet_edit_general') {
      const defaultPrice = config?.petSettings?.defaultPrice ?? 500;
      const happyChance = config?.petSettings?.happyChance ?? 40;

      const modal = new ModalBuilder()
        .setCustomId('staff_modal:pet_general:cfg')
        .setTitle('⚙️ ตั้งค่าระบบสัตว์เลี้ยง')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('default_price')
              .setLabel('ราคาขายสัตว์เลี้ยงเริ่มต้น (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(defaultPrice))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('happy_chance')
              .setLabel('โอกาส % ที่ลูบหัวแล้วใบ้เลข (0 - 100)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(happyChance))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_pet_add_msg') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:pet_msg:add')
        .setTitle('➕ สร้างข้อความคำพูดสัตว์เลี้ยง')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('speech_text')
              .setLabel('ข้อความที่จะสุ่มแสดงเมื่อสัตว์เลี้ยงเฉยๆ')
              .setStyle(TextInputStyle.Paragraph)
              .setPlaceholder('เช่น หันมามองตาแป๋วแล้วเดินไปนอนขดตัวในตะกร้า...')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_pet_del_msg_menu') {
      const pool = config?.petSettings?.dialoguePool || [];
      if (!pool.length) {
        return interaction.reply({ content: '⚠️ ไม่มีข้อความให้ลบครับ', flags: [MessageFlags.Ephemeral] });
      }

      const select = new StringSelectMenuBuilder()
        .setCustomId('staff_pet_del_msg_select')
        .setPlaceholder('เลือกข้อความที่ต้องการลบออกจากคลัง...')
        .addOptions(
          pool.slice(0, 25).map((txt, idx) => ({
            label: `#${idx + 1}: ${txt}`.slice(0, 100),
            value: String(idx),
          }))
        );

      return interaction.reply({
        content: '🗑️ เลือกข้อความคำพูดสัตว์เลี้ยงที่ต้องการลบ:',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_btn_delete_char') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const chars = await Character.find({ guildId, userId: state.targetUserId });
      if (!chars.length) {
        return interaction.reply({
          content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครในระบบให้ลบครับ`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(`staff_select_delete_char:${state.targetUserId}`)
        .setPlaceholder('เลือกตัวละครที่ต้องการลบ...')
        .addOptions(
          chars.slice(0, 25).map((c) => ({
            label: `${c.isActive ? '🟢' : '👤'} ${c.name} (${c.status === 'approved' ? 'อนุมัติแล้ว' : 'รออนุมัติ'})`.slice(0, 100),
            description: `เผ่า: ${c.race || '-'} | อาชีพ: ${c.job || '-'} | ฝ่าย: ${c.faction || '-'}`.slice(0, 100),
            value: c._id.toString(),
          }))
        );

      return interaction.reply({
        content: `🗑️ **เลือกตัวละครของ <@${state.targetUserId}> ที่ต้องการลบ** *(ระบบจะถามยืนยันอีกครั้งก่อนลบจริง)*:`,
        components: [new ActionRowBuilder().addComponents(selectMenu)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId.startsWith('staff_confirm_delete_char:')) {
      const [, targetUserId, targetCharId] = interaction.customId.split(':');

      const char = await Character.findById(targetCharId);
      if (!char) {
        return interaction.update({
          content: '⚠️ ไม่พบข้อมูลตัวละครนี้ หรือถูกลบไปแล้วครับ',
          components: [],
        });
      }

      const deletedName = char.name;

      await CharacterWallet.deleteOne({ characterId: char._id, guildId });
      await PlayerInventory.deleteOne({ characterId: char._id, guildId });
      await CharacterPayroll.deleteOne({ characterId: char._id, guildId });
      await DailyQuest.deleteOne({ characterId: char._id, guildId });
      await Character.findByIdAndDelete(char._id);
      await getActiveCharacter(guildId, targetUserId);

      return interaction.update({
        content: `✅ สตาฟ (<@${userId}>) ได้ยืนยันและลบตัวละคร **"${deletedName}"** ของ <@${targetUserId}> ออกจากระบบเรียบร้อยแล้ว!`,
        components: [],
      });
    }

    if (interaction.customId === 'staff_cancel_delete_char') {
      return interaction.update({
        content: '❎ ยกเลิกการลบตัวละครเรียบร้อยแล้ว (ข้อมูลตัวละครยังคงอยู่ตามปกติ)',
        components: [],
      });
    }

    if (interaction.customId === 'staff_gamble_edit_tax') {
      const gambleTaxRate = config?.gambleSettings?.gambleTaxRate ?? 5;
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:gamble_tax:set')
        .setTitle('💸 ตั้งค่าอัตราภาษีพนัน')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('gamble_tax_rate')
              .setLabel('อัตราภาษีพนัน % (หักจากกำไร, 0 - 100)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(gambleTaxRate))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_gamble_set_alert_channel') {
      const select = new ChannelSelectMenuBuilder()
        .setCustomId('staff_gamble_alert_channel_select')
        .setPlaceholder('เลือกห้องแชทสำหรับแจ้งเตือนสตาฟเมื่อมีคนชนะพนัน...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1);

      return interaction.reply({
        content: '📢 เลือกห้องแชทสำหรับแจ้งเตือนสตาฟเมื่อมีผู้เล่นชนะพนัน:',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_gamble_menu') {
      const gambleTaxRate = config?.gambleSettings?.gambleTaxRate ?? 5;
      const alertChannelText = config?.gambleSettings?.winAlertChannelId
        ? `<#${config.gambleSettings.winAlertChannelId}>`
        : '*ยังไม่ได้กำหนด*';

      const lines = Object.entries(GAME_META).map(([key, info]) => {
        const g = getGameConfig(config, key);
        return `${info.icon} **${info.name}** — ขั้นต่ำ: \`${g.minBet}\` | โอกาสชนะ: \`${g.winRate}%\` | ตัวคูณ: \`${g.payoutMultiplier}x\``;
      });

      const select = new StringSelectMenuBuilder()
        .setCustomId('staff_gamble_select')
        .setPlaceholder('เลือกเกมพนันที่ต้องการปรับเงินขั้นต่ำและเรทการชนะ...')
        .addOptions(
          Object.entries(GAME_META).map(([key, info]) => ({
            label: `${info.icon} ${info.name}`,
            description: 'กดเพื่อปรับเงินขั้นต่ำ โอกาสชนะ (%) และตัวคูณรางวัล',
            value: key,
          }))
        );

      const btnRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('staff_gamble_edit_tax')
          .setLabel(`💸 ตั้งภาษีพนัน (${gambleTaxRate}%)`)
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('staff_gamble_set_alert_channel')
          .setLabel('📢 เลือกห้องแจ้งเตือนชนะพนัน')
          .setStyle(ButtonStyle.Success)
      );

      return interaction.reply({
        content:
          `🎲 **ตั้งค่าอัตราจ่าย เงินขั้นต่ำ ภาษีพนัน และแจ้งเตือนชนะพนัน**\n` +
          `• **อัตราภาษีพนัน (หักจากกำไรเมื่อชนะ):** \`${gambleTaxRate}%\`\n` +
          `• **ห้องแจ้งเตือนสตาฟเมื่อมีคนชนะพนัน:** ${alertChannelText}\n\n` +
          `${lines.join('\n')}`,
        components: [new ActionRowBuilder().addComponents(select), btnRow],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_page_prev') {
      state.page = Math.max(0, state.page - 1);
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_page_next') {
      state.page += 1;
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_btn_refresh') {
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_clock_set') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:clock:set')
        .setTitle('⏰ ตั้งนาฬิกาเฉพาะของโรล')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('era_label')
              .setLabel('วันที่ / เดือน / ปี ของโรล')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น วันที่ 1 เดือน 1 ปีที่ 1')
              .setValue(config?.rpEraLabel || 'วันที่ 1 เดือน 1 ปีที่ 1')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('time_str')
              .setLabel('เวลาเริ่มต้น (รูปแบบ HH:MM เช่น 08:30)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('08:30')
              .setValue('08:00')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('time_speed')
              .setLabel('ความเร็วเวลา (1=ปกติ, 2=เร็ว2เท่า, 0=หยุด)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('1')
              .setValue(String(config?.rpTimeSpeed ?? 1))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_prof_view') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }
      const container = await buildProfilePanel(interaction, targetChar, true);
      return interaction.reply({
        components: [container],
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_prof_info') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:prof_info:${targetChar._id}`)
        .setTitle(`✏️ แก้ข้อมูลโปรไฟล์: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_name')
              .setLabel('ชื่อตัวละคร')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.name)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_race')
              .setLabel('เผ่าพันธุ์')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.race || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_age')
              .setLabel('อายุ')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.age || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_job')
              .setLabel('อาชีพ')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.job || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_faction')
              .setLabel('ฝ่าย / สังกัด')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.faction || 'ไม่ระบุ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_prof_stat') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:prof_stat:${targetChar._id}`)
        .setTitle(`📊 แก้สเตตัส: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('hp_val')
              .setLabel('ค่า HP ปัจจุบัน (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(targetChar.hp ?? 100))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('mp_val')
              .setLabel('ค่า MP ปัจจุบัน (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(targetChar.mp ?? 50))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_prof_note') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:prof_note:${targetChar._id}`)
        .setTitle(`📝 หมายเหตุของ: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('note_text')
              .setLabel('ข้อความหมายเหตุ (สถานะบาดเจ็บ, ฉายา, บัฟ)')
              .setStyle(TextInputStyle.Paragraph)
              .setValue(targetChar.note || 'ไม่มีหมายเหตุ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_stat') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item_stat:${item._id}`)
        .setTitle(`🧪 โบนัสสเตตัส: ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('hp_bonus')
              .setLabel('เพิ่มค่า HP เมื่อกดใช้ (ใส่ 0 ถ้าไม่เพิ่ม)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.hpBonus || 0))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('mp_bonus')
              .setLabel('เพิ่มค่า MP เมื่อกดใช้ (ใส่ 0 ถ้าไม่เพิ่ม)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.mpBonus || 0))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_money_view_all') {
      const container = await buildAllViewPanel(guildId, 'money', 0, null, config);
      return interaction.reply({
        components: [container],
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
    }

    if (['staff_money_add', 'staff_money_remove'].includes(interaction.customId)) {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const mode = interaction.customId === 'staff_money_add' ? 'add' : 'remove';
      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:money:${mode}:${state.targetUserId}`)
        .setTitle(mode === 'add' ? '➕ เพิ่มเงินเข้ากระเป๋าตัวละคร' : '➖ ลบเงินออกจากกระเป๋าตัวละคร')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount_input')
              .setLabel('ระบุจำนวนเงิน (ตัวเลขเท่านั้น)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 500')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_create') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:item:create')
        .setTitle('🆕 สร้างไอเท็มใหม่เข้าระบบ')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม (ใส่อิโมจิข้างหน้าได้)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 🧪 ยาฟื้นฟู')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_desc')
              .setLabel('คำอธิบาย / คุณสมบัติไอเท็ม')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_buy_price')
              .setLabel('ราคาซื้อในร้านค้า (0 = ไม่วางขาย)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('100')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_sell_price')
              .setLabel('ราคาขายคืน (0 = ขายไม่ได้)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('50')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_stock')
              .setLabel('จำนวนที่วางขาย (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('-1 หรือ 10')
              .setValue('-1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_edit') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item:edit:${item._id}`)
        .setTitle('✏️ แก้ไขราคา ข้อมูล และจำนวนที่วางขาย')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม')
              .setStyle(TextInputStyle.Short)
              .setValue(`${item.icon !== '📦' ? `${item.icon} ` : ''}${item.name}`)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_desc')
              .setLabel('คำอธิบาย / คุณสมบัติไอเท็ม')
              .setStyle(TextInputStyle.Paragraph)
              .setValue(item.description)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_buy_price')
              .setLabel('ราคาซื้อในร้านค้า (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.buyPrice))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_sell_price')
              .setLabel('ราคาขายคืนจากกระเป๋า (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.sellPrice))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_stock')
              .setLabel('จำนวนที่วางขาย (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.stock ?? -1))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_toggle') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      if (item.inShop) {
        item.inShop = false;
        await item.save();
        return interaction.update({
          content: `🔴 ปิดวางขาย ${item.icon} **${item.name}** ออกจากหน้าร้านค้าเรียบร้อยแล้ว!`,
          components: [],
        });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item:open_shop:${item._id}`)
        .setTitle(`🟢 เปิดวางขาย: ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_stock')
              .setLabel('จำนวนชิ้นที่จะวางขาย (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 5 หรือ -1')
              .setValue(item.stock > 0 ? String(item.stock) : '-1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_delete') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      await ShopItem.findByIdAndDelete(state.selectedItemId);
      state.selectedItemId = null;
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_inv_give') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:inv:give:${state.targetUserId}:${state.selectedItemId}`)
        .setTitle('🎁 ระบุจำนวนชิ้นที่จะเสก')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('qty_input')
              .setLabel('จำนวนชิ้น (ตัวเลขเท่านั้น)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_char_view_all') {
      const container = await buildAllViewPanel(guildId, 'char', 0, null, config);
      return interaction.reply({
        components: [container],
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_inv_view_all') {
      const container = await buildAllViewPanel(guildId, 'inv', 0, null, config);
      return interaction.reply({
        components: [container],
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
    }
  }

  // รับค่าจาก Modal
  if (interaction.isModalSubmit() && interaction.customId.startsWith('staff_modal:')) {
    const [, category, mode, param1, param2] = interaction.customId.split(':');

    if (category === 'money_role') {
      const roleId = param1;
      const amount = parseInt(interaction.fields.getTextInputValue('amount_input'), 10);
      if (isNaN(amount) || amount <= 0) {
        return interaction.reply({ content: '❌ กรุณากรอกจำนวนเงินเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      }

      await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
      await interaction.guild.members.fetch();
      const roleMembers = interaction.guild.members.cache.filter(
        (m) => !m.user.bot && m.roles.cache.has(roleId)
      );

      let updatedCount = 0;
      let skippedCount = 0;

      for (const member of roleMembers.values()) {
        const targetChar = await getActiveCharacter(guildId, member.id, member);
        if (!targetChar) {
          skippedCount++;
          continue;
        }

        if (mode === 'add') {
          await CharacterWallet.findOneAndUpdate(
            { characterId: targetChar._id, guildId },
            { $inc: { balance: amount }, $setOnInsert: { userId: member.id } },
            { upsert: true }
          );
        } else {
          const targetWallet = await CharacterWallet.findOne({ characterId: targetChar._id, guildId });
          const newBal = Math.max(0, (targetWallet?.balance || 0) - amount);
          await CharacterWallet.findOneAndUpdate(
            { characterId: targetChar._id, guildId },
            { $set: { balance: newBal }, $setOnInsert: { userId: member.id } },
            { upsert: true }
          );
        }
        updatedCount++;
      }

      const actionText = mode === 'add' ? 'เพิ่มเงิน' : 'หักเงิน';
      return interaction.editReply({
        content:
          `✅ **${actionText}ตามยศ <@&${roleId}> เรียบร้อยแล้ว!**\n` +
          `• จำนวนต่อคน: ${currencyIcon} **\`${amount.toLocaleString()}\`** ${currencyName}\n` +
          `• ดำเนินการสำเร็จ: **\`${updatedCount}\`** ตัวละคร\n` +
          (skippedCount > 0 ? `• ข้าม (ยังไม่มีตัวละครที่อนุมัติ): **\`${skippedCount}\`** คน` : ''),
      });
    }

    if (category === 'gamble_tax') {
      const rate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('gamble_tax_rate')) || 0));
      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { 'gambleSettings.gambleTaxRate': rate } }
      );
      return interaction.reply({
        content: `✅ ตั้งค่า **ภาษีพนัน** เป็น **\`${rate}%\`** (หักจากกำไรเมื่อชนะพนัน) เรียบร้อยแล้ว!`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'daily_cfg') {
      const minigameReward = Math.max(0, parseInt(interaction.fields.getTextInputValue('minigame_reward'), 10) || 0);
      const quizPoints = Math.max(1, parseInt(interaction.fields.getTextInputValue('quiz_points'), 10) || 1);

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            'dailyQuestSettings.minigameReward': minigameReward,
            'dailyQuestSettings.quizPointsReward': quizPoints,
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตรางวัลภารกิจรายวันเรียบร้อยแล้ว!\n` +
          `• **เงินรางวัลมินิเกม:** ${currencyIcon} \`${minigameReward.toLocaleString()}\` ${currencyName}\n` +
          `• **แต้มเด็กดีต่อข้อ (ตอบคำถาม):** \`+${quizPoints}\` แต้ม`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'daily_q' && mode === 'add') {
      const question = interaction.fields.getTextInputValue('q_text').trim();
      const rawLines = interaction.fields
        .getTextInputValue('choices_lines')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const correctNum = parseInt(interaction.fields.getTextInputValue('correct_num'), 10);

      if (rawLines.length !== 4) {
        return interaction.reply({
          content: '❌ กรุณากรอกตัวเลือกให้ครบ **4 บรรทัด** (ข้อละ 1 บรรทัด)',
          flags: [MessageFlags.Ephemeral],
        });
      }
      if (isNaN(correctNum) || correctNum < 1 || correctNum > 4) {
        return interaction.reply({
          content: '❌ กรุณาระบุข้อที่ถูกต้องเป็นตัวเลข `1`, `2`, `3` หรือ `4` เท่านั้น',
          flags: [MessageFlags.Ephemeral],
        });
      }

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $push: {
            'dailyQuestSettings.questions': {
              question,
              choices: rawLines,
              answerIndex: correctNum - 1,
            },
          },
        }
      );

      return interaction.reply({
        content:
          `✅ เพิ่มคำถามใหม่ลงคลังภารกิจรายวันเรียบร้อยแล้ว!\n` +
          `❓ **โจทย์:** ${question}\n` +
          rawLines.map((c, i) => `> ${i + 1}. ${c} ${i === correctNum - 1 ? '✅' : ''}`).join('\n'),
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'daily_pts') {
      const charId = mode;
      const targetUserId = param1;
      const rawVal = interaction.fields.getTextInputValue('pts_action').trim();

      const char = await Character.findById(charId);
      if (!char) {
        return interaction.reply({ content: '⚠️ ไม่พบตัวละครนี้', flags: [MessageFlags.Ephemeral] });
      }

      let record = await DailyQuest.findOne({ guildId, characterId: char._id });
      if (!record) {
        record = await DailyQuest.create({ guildId, characterId: char._id, userId: targetUserId, goodKidPoints: 0 });
      }

      if (rawVal === '0') {
        record.goodKidPoints = 0;
      } else {
        const delta = parseInt(rawVal, 10);
        if (isNaN(delta)) {
          return interaction.reply({
            content: '❌ รูปแบบไม่ถูกต้อง กรุณาใส่ตัวเลขเช่น `+5`, `-3` หรือ `0` เพื่อล้างแต้ม',
            flags: [MessageFlags.Ephemeral],
          });
        }
        record.goodKidPoints = Math.max(0, record.goodKidPoints + delta);
      }
      await record.save();

      return interaction.reply({
        content: `✅ อัปเดต **แต้มเด็กดี** ของตัวละคร **${char.name}** (<@${targetUserId}>) เรียบร้อยแล้ว! (คงเหลือ: **\`${record.goodKidPoints.toLocaleString()}\`** แต้ม)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'tax_personal') {
      const parseTier = (raw, fallbackMax, fallbackRate) => {
        const parts = raw.split(/[-:,/]/).map((s) => s.trim());
        const maxVal = Math.max(1, parseInt(parts[0], 10) || fallbackMax);
        const rateVal = Math.min(100, Math.max(0, parseFloat(parts[1]) ?? fallbackRate));
        return { max: maxVal, rate: rateVal };
      };

      const t1 = parseTier(interaction.fields.getTextInputValue('tier_1'), 1000, 0);
      const t2 = parseTier(interaction.fields.getTextInputValue('tier_2'), 5000, 5);
      const t3 = parseTier(interaction.fields.getTextInputValue('tier_3'), 15000, 10);
      const t4Rate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('tier_4_rate')) || 0));

      const sortedMaxes = [t1, t2, t3].sort((a, b) => a.max - b.max);
      const newBrackets = [
        { min: 0, max: sortedMaxes[0].max, rate: sortedMaxes[0].rate },
        { min: sortedMaxes[0].max + 1, max: sortedMaxes[1].max, rate: sortedMaxes[1].rate },
        { min: sortedMaxes[1].max + 1, max: sortedMaxes[2].max, rate: sortedMaxes[2].rate },
        { min: sortedMaxes[2].max + 1, max: null, rate: t4Rate },
      ];

      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { 'taxAndPayrollSettings.personalTaxBrackets': newBrackets } }
      );

      const preview = newBrackets
        .map(
          (b) =>
            `• รายได้ \`${b.min.toLocaleString()}\` – \`${b.max ? b.max.toLocaleString() : 'ขึ้นไป'}\` : **\`${b.rate}%\`**`
        )
        .join('\n');

      return interaction.reply({
        content: `✅ อัปเดตตาราง **ภาษีเงินได้บุคคลธรรมดา (ขั้นบันได)** เรียบร้อยแล้ว!\n${preview}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'payroll_char') {
      const charId = mode;
      const targetUserId = param1;
      const orgName = interaction.fields.getTextInputValue('org_name').trim() || 'บุคคลธรรมดา';
      const rawType = interaction.fields.getTextInputValue('account_type').trim().toLowerCase();
      const rawTier = interaction.fields.getTextInputValue('business_tier').trim().toLowerCase();
      const monthlySalary = Math.max(0, parseInt(interaction.fields.getTextInputValue('monthly_salary'), 10) || 0);
      const monthlyNetProfit = Math.max(0, parseInt(interaction.fields.getTextInputValue('monthly_profit'), 10) || 0);

      const accountType = ['personal', 'business', 'pension'].includes(rawType) ? rawType : 'personal';
      const businessTier = ['small', 'medium', 'large', 'none'].includes(rawTier) ? rawTier : 'none';

      const char = await Character.findById(charId);
      await CharacterPayroll.findOneAndUpdate(
        { guildId, characterId: charId },
        {
          $set: {
            userId: targetUserId,
            businessOrOrgName: orgName,
            accountType,
            businessTier,
            monthlySalary,
            monthlyNetProfit,
          },
        },
        { upsert: true, new: true }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตข้อมูลเงินเดือน & ธุรกิจของ **${char?.name}** (<@${targetUserId}>) เรียบร้อยแล้ว!\n` +
          `• **ชื่อธุรกิจ/หน่วยงาน:** ${orgName}\n` +
          `• **ประเภท:** \`${accountType}\` | **ระดับธุรกิจ:** \`${businessTier}\`\n` +
          `• **เงินเดือน/บำนาญต่อเดือน:** ${currencyIcon} \`${monthlySalary.toLocaleString()}\` ${currencyName}\n` +
          `• **กำไรสุทธิสะสมรอบเดือนนี้:** ${currencyIcon} \`${monthlyNetProfit.toLocaleString()}\` ${currencyName}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'tax_cfg') {
      const payrollDay = Math.min(30, Math.max(1, parseInt(interaction.fields.getTextInputValue('payroll_day'), 10) || 25));
      const luxuryTaxRate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('luxury_rate')) || 0));
      const bizSmall = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('biz_small')) || 0));
      const bizMedium = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('biz_medium')) || 0));
      const bizLarge = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('biz_large')) || 0));

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            'taxAndPayrollSettings.payrollDay': payrollDay,
            'taxAndPayrollSettings.luxuryTaxRate': luxuryTaxRate,
            'taxAndPayrollSettings.businessTaxRates': {
              small: bizSmall,
              medium: bizMedium,
              large: bizLarge,
            },
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตการตั้งค่าระบบภาษีและวันจ่ายเงินเดือนเรียบร้อยแล้ว!\n` +
          `• **วันจ่ายเงินเดือน:** ทุกวันที่ \`${payrollDay}\` ของเดือนในโรล\n` +
          `• **ภาษีสินค้าฟุ่มเฟือย:** \`${luxuryTaxRate}%\`\n` +
          `• **ภาษีธุรกิจ (วันที่ 30 ในโรล):** ขนาดเล็ก \`${bizSmall}%\` | ขนาดกลาง \`${bizMedium}%\` | ขนาดใหญ่ \`${bizLarge}%\``,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'lottery') {
      const ticketPrice = Math.max(1, parseInt(interaction.fields.getTextInputValue('ticket_price'), 10) || 50);
      const prizeAmount = Math.max(1, parseInt(interaction.fields.getTextInputValue('prize_amount'), 10) || 2000);

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            'lotterySettings.ticketPrice': ticketPrice,
            'lotterySettings.prizeAmount': prizeAmount,
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตการตั้งค่าระบบหวยเรียบร้อยแล้ว!\n` +
          `• ราคาซื้อใบลอตเตอรี่ต่อใบ: ${currencyIcon} \`${ticketPrice.toLocaleString()}\` ${currencyName}\n` +
          `• เงินรางวัลเมื่อถูกหวย: ${currencyIcon} **\`${prizeAmount.toLocaleString()}\`** ${currencyName}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'pet_general') {
      const defaultPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('default_price'), 10) || 500);
      const happyChance = Math.min(100, Math.max(0, parseInt(interaction.fields.getTextInputValue('happy_chance'), 10) || 40));

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            'petSettings.defaultPrice': defaultPrice,
            'petSettings.happyChance': happyChance,
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตการตั้งค่าระบบสัตว์เลี้ยงเรียบร้อยแล้ว!\n` +
          `• ราคาขายสัตว์เลี้ยงเริ่มต้น: ${currencyIcon} \`${defaultPrice.toLocaleString()}\` ${currencyName}\n` +
          `• โอกาสลูบหัวแล้วพอใจ (ใบ้เลข): \`${happyChance}%\``,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'pet_species') {
      const speciesKey = mode;
      const sp = PET_SPECIES.find((s) => s.key === speciesKey);
      const price = Math.max(0, parseInt(interaction.fields.getTextInputValue('species_price'), 10) || 0);
      const enabled = interaction.fields.getTextInputValue('species_enabled').trim() !== '0';

      const disabledList = new Set(config?.petSettings?.disabledSpecies || []);
      if (enabled) disabledList.delete(speciesKey);
      else disabledList.add(speciesKey);

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            [`petSettings.customPrices.${speciesKey}`]: price,
            'petSettings.disabledSpecies': Array.from(disabledList),
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตข้อมูล **${sp.icon} ${sp.name}** เรียบร้อยแล้ว!\n` +
          `• ราคาขาย: ${currencyIcon} \`${price.toLocaleString()}\` ${currencyName}\n` +
          `• สถานะ: ${enabled ? '🟢 เปิดวางขาย' : '🔴 ปิดวางขาย'}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'pet_msg' && mode === 'add') {
      const speech = interaction.fields.getTextInputValue('speech_text').trim();
      if (!speech) {
        return interaction.reply({ content: '❌ กรุณากรอกข้อความ', flags: [MessageFlags.Ephemeral] });
      }

      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $push: { 'petSettings.dialoguePool': speech } }
      );

      return interaction.reply({
        content: `✅ เพิ่มข้อความคำพูดสัตว์เลี้ยงลงในคลังสุ่มเรียบร้อยแล้ว:\n> *"${speech}"*`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'gamble') {
      const gameKey = mode;
      const meta = GAME_META[gameKey];
      const minBet = Math.max(1, parseInt(interaction.fields.getTextInputValue('min_bet'), 10) || 10);
      const winRate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('win_rate')) || 50));
      const payoutMultiplier = Math.max(1.1, parseFloat(interaction.fields.getTextInputValue('payout_mult')) || 2);

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            [`gambleSettings.${gameKey}`]: { minBet, winRate, payoutMultiplier },
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตการตั้งค่าเกม **${meta.icon} ${meta.name}** เรียบร้อยแล้ว!\n` +
          `• เงินเดิมพันขั้นต่ำ: \`${minBet.toLocaleString()}\` ${currencyName}\n` +
          `• โอกาสชนะ: \`${winRate}%\`\n` +
          `• ตัวคูณรางวัลเมื่อชนะ: \`${payoutMultiplier}x\``,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'clock') {
      const eraLabel = interaction.fields.getTextInputValue('era_label').trim();
      const timeStr = interaction.fields.getTextInputValue('time_str').trim();
      const speed = parseFloat(interaction.fields.getTextInputValue('time_speed'));

      const match = timeStr.match(/^(\d{1,2}):(\d{2})$/);
      if (!match) {
        return interaction.reply({
          content: '❌ รูปแบบเวลาไม่ถูกต้อง กรุณากรอกเป็น `ชั่วโมง:นาที` เช่น `08:30` หรือ `21:00`',
          flags: [MessageFlags.Ephemeral],
        });
      }
      const hours = Math.min(23, Math.max(0, parseInt(match[1], 10)));
      const minutes = Math.min(59, Math.max(0, parseInt(match[2], 10)));
      const validSpeed = isNaN(speed) || speed < 0 ? 1 : speed;

      const baseDate = new Date(Date.UTC(2026, 0, 1, hours, minutes, 0));
      const updatedCfg = await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            rpEraLabel: eraLabel,
            rpBaseTimestamp: baseDate.getTime(),
            rpRealUpdatedAt: Date.now(),
            rpTimeSpeed: validSpeed,
          },
        },
        { new: true }
      );

      return interaction.reply({
        content: `✅ ตั้งนาฬิกาเฉพาะของโรลเรียบร้อยแล้ว!\n${formatRoleplayClock(updatedCfg)}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'prof_info') {
      const charId = mode;
      const name = interaction.fields.getTextInputValue('char_name').trim();
      const race = interaction.fields.getTextInputValue('char_race').trim();
      const age = interaction.fields.getTextInputValue('char_age').trim();
      const job = interaction.fields.getTextInputValue('char_job').trim();
      const faction = interaction.fields.getTextInputValue('char_faction').trim();

      const char = await Character.findByIdAndUpdate(
        charId,
        { $set: { name, race, age, job, faction } },
        { new: true }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตข้อมูลโปรไฟล์ของ **${char.name}** เรียบร้อยแล้ว!\n` +
          `• **ชื่อ:** ${char.name} | **เผ่าพันธุ์:** ${char.race} | **อายุ:** ${char.age}\n` +
          `• **อาชีพ:** ${char.job} | **ฝ่าย:** ${char.faction}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'prof_stat') {
      const charId = mode;
      const hp = parseInt(interaction.fields.getTextInputValue('hp_val'), 10);
      const mp = parseInt(interaction.fields.getTextInputValue('mp_val'), 10);
      if (isNaN(hp) || isNaN(mp)) {
        return interaction.reply({ content: '❌ กรุณากรอกค่า HP และ MP เป็นตัวเลข', flags: [MessageFlags.Ephemeral] });
      }

      const char = await Character.findByIdAndUpdate(charId, { $set: { hp, mp } }, { new: true });
      return interaction.reply({
        content: `✅ อัปเดตสเตตัสของ **${char.name}** เรียบร้อยแล้ว (❤️ HP: \`${char.hp}\` | 💧 MP: \`${char.mp}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'prof_note') {
      const charId = mode;
      const note = interaction.fields.getTextInputValue('note_text').trim();
      const char = await Character.findByIdAndUpdate(charId, { $set: { note } }, { new: true });
      return interaction.reply({
        content: `✅ อัปเดตหมายเหตุของ **${char.name}** เรียบร้อยแล้ว:\n> ${char.note}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'item_stat') {
      const itemId = mode;
      const hpBonus = parseInt(interaction.fields.getTextInputValue('hp_bonus'), 10) || 0;
      const mpBonus = parseInt(interaction.fields.getTextInputValue('mp_bonus'), 10) || 0;

      const item = await ShopItem.findByIdAndUpdate(
        itemId,
        { $set: { hpBonus, mpBonus } },
        { new: true }
      );
      return interaction.reply({
        content: `✅ ตั้งค่าโบนัสสเตตัสให้ ${item.icon} **${item.name}** เรียบร้อยแล้ว (❤️ HP: \`${hpBonus >= 0 ? `+${hpBonus}` : hpBonus}\` | 💧 MP: \`${mpBonus >= 0 ? `+${mpBonus}` : mpBonus}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'money') {
      const targetUserId = param1;
      const amount = parseInt(interaction.fields.getTextInputValue('amount_input'), 10);
      if (isNaN(amount) || amount <= 0) {
        return interaction.reply({ content: '❌ กรุณากรอกจำนวนเงินเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      }

      const targetChar = await getActiveCharacter(guildId, targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${targetUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      if (mode === 'add') {
        const updatedWallet = await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $inc: { balance: amount }, $setOnInsert: { userId: targetUserId } },
          { upsert: true, new: true }
        );
        return interaction.reply({
          content: `✅ เพิ่มเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} ให้แก่ตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว (ยอดใหม่: \`${updatedWallet.balance.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (mode === 'remove') {
        const targetWallet = await CharacterWallet.findOne({ characterId: targetChar._id, guildId });
        const newBal = Math.max(0, (targetWallet?.balance || 0) - amount);
        await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $set: { balance: newBal }, $setOnInsert: { userId: targetUserId } },
          { upsert: true }
        );
        return interaction.reply({
          content: `✅ หักเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} จากตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว (คงเหลือ: \`${newBal.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }

    if (category === 'item') {
      if (mode === 'open_shop') {
        const itemId = param1;
        const rawStock = parseInt(interaction.fields.getTextInputValue('item_stock'), 10);
        if (isNaN(rawStock) || rawStock === 0 || rawStock < -1) {
          return interaction.reply({
            content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0 (หรือใส่ `-1` สำหรับไม่จำกัดจำนวน)',
            flags: [MessageFlags.Ephemeral],
          });
        }

        const updatedItem = await ShopItem.findByIdAndUpdate(
          itemId,
          { $set: { inShop: true, stock: rawStock } },
          { new: true }
        );
        const stockText = rawStock === -1 ? 'ไม่จำกัดจำนวน' : `${rawStock} ชิ้น`;
        return interaction.reply({
          content: `🟢 เปิดวางขาย ${updatedItem.icon} **${updatedItem.name}** ในร้านค้าเรียบร้อยแล้ว (จำนวน: **${stockText}**)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const name = interaction.fields.getTextInputValue('item_name').trim();
      const description = interaction.fields.getTextInputValue('item_desc').trim();
      const buyPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_buy_price'), 10) || 0);
      const sellPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_sell_price'), 10) || 0);
      const rawStock = parseInt(interaction.fields.getTextInputValue('item_stock'), 10);
      const stock = isNaN(rawStock) || rawStock < -1 ? -1 : rawStock;

      const shouldBeInShop = buyPrice > 0 && (stock === -1 || stock > 0);
      const stockText = stock === -1 ? 'ไม่จำกัดจำนวน' : `${stock} ชิ้น`;

      if (mode === 'create') {
        const newItem = await ShopItem.create({
          guildId,
          name,
          icon: '📦',
          description,
          buyPrice,
          sellPrice,
          stock,
          inShop: shouldBeInShop,
        });
        return interaction.reply({
          content:
            `✅ สร้างไอเท็มใหม่เรียบร้อยแล้ว!\n` +
            `📦 **${newItem.name}**\n` +
            `> ${newItem.description}\n` +
            `> ราคาซื้อ: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${sellPrice.toLocaleString()}\` ${currencyName}\n` +
            `> จำนวนในร้านค้า: **${shouldBeInShop ? stockText : 'ยังไม่วางขาย'}**`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (mode === 'edit') {
        const itemId = param1;
        const updatedItem = await ShopItem.findByIdAndUpdate(
          itemId,
          { $set: { name, icon: '📦', description, buyPrice, sellPrice, stock, inShop: shouldBeInShop } },
          { new: true }
        );
        return interaction.reply({
          content:
            `✅ อัปเดตข้อมูลไอเท็มเรียบร้อยแล้ว!\n` +
            `📦 **${updatedItem.name}**\n` +
            `> ${updatedItem.description}\n` +
            `> ราคาซื้อใหม่: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืนใหม่: \`${sellPrice.toLocaleString()}\` ${currencyName}\n` +
            `> จำนวนในร้านค้า: **${shouldBeInShop ? stockText : 'ปิดวางขาย'}**`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }

    if (category === 'inv') {
      const targetUserId = param1;
      const itemId = param2;
      const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
      if (isNaN(qty) || qty <= 0) {
        return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      }

      const targetChar = await getActiveCharacter(guildId, targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const item = await ShopItem.findById(itemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้ในระบบ', flags: [MessageFlags.Ephemeral] });

      let targetInv = await PlayerInventory.findOne({ characterId: targetChar._id, guildId });
      if (!targetInv) {
        targetInv = await PlayerInventory.create({
          characterId: targetChar._id,
          userId: targetUserId,
          guildId,
          items: [],
        });
      }

      const existingIdx = targetInv.items.findIndex((e) => e.itemId.toString() === itemId);

      if (mode === 'give') {
        if (existingIdx >= 0) targetInv.items[existingIdx].quantity += qty;
        else targetInv.items.push({ itemId, quantity: qty });
        await targetInv.save();

        return interaction.reply({
          content: `🎁 เสก ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น ให้แก่ตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('สตาฟ')
    .setDescription('เปิดแผงควบคุมสำหรับสตาฟ (จัดการระบบทั้งหมดในเซิร์ฟเวอร์)'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า กรุณาพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    if (!isStaff) {
      return interaction.reply({
        content: '🚫 เฉพาะผู้ที่มี **ยศสตาฟ** เท่านั้นที่ใช้งานคำสั่งนี้ได้',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildStaffPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};