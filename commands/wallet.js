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

export async function buildMoneyPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  let wallet = await CharacterWallet.findOne({ userId, guildId });
  if (!wallet) {
    wallet = await CharacterWallet.create({ userId, guildId, balance: 0 });
  }

  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  const container = new ContainerBuilder()
    .setAccentColor(isStaff ? 0xf59e0b : 0x3b82f6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### ${currencyIcon} กระเป๋าเงินของ ${interaction.member.displayName}\n` +
          `💰 **ยอดคงเหลือ:** \`${wallet.balance.toLocaleString()}\` ${currencyName}\n` +
          `-# สถานะ: ${isStaff ? '🛡️ สตาฟ (เข้าถึงเมนูจัดการได้)' : '🎭 ผู้เล่นโรลเพลย์'}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('eco_select_target')
          .setPlaceholder('เลือกชื่อตัวละครเป้าหมาย (สำหรับโอนเงิน / จัดการยอด)')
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
            .setLabel('📜 ดูยอดเงินทุกคน')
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
    .setDescription('เปิดหน้าต่างกระเป๋าเงินและเมนูจัดการการเงิน'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์คำสั่ง `/setup` เพื่อเลือกยศสตาฟและยศผู้เล่นก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

    if (!isStaff && !isPlayer) {
      return interaction.reply({
        content: `🚫 เฉพาะผู้ที่มี **ยศสำหรับผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานกระเป๋าเงินได้`,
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