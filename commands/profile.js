import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import PlayerInventory from '../models/PlayerInventory.js';
import { getActiveCharacter } from './char.js';

const profileSelectedItem = new Map();

// ฟังก์ชันคำนวณเวลาปัจจุบันของโลกโรลเพลย์
export function formatRoleplayClock(config) {
  if (!config || !config.rpBaseTimestamp) {
    return '⏳ ยังไม่ได้ตั้งค่านาฬิกาโรล';
  }
  const realElapsed = Date.now() - (config.rpRealUpdatedAt || Date.now());
  const speed = typeof config.rpTimeSpeed === 'number' ? config.rpTimeSpeed : 1;
  const currentRpMs = config.rpBaseTimestamp + realElapsed * speed;

  const d = new Date(currentRpMs);
  const pad = (n) => String(n).padStart(2, '0');
  const timeStr = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const dateStr = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const speedText = speed === 0 ? '⏸️ หยุดเวลา' : `⚡ ความเร็ว ${speed}x`;

  return `🕰️ **${config.rpEraLabel || dateStr}** | เวลา **\`${timeStr}\`** น. *(${speedText})*`;
}

export async function buildProfilePanel(interaction, targetCharacter = null, isStaffInspect = false) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });

  const char = targetCharacter || (await getActiveCharacter(guildId, userId));
  const clockText = formatRoleplayClock(config);

  const profileBody =
    `### 🕰️ นาฬิกา\n` +
    `${clockText}\n\n` +
    `### 🪪 โปรไฟล์ตัวละคร: ${char.name}\n` +
    `• **ชื่อ:** ${char.name}\n` +
    `• **เผ่าพันธุ์:** ${char.race || 'ไม่ระบุ'}\n` +
    `• **อายุ:** ${char.age || 'ไม่ระบุ'}\n` +
    `• **อาชีพ:** ${char.job || 'ไม่ระบุ'}\n` +
    `• **ฝ่าย:** ${char.faction || 'ไม่ระบุ'}\n\n` +
    `**สเตตัส :**\n` +
    `❤️ **HP :** \`${(char.hp ?? 100).toLocaleString()}\`\n` +
    `💧 **MP :** \`${(char.mp ?? 50).toLocaleString()}\`\n\n` +
    `**หมายเหตุ :**\n` +
    `> ${char.note || 'ไม่มีหมายเหตุ'}`;

  const container = new ContainerBuilder()
    .setAccentColor(isStaffInspect ? 0xf59e0b : 0x06b6d4)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(profileBody));

  // หากเป็นหน้าต่างของเจ้าของตัวละคร ให้แสดงเมนูเลือกใช้ไอเท็มเพิ่มสเตตัสได้ทันที
  if (!isStaffInspect) {
    const inv = await PlayerInventory.findOne({ characterId: char._id, guildId }).populate('items.itemId');
    const usableItems = (inv?.items || []).filter(
      (e) => e.itemId && e.quantity > 0 && ((e.itemId.hpBonus || 0) !== 0 || (e.itemId.mpBonus || 0) !== 0)
    );

    const selectedId = profileSelectedItem.get(userId);
    const validSelected = usableItems.find((e) => e.itemId._id.toString() === selectedId);
    if (!validSelected) profileSelectedItem.delete(userId);

    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

    if (usableItems.length > 0) {
      const select = new StringSelectMenuBuilder()
        .setCustomId('profile_select_item')
        .setPlaceholder('เลือกไอเท็มเพิ่มสเตตัสในกระเป๋า...')
        .addOptions(
          usableItems.slice(0, 25).map((e) => {
            const it = e.itemId;
            const bonusParts = [];
            if (it.hpBonus) bonusParts.push(`HP ${it.hpBonus > 0 ? '+' : ''}${it.hpBonus}`);
            if (it.mpBonus) bonusParts.push(`MP ${it.mpBonus > 0 ? '+' : ''}${it.mpBonus}`);
            return {
              label: `${it.icon || '🧪'} ${it.name} (x${e.quantity}) [${bonusParts.join(', ')}]`.slice(0, 100),
              description: (it.description || 'ไอเท็มเพิ่มสเตตัส').slice(0, 100),
              value: it._id.toString(),
              default: it._id.toString() === selectedId,
            };
          })
        );
      container.addActionRowComponents(new ActionRowBuilder().addComponents(select));
    }

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('profile_btn_refresh')
          .setLabel('🔄 รีเฟรชเวลาและสเตตัส')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('profile_btn_use_item')
          .setLabel('🧪 กดใช้ไอเท็มเพิ่มสเตตัส')
          .setStyle(ButtonStyle.Success)
          .setDisabled(!validSelected)
      )
    );
  }

  return container;
}

export async function handleProfileInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  if (interaction.isStringSelectMenu() && interaction.customId === 'profile_select_item') {
    profileSelectedItem.set(userId, interaction.values[0]);
    const container = await buildProfilePanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'profile_btn_refresh') {
      const container = await buildProfilePanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'profile_btn_use_item') {
      const itemId = profileSelectedItem.get(userId);
      if (!itemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มเพิ่มสเตตัสก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`profile_modal:use:${itemId}`)
        .setTitle('🧪 ระบุจำนวนไอเท็มที่จะใช้')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('qty_input')
              .setLabel('จำนวนชิ้น (ตัวเลขเท่านั้น)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 1')
              .setValue('1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('profile_modal:use:')) {
    const itemId = interaction.customId.replace('profile_modal:use:', '');
    const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
    if (isNaN(qty) || qty <= 0) {
      return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
    }

    const activeChar = await getActiveCharacter(guildId, userId);
    if (!activeChar) {
      return interaction.reply({ content: '⚠️ ไม่พบตัวละครที่กำลังใช้งาน', flags: [MessageFlags.Ephemeral] });
    }

    const inv = await PlayerInventory.findOne({ characterId: activeChar._id, guildId }).populate('items.itemId');
    const entryIdx = inv?.items.findIndex((e) => e.itemId && e.itemId._id.toString() === itemId) ?? -1;

    if (entryIdx < 0 || inv.items[entryIdx].quantity < qty) {
      return interaction.reply({ content: '❌ จำนวนไอเท็มในกระเป๋าไม่เพียงพอ', flags: [MessageFlags.Ephemeral] });
    }

    const item = inv.items[entryIdx].itemId;
    const hpGain = (item.hpBonus || 0) * qty;
    const mpGain = (item.mpBonus || 0) * qty;

    // หักไอเท็มออกจากกระเป๋า
    inv.items[entryIdx].quantity -= qty;
    if (inv.items[entryIdx].quantity <= 0) {
      inv.items.splice(entryIdx, 1);
      profileSelectedItem.delete(userId);
    }
    await inv.save();

    // เพิ่มสเตตัสให้ตัวละคร
    activeChar.hp = (activeChar.hp ?? 100) + hpGain;
    activeChar.mp = (activeChar.mp ?? 50) + mpGain;
    await activeChar.save();

    const statSummary = [];
    if (hpGain !== 0) statSummary.push(`❤️ HP ${hpGain > 0 ? `+${hpGain}` : hpGain} (รวม \`${activeChar.hp}\`)`);
    if (mpGain !== 0) statSummary.push(`💧 MP ${mpGain > 0 ? `+${mpGain}` : mpGain} (รวม \`${activeChar.mp}\`)`);

    return interaction.reply({
      content:
        `✨ **${activeChar.name}** (<@${userId}>) ใช้ไอเท็ม ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น!\n` +
        `📈 ผลลัพธ์สเตตัส: ${statSummary.join(' | ')}`,
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('โปรไฟล์')
    .setDescription('ดูนาฬิกาเฉพาะของโรล โปรไฟล์ตัวละคร และค่าสเตตัส'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

    if (!isStaff && !isPlayer) {
      return interaction.reply({
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาพิมพ์คำสั่ง **`/ตัวละคร`** เพื่อลงทะเบียนและรอสตาฟอนุมัติก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildProfilePanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};