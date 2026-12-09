import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

export default {
  data: new SlashCommandBuilder()
    .setName('ตั้งค่า')
    .setDescription('ตั้งค่าระบบการเงินและทะเบียนตัวละครประจำเซิร์ฟเวอร์ (เฉพาะแอดมิน)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption((option) =>
      option
        .setName('ยศสตาฟ')
        .setDescription('เลือกยศสตาฟที่มีสิทธิ์ใช้คำสั่ง /สตาฟ และอนุมัติตัวละคร')
        .setRequired(true)
    )
    .addRoleOption((option) =>
      option
        .setName('ยศผู้เล่น')
        .setDescription('เลือกยศผู้เล่นที่มีสิทธิ์ใช้งานระบบโรลเพลย์')
        .setRequired(true)
    )
    .addChannelOption((option) =>
      option
        .setName('ห้องอนุมัติ')
        .setDescription('เลือกห้องแชทสำหรับส่งคำขออนุมัติตัวละครให้สตาฟกดยืนยัน')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('ชื่อสกุลเงิน')
        .setDescription('ชื่อสกุลเงิน (เช่น เหรียญทอง, โซล, เครดิต)')
        .setRequired(false)
    )
    .addStringOption((option) =>
      option
        .setName('ไอคอนเงิน')
        .setDescription('อิโมจิสกุลเงิน (เช่น 🪙, 💎, 💰)')
        .setRequired(false)
    ),

  async execute(interaction) {
    const staffRole = interaction.options.getRole('ยศสตาฟ');
    const playerRole = interaction.options.getRole('ยศผู้เล่น');
    const approvalChannel = interaction.options.getChannel('ห้องอนุมัติ');
    const currencyName = interaction.options.getString('ชื่อสกุลเงิน') || 'เหรียญทอง';
    const currencyIcon = interaction.options.getString('ไอคอนเงิน') || '🪙';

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