import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  UserSelectMenuBuilder,
  MessageFlags,
  SeparatorSpacingSize,
} from 'discord.js';
import CharacterWallet from '../models/CharacterWallet.js';
import GuildConfig from '../models/GuildConfig.js';

// ฟังก์ชันสร้างหน้าต่าง UI กระเป๋าเงิน (ใช้ร่วมกันทั้งตอนเปิดครั้งแรกและตอนกดปุ่มอัปเดต)
export async function buildMoneyPanel(interaction) {
  const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  let wallet = await CharacterWallet.findOne({
    userId: interaction.user.id,
    guildId: interaction.guild.id,
  });

  if (!wallet) {
    wallet = await CharacterWallet.create({
      userId: interaction.user.id,
      guildId: interaction.guild.id,
      balance: 0,
    });
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xd4af37) // แถบสีทองด้านซ้าย
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## 💰 กระเป๋าเงินของ ${interaction.user.displayName}\n` +
        `${currencyIcon} **ยอดคงเหลือ:** \`${wallet.balance.toLocaleString()}\` ${currencyName}\n` +
        `-# สถานะ: ${isStaff ? '🛡️ สตาฟ (เข้าถึงเมนูจัดการได้)' : '🎭 ผู้เล่นโรลเพลย์'}`
      )
    )
    .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
    // เมนูเลือกตัวละครเป้าหมาย
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('eco_select_target')
          .setPlaceholder('เลือกตัวละครผู้รับเงิน / เป้าหมาย...')
          .setMinValues(1)
          .setMaxValues(1)
      )
    )
    // ปุ่มกดสำหรับลูกโรลทุกคน
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('eco_btn_refresh')
          .setLabel('รีเฟรชยอดเงิน')
          .setEmoji('🔄')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('eco_btn_transfer')
          .setLabel('โอนเงินให้ผู้ที่เลือก')
          .setEmoji('💸')
          .setStyle(ButtonStyle.Success)
      )
    );

  // เพิ่มแผงปุ่มกดเฉพาะสตาฟอัตโนมัติ
  if (isStaff) {
    container
      .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent('-# 🛡️ **แผงควบคุมสำหรับสตาฟ**'))
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('eco_staff_view_all')
            .setLabel('ดูยอดเงินทุกคน')
            .setEmoji('📜')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('eco_staff_add')
            .setLabel('เพิ่มเงิน')
            .setEmoji('➕')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId('eco_staff_remove')
            .setLabel('ลบเงิน')
            .setEmoji('➖')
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
    if (!config || !config.staffRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่าระบบ กรุณาให้แอดมินพิมพ์คำสั่ง `/setup` ก่อนครับ',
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