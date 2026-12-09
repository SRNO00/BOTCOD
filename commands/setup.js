import { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

export default {
  data: new SlashCommandBuilder()
    .setName('ตั้งค่า')
    .setDescription('ตั้งค่ายศสตาฟ ยศผู้เล่น ยศโทรศัพท์ ห้องอนุมัติตัวละคร และสกุลเงิน (เฉพาะแอดมิน)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption((opt) =>
      opt.setName('ยศสตาฟ').setDescription('เลือกยศของสตาฟ/ทีมงาน').setRequired(true)
    )
    .addRoleOption((opt) =>
      opt.setName('ยศผู้เล่น').setDescription('เลือกยศของผู้เล่นโรลเพลย์').setRequired(true)
    )
    .addChannelOption((opt) =>
      opt.setName('ห้องอนุมัติตัวละคร').setDescription('เลือกห้องสำหรับส่งคำขออนุมัติตัวละคร').setRequired(true)
    )
    .addRoleOption((opt) =>
      opt.setName('ยศโทรศัพท์').setDescription('เลือกยศสำหรับผู้เล่นที่มีโทรศัพท์ (ใช้คำสั่ง /แชท ข้ามห้องได้)').setRequired(false)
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
    const currencyName = interaction.options.getString('ชื่อสกุลเงิน') || 'เหรียญทอง';
    const currencyIcon = interaction.options.getString('ไอคอนเงิน') || '🪙';

    const updateFields = {
      staffRoleId: staffRole.id,
      playerRoleId: playerRole.id,
      approvalChannelId: approvalChannel.id,
      currencyName,
      currencyIcon,
    };
    if (phoneRole) {
      updateFields.phoneRoleId = phoneRole.id;
    }

    const saved = await GuildConfig.findOneAndUpdate(
      { guildId: interaction.guild.id },
      { $set: updateFields },
      { upsert: true, new: true }
    );

    const phoneText = saved.phoneRoleId ? `<@&${saved.phoneRoleId}>` : '*ยังไม่ได้กำหนด (ตั้งค่าเพิ่มได้ตลอด)*';

    await interaction.reply({
      content:
        `✅ **บันทึกการตั้งค่าระบบเรียบร้อยแล้ว!**\n` +
        `• **ยศสตาฟ:** <@&${staffRole.id}>\n` +
        `• **ยศผู้เล่น:** <@&${playerRole.id}>\n` +
        `• **ยศโทรศัพท์:** ${phoneText}\n` +
        `• **ห้องอนุมัติตัวละคร:** <#${approvalChannel.id}>\n` +
        `• **สกุลเงิน:** ${currencyIcon} **${currencyName}**`,
      flags: [MessageFlags.Ephemeral],
    });
  },
};