import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

export default {
  data: new SlashCommandBuilder()
    .setName('ตั้งค่า')
    .setDescription('ตั้งค่ายศสตาฟ ยศผู้เล่น ยศโทรศัพท์ ห้องอนุมัติ ห้องแชท และสกุลเงิน (เฉพาะแอดมิน)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption((opt) =>
      opt.setName('ยศสตาฟ').setDescription('เลือกยศของสตาฟ/ทีมงาน').setRequired(true)
    )
    .addRoleOption((opt) =>
      opt.setName('ยศผู้เล่น').setDescription('เลือกยศของผู้เล่นโรลเพลย์').setRequired(true)
    )
    .addChannelOption((opt) =>
      opt
        .setName('ห้องอนุมัติตัวละคร')
        .setDescription('เลือกห้องสำหรับส่งคำขออนุมัติตัวละคร')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true)
    )
    .addRoleOption((opt) =>
      opt.setName('ยศโทรศัพท์').setDescription('เลือกยศสำหรับผู้เล่นที่มีโทรศัพท์ (ส่ง/รับข้อความข้ามห้องได้)').setRequired(false)
    )
    .addChannelOption((opt) =>
      opt
        .setName('ห้องแจ้งเตือนแชท')
        .setDescription('เลือกห้องแยกสำหรับบอทส่งบันทึกข้อความทางโทรศัพท์ (ไม่รวมกับห้องอนุมัติ)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt.setName('ชื่อสกุลเงิน').setDescription('เช่น เหรียญทอง, เยน, ดอลลาร์').setRequired(false)
    )
    .addStringOption((opt) =>
      opt.setName('ไอคอนเงิน').setDescription('เช่น 🪙, 💴, 💵').setRequired(false)
    ),

  async execute(interaction) {
    const staffRole = interaction.options.getRole('ยศสตาฟ');
    const playerRole = interaction.options.getRole('ยศผู้เล่น');
    const approvalChannel = interaction.options.getChannel('ห้องอนุมัติตัวละคร');
    const phoneRole = interaction.options.getRole('ยศโทรศัพท์');
    const phoneLogChannel = interaction.options.getChannel('ห้องแจ้งเตือนแชท');
    const currencyName = interaction.options.getString('ชื่อสกุลเงิน') || 'เหรียญทอง';
    const currencyIcon = interaction.options.getString('ไอคอนเงิน') || '🪙';

    const updateFields = {
      staffRoleId: staffRole.id,
      playerRoleId: playerRole.id,
      approvalChannelId: approvalChannel.id,
      currencyName,
      currencyIcon,
    };
    if (phoneRole) updateFields.phoneRoleId = phoneRole.id;
    if (phoneLogChannel) updateFields.phoneLogChannelId = phoneLogChannel.id;

    const saved = await GuildConfig.findOneAndUpdate(
      { guildId: interaction.guild.id },
      { $set: updateFields },
      { upsert: true, new: true }
    );

    const phoneText = saved.phoneRoleId ? `<@&${saved.phoneRoleId}>` : '*ยังไม่ได้กำหนด*';
    const phoneLogText = saved.phoneLogChannelId
      ? `<#${saved.phoneLogChannelId}>`
      : '*ยังไม่ได้ตั้งแยก (ใช้ห้องอนุมัติชั่วคราว)*';

    await interaction.reply({
      content:
        `✅ **บันทึกการตั้งค่าระบบเรียบร้อยแล้ว!**\n` +
        `• **ยศสตาฟ:** <@&${staffRole.id}>\n` +
        `• **ยศผู้เล่น:** <@&${playerRole.id}>\n` +
        `• **ยศโทรศัพท์:** ${phoneText}\n` +
        `• **ห้องอนุมัติตัวละคร:** <#${approvalChannel.id}>\n` +
        `• **ห้องแจ้งเตือนแชทโทรศัพท์:** ${phoneLogText}\n` +
        `• **สกุลเงิน:** ${currencyIcon} **${currencyName}**`,
      flags: [MessageFlags.Ephemeral],
    });
  },
};