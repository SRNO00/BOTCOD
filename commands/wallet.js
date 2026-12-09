import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  UserSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { getActiveCharacter } from './char.js';

export async function buildMoneyPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  const activeChar = await getActiveCharacter(guildId, userId);

  let wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  if (!wallet) {
    wallet = await CharacterWallet.create({
      characterId: activeChar._id,
      userId,
      guildId,
      balance: 0,
    });
  }

  const container = new ContainerBuilder()
    .setAccentColor(isStaff ? 0xf59e0b : 0x3b82f6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### ${currencyIcon} กระเป๋าเงินของตัวละคร: ${activeChar.name}\n` +
          `💰 **ยอดคงเหลือ:** \`${wallet.balance.toLocaleString()}\` ${currencyName}\n` +
          `-# ผู้เล่น: ${interaction.member.displayName} | สถานะ: ${isStaff ? '🛡️ สตาฟ' : '🎭 ผู้เล่นโรลเพลย์'}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('eco_select_target')
          .setPlaceholder('เลือกผู้เล่นเป้าหมาย (ระบบจะโอนเข้าตัวละครที่อีกฝ่ายกำลังเล่นอยู่)')
          .setMinValues(1)
          .setMaxValues(1)
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('eco_btn_refresh')
          .setLabel('🔄 รีเฟรชยอดเงิน')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('eco_btn_transfer')
          .setLabel('💸 โอนเงินให้ผู้ที่เลือก')
          .setStyle(ButtonStyle.Success)
      )
    );

  if (isStaff) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`-# 🛠️ แผงควบคุมสำหรับสตาฟ`)
      )
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('eco_staff_view_all')
            .setLabel('📜 ดูยอดเงินทุกตัวละคร')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('eco_staff_add')
            .setLabel('➕ เพิ่มเงิน')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId('eco_staff_remove')
            .setLabel('➖ ลบเงิน')
            .setStyle(ButtonStyle.Danger)
        )
      );
  }

  return container;
}

export default {
  data: new SlashCommandBuilder()
    .setName('wallet')
    .setDescription('เปิดหน้าต่างกระเป๋าเงินของตัวละครปัจจุบัน'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/setup` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

    if (!isStaff && !isPlayer) {
      return interaction.reply({
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานกระเป๋าเงินได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาพิมพ์คำสั่ง **`/char`** เพื่อลงทะเบียนและรอสตาฟอนุมัติก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildMoneyPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};