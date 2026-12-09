import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

export default {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('[เฉพาะแอดมิน] ตั้งค่ายศสตาฟและสกุลเงินประจำเซิร์ฟเวอร์')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption((opt) =>
      opt.setName('staff_role').setDescription('เลือกยศสตาฟของเซิร์ฟเวอร์นี้').setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('currency_name').setDescription('ชื่อสกุลเงิน (เช่น เหรียญทอง, Gold, G)')
    )
    .addStringOption((opt) =>
      opt.setName('currency_icon').setDescription('อีโมจิสกุลเงิน (เช่น 🪙, 💎)')
    ),

  async execute(interaction) {
    const staffRole = interaction.options.getRole('staff_role');
    const currencyName = interaction.options.getString('currency_name') || 'เหรียญทอง';
    const currencyIcon = interaction.options.getString('currency_icon') || '🪙';

    await GuildConfig.findOneAndUpdate(
      { guildId: interaction.guild.id },
      {
        staffRoleId: staffRole.id,
        currencyName,
        currencyIcon,
      },
      { upsert: true, new: true }
    );

    return interaction.reply({
      content:
        `✅ **ตั้งค่าเซิร์ฟเวอร์เรียบร้อย!**\n` +
        `• **ยศสตาฟ:** ${staffRole}\n` +
        `• **สกุลเงิน:** ${currencyIcon} ${currencyName}`,
      flags: [MessageFlags.Ephemeral],
    });
  },
};