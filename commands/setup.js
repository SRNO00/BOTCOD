import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

export default {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('ตั้งค่าระบบการเงินและทะเบียนตัวละครประจำเซิร์ฟเวอร์ (เฉพาะแอดมิน)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption((option) =>
      option
        .setName('staff_role')
        .setDescription('เลือกยศสตาฟที่มีสิทธิ์อนุมัติตัวละครและจัดการเงิน/ไอเท็ม')
        .setRequired(true)
    )
    .addRoleOption((option) =>
      option
        .setName('player_role')
        .setDescription('เลือกยศผู้เล่นที่มีสิทธิ์ใช้งานระบบโรลเพลย์')
        .setRequired(true)
    )
    .addChannelOption((option) =>
      option
        .setName('approval_channel')
        .setDescription('เลือกห้องแชทสำหรับส่งคำขออนุมัติตัวละครให้สตาฟกดยืนยัน')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('currency_name')
        .setDescription('ชื่อสกุลเงิน (เช่น เหรียญทอง, โซล, เครดิต)')
        .setRequired(false)
    )
    .addStringOption((option) =>
      option
        .setName('currency_icon')
        .setDescription('อิโมจิสกุลเงิน (เช่น 🪙, 💎, 💰)')
        .setRequired(false)
    ),

  async execute(interaction) {
    const staffRole = interaction.options.getRole('staff_role');
    const playerRole = interaction.options.getRole('player_role');
    const approvalChannel = interaction.options.getChannel('approval_channel');
    const currencyName = interaction.options.getString('currency_name') || 'เหรียญทอง';
    const currencyIcon = interaction.options.getString('currency_icon') || '🪙';

    await GuildConfig.findOneAndUpdate(
      { guildId: interaction.guild.id },
      {
        staffRoleId: staffRole.id,
        playerRoleId: playerRole.id,
        approvalChannelId: approvalChannel.id,
        currencyName,
        currencyIcon,
      },
      { upsert: true, new: true }
    );

    await interaction.reply({
      content:
        `✅ **ตั้งค่าระบบเรียบร้อย!**\n` +
        `🛡️ **ยศสตาฟ:** <@&${staffRole.id}>\n` +
        `🎭 **ยศผู้เล่น:** <@&${playerRole.id}>\n` +
        `📋 **ห้องอนุมัติตัวละคร:** <#${approvalChannel.id}>\n` +
        `💰 **สกุลเงิน:** ${currencyIcon} ${currencyName}`,
      flags: [MessageFlags.Ephemeral],
    });
  },
};