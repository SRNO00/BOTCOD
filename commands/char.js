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
  EmbedBuilder,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import Character from '../models/Character.js';
import CharacterWallet from '../models/CharacterWallet.js';
import PlayerInventory from '../models/PlayerInventory.js';

// ดึงเฉพาะตัวละครที่ผ่านการอนุมัติแล้วและกำลังใช้งานอยู่
export async function getActiveCharacter(guildId, userId) {
  let active = await Character.findOne({ guildId, userId, status: 'approved', isActive: true });
  if (!active) {
    active = await Character.findOne({ guildId, userId, status: 'approved' });
    if (active) {
      active.isActive = true;
      await active.save();
    }
  }
  return active;
}

export async function buildCharPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
  const chars = await Character.find({ guildId, userId });
  const approvedChars = chars.filter((c) => c.status === 'approved');
  const activeChar = await getActiveCharacter(guildId, userId);

  const listText = chars.length
    ? chars
        .map((c) => {
          let badge = '⚪';
          if (c.status === 'pending') badge = '⏳ **[รอสตาฟอนุมัติ]**';
          else if (c.isActive) badge = '🟢 **[กำลังเล่น]**';
          return `${badge} **${c.name}**\n> *${c.bio}*`;
        })
        .join('\n\n')
    : '*คุณยังไม่มีตัวละครที่ลงทะเบียนไว้ กดปุ่ม **➕ ลงทะเบียนตัวละครใหม่** ด้านล่างเพื่อส่งคำขอ*';

  const container = new ContainerBuilder()
    .setAccentColor(0x8b5cf6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🎭 ทะเบียนตัวละครของ ${interaction.member.displayName}\n` +
          `ตัวละครที่อนุมัติแล้ว: \`${approvedChars.length}\` ตัว | ทั้งหมด: \`${chars.length}\` ตัว\n\n` +
          `${listText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  // Dropdown สลับตัวละคร (แสดงเฉพาะตัวละครที่อนุมัติแล้ว)
  if (approvedChars.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('char_select_switch')
      .setPlaceholder('เลือกตัวละครที่อนุมัติแล้วเพื่อสลับมาเล่น...')
      .addOptions(
        approvedChars.slice(0, 25).map((c) => ({
          label: `${c.name}${c.isActive ? ' (กำลังเล่นอยู่)' : ''}`,
          description: c.bio.slice(0, 80),
          value: c._id.toString(),
          emoji: c.isActive ? '🟢' : '👤',
          default: c.isActive,
        }))
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(select));
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('char_btn_create')
        .setLabel('➕ ลงทะเบียนตัวละครใหม่')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('char_btn_edit')
        .setLabel('✏️ แก้ไขตัวละครปัจจุบัน')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!activeChar),
      new ButtonBuilder()
        .setCustomId('char_btn_delete')
        .setLabel('🗑️ ลบตัวละครปัจจุบัน')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!activeChar)
    )
  );

  if (isStaff) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('char_staff_list')
            .setLabel('📜 [สตาฟ] ดูรายชื่อตัวละครที่อนุมัติแล้วทั้งหมด')
            .setStyle(ButtonStyle.Secondary)
        )
      );
  }

  return container;
}

export async function handleCharInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  // 1. สลับตัวละครที่เล่นอยู่
  if (interaction.isStringSelectMenu() && interaction.customId === 'char_select_switch') {
    const targetCharId = interaction.values[0];
    await Character.updateMany({ guildId, userId }, { $set: { isActive: false } });
    await Character.findByIdAndUpdate(targetCharId, { $set: { isActive: true } });

    const container = await buildCharPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // 2. กดปุ่มต่างๆ
  if (interaction.isButton()) {
    // สตาฟกดอนุมัติตัวละคร
    if (interaction.customId.startsWith('char_approve_')) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่กดอนุมัติได้', flags: [MessageFlags.Ephemeral] });

      const charId = interaction.customId.replace('char_approve_', '');
      const char = await Character.findById(charId);
      if (!char) {
        return interaction.reply({ content: '⚠️ ไม่พบข้อมูลคำขอตัวละครนี้แล้ว (อาจถูกปฏิเสธไปแล้ว)', flags: [MessageFlags.Ephemeral] });
      }
      if (char.status === 'approved') {
        return interaction.reply({ content: 'ℹ️ ตัวละครนี้ได้รับการอนุมัติไปแล้ว', flags: [MessageFlags.Ephemeral] });
      }

      // ตั้งตัวละครที่เพิ่งอนุมัติเป็นตัวละคร Active ให้ผู้เล่น
      await Character.updateMany({ guildId, userId: char.userId }, { $set: { isActive: false } });
      char.status = 'approved';
      char.isActive = true;
      await char.save();

      // สร้างกระเป๋าเงินและกระเป๋าไอเท็มเริ่มต้นให้ตัวละคร
      await CharacterWallet.findOneAndUpdate(
        { characterId: char._id, guildId },
        { $setOnInsert: { userId: char.userId, balance: 0 } },
        { upsert: true }
      );
      await PlayerInventory.findOneAndUpdate(
        { characterId: char._id, guildId },
        { $setOnInsert: { userId: char.userId, items: [] } },
        { upsert: true }
      );

      const approvedEmbed = new EmbedBuilder()
        .setColor(0x10b981)
        .setTitle('✅ อนุมัติการลงทะเบียนตัวละครแล้ว')
        .addFields(
          { name: 'ชื่อตัวละคร', value: char.name, inline: true },
          { name: 'ผู้เล่น', value: `<@${char.userId}>`, inline: true },
          { name: 'ผู้อนุมัติ', value: `<@${userId}>`, inline: true },
          { name: 'ประวัติ / ข้อมูลตัวละคร', value: char.bio }
        )
        .setTimestamp();

      await interaction.update({ embeds: [approvedEmbed], components: [] });
      await interaction.followUp({
        content: `🎉 <@${char.userId}> ตัวละคร **${char.name}** ของคุณได้รับการอนุมัติจากสตาฟแล้ว! สามารถใช้คำสั่ง \`/wallet\`, \`/bag\` และ \`/shop\` ได้ทันที`,
      });
      return;
    }

    // สตาฟกดปฏิเสธตัวละคร
    if (interaction.customId.startsWith('char_reject_')) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่กดปฏิเสธได้', flags: [MessageFlags.Ephemeral] });

      const charId = interaction.customId.replace('char_reject_', '');
      const char = await Character.findByIdAndDelete(charId);
      if (!char) {
        return interaction.reply({ content: '⚠️ ไม่พบข้อมูลคำขอตัวละครนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      }

      const rejectedEmbed = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('❌ ปฏิเสธการลงทะเบียนตัวละคร')
        .addFields(
          { name: 'ชื่อตัวละคร', value: char.name, inline: true },
          { name: 'ผู้เล่น', value: `<@${char.userId}>`, inline: true },
          { name: 'ผู้ดำเนินการ', value: `<@${userId}>`, inline: true },
          { name: 'ประวัติ / ข้อมูลตัวละคร', value: char.bio }
        )
        .setTimestamp();

      await interaction.update({ embeds: [rejectedEmbed], components: [] });
      await interaction.followUp({
        content: `⚠️ <@${char.userId}> คำขอลงทะเบียนตัวละคร **${char.name}** ไม่ผ่านการอนุมัติ กรุณาแก้ไขข้อมูลและส่งคำขอใหม่ใน \`/char\``,
      });
      return;
    }

    // ลงทะเบียนตัวละครใหม่
    if (interaction.customId === 'char_btn_create') {
      const modal = new ModalBuilder()
        .setCustomId('char_modal_create')
        .setTitle('➕ ลงทะเบียนตัวละครใหม่')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_name')
              .setLabel('ชื่อตัวละคร')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น อาเธอร์ เพนดราก้อน')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_bio')
              .setLabel('สังกัด / เผ่าพันธุ์ / ประวัติย่อ')
              .setStyle(TextInputStyle.Paragraph)
              .setPlaceholder('เช่น อัศวินฝึกหัดแห่งอาณาจักรเหนือ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    // แก้ไขตัวละครปัจจุบัน
    if (interaction.customId === 'char_btn_edit') {
      const activeChar = await getActiveCharacter(guildId, userId);
      if (!activeChar) {
        return interaction.reply({ content: '⚠️ ไม่พบตัวละครที่กำลังใช้งาน', flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`char_modal_edit_${activeChar._id}`)
        .setTitle('✏️ แก้ไขข้อมูลตัวละคร')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_name')
              .setLabel('ชื่อตัวละคร')
              .setStyle(TextInputStyle.Short)
              .setValue(activeChar.name)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_bio')
              .setLabel('สังกัด / เผ่าพันธุ์ / ประวัติย่อ')
              .setStyle(TextInputStyle.Paragraph)
              .setValue(activeChar.bio)
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    // ลบตัวละครปัจจุบัน
    if (interaction.customId === 'char_btn_delete') {
      const activeChar = await getActiveCharacter(guildId, userId);
      if (!activeChar) {
        return interaction.reply({ content: '⚠️ ไม่พบตัวละครที่กำลังใช้งาน', flags: [MessageFlags.Ephemeral] });
      }

      await CharacterWallet.deleteOne({ characterId: activeChar._id, guildId });
      await PlayerInventory.deleteOne({ characterId: activeChar._id, guildId });
      await Character.findByIdAndDelete(activeChar._id);

      await getActiveCharacter(guildId, userId);

      const container = await buildCharPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // สตาฟดูรายชื่อตัวละครทั้งหมดในเซิร์ฟเวอร์
    if (interaction.customId === 'char_staff_list') {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });

      const allChars = await Character.find({ guildId, status: 'approved' });
      const lines = allChars.map(
        (c, idx) =>
          `**${idx + 1}.** ${c.isActive ? '🟢' : '⚪'} **${c.name}** — ผู้เล่น: <@${c.userId}>`
      );

      return interaction.reply({
        content: lines.length
          ? `📜 **รายชื่อตัวละครที่อนุมัติแล้วทั้งหมด (${allChars.length} ตัว)**\n${lines.join('\n')}`
          : 'ยังไม่มีตัวละครที่อนุมัติในเซิร์ฟเวอร์นี้',
        flags: [MessageFlags.Ephemeral],
      });
    }
  }

  // 3. รับค่าจาก Modal
  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'char_modal_create') {
      const name = interaction.fields.getTextInputValue('char_name').trim();
      const bio = interaction.fields.getTextInputValue('char_bio').trim();

      const approvalChannel = interaction.guild.channels.cache.get(config?.approvalChannelId);
      if (!approvalChannel) {
        return interaction.reply({
          content: '⚠️ ไม่พบห้องอนุมัติตัวละคร กรุณาให้แอดมินตั้งค่า `/setup` ใหม่ก่อน',
          flags: [MessageFlags.Ephemeral],
        });
      }

      // สร้างตัวละครในสถานะรอสตาฟอนุมัติ (pending)
      const newChar = await Character.create({
        guildId,
        userId,
        name,
        bio,
        status: 'pending',
        isActive: false,
      });

      const requestEmbed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('📋 คำขอลงทะเบียนตัวละครใหม่')
        .addFields(
          { name: 'ชื่อตัวละคร', value: newChar.name, inline: true },
          { name: 'ผู้เล่น', value: `<@${userId}>`, inline: true },
          { name: 'ประวัติ / ข้อมูลตัวละคร', value: newChar.bio }
        )
        .setFooter({ text: `Character ID: ${newChar._id}` })
        .setTimestamp();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`char_approve_${newChar._id}`)
          .setLabel('✅ อนุมัติตัวละคร')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`char_reject_${newChar._id}`)
          .setLabel('❌ ปฏิเสธ')
          .setStyle(ButtonStyle.Danger)
      );

      await approvalChannel.send({
        content: `<@&${config.staffRoleId}> มีคำขอลงทะเบียนตัวละครใหม่เข้ามา!`,
        embeds: [requestEmbed],
        components: [row],
      });

      return interaction.reply({
        content: `⏳ ส่งคำขอลงทะเบียนตัวละคร **${newChar.name}** ไปยังห้อง <#${approvalChannel.id}> เรียบร้อยแล้ว กรุณารอสตาฟกดอนุมัติก่อนเริ่มใช้งาน`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId.startsWith('char_modal_edit_')) {
      const charId = interaction.customId.replace('char_modal_edit_', '');
      const name = interaction.fields.getTextInputValue('char_name').trim();
      const bio = interaction.fields.getTextInputValue('char_bio').trim();

      await Character.findByIdAndUpdate(charId, { $set: { name, bio } });

      return interaction.reply({
        content: `✅ อัปเดตข้อมูลตัวละครเป็น **${name}** เรียบร้อยแล้ว`,
        flags: [MessageFlags.Ephemeral],
      });
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('char')
    .setDescription('ลงทะเบียนตัวละครและสลับตัวละครที่กำลังเล่น'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId || !config.approvalChannelId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/setup` เพื่อเลือกยศสตาฟ ยศผู้เล่น และห้องอนุมัติตัวละครก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

    if (!isStaff && !isPlayer) {
      return interaction.reply({
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ลงทะเบียนตัวละครได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildCharPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};