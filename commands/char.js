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

// รองรับทั้งผู้เล่นทั่วไป และสตาฟที่ยังไม่มีตัวละคร (สร้างโปรไฟล์สตาฟให้อัตโนมัติ)
export async function getActiveCharacter(guildId, userId, member = null) {
  let active = await Character.findOne({ guildId, userId, status: 'approved', isActive: true });
  if (!active) {
    active = await Character.findOne({ guildId, userId, status: 'approved' });
    if (active) {
      active.isActive = true;
      await active.save();
    }
  }

  // ถ้ายังไม่มีตัวละคร ให้เช็กว่ามียศสตาฟหรือไม่
  if (!active && member) {
    const config = await GuildConfig.findOne({ guildId });
    const isStaff = config?.staffRoleId && member.roles?.cache?.has(config.staffRoleId);
    if (isStaff) {
      active = await Character.create({
        guildId,
        userId,
        name: `🛡️ [สตาฟ] ${member.displayName}`,
        race: 'ทีมงาน / สตาฟ',
        age: '-',
        job: 'ผู้ดูแลระบบ',
        faction: 'สตาฟ',
        hp: 9999,
        mp: 9999,
        note: 'บัญชีสำหรับทีมงานสตาฟ',
        status: 'approved',
        isActive: true,
      });

      await CharacterWallet.findOneAndUpdate(
        { characterId: active._id, guildId },
        { $setOnInsert: { userId, balance: 0 } },
        { upsert: true }
      );
      await PlayerInventory.findOneAndUpdate(
        { characterId: active._id, guildId },
        { $setOnInsert: { userId, items: [] } },
        { upsert: true }
      );
    }
  }

  return active;
}

export async function buildCharPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  const chars = await Character.find({ guildId, userId });
  const approvedChars = chars.filter((c) => c.status === 'approved');
  const activeChar = await getActiveCharacter(guildId, userId);

  const listText = chars.length
    ? chars
        .map((c) => {
          let badge = '⚪';
          if (c.status === 'pending') badge = '⏳ **[รอสตาฟอนุมัติสร้างใหม่]**';
          else if (c.isActive) badge = '🟢 **[กำลังเล่น]**';
          const editNote = c.pendingUpdate?.name ? ' *(📝 รอสตาฟอนุมัติแก้ไขข้อมูล)*' : '';
          return `${badge} **${c.name}** (${c.race} | ${c.job} | ฝ่าย: ${c.faction})${editNote}`;
        })
        .join('\n')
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

  if (approvedChars.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('char_select_switch')
      .setPlaceholder('เลือกตัวละครที่อนุมัติแล้วเพื่อสลับมาเล่น...')
      .addOptions(
        approvedChars.slice(0, 25).map((c) => ({
          label: `${c.isActive ? '🟢' : '👤'} ${c.name}${c.isActive ? ' (กำลังเล่นอยู่)' : ''}`.slice(0, 100),
          description: `เผ่า: ${c.race} | อาชีพ: ${c.job} | ฝ่าย: ${c.faction}`.slice(0, 100),
          value: c._id.toString(),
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
        .setLabel('✏️ ขอแก้ไขข้อมูลตัวละคร')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!activeChar),
      new ButtonBuilder()
        .setCustomId('char_btn_delete')
        .setLabel('🗑️ ลบตัวละครปัจจุบัน')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!activeChar)
    )
  );

  return container;
}

async function notifyPlayerInOriginChannel(guild, targetChannelId, messageContent) {
  if (!targetChannelId) return;
  const originChannel = guild.channels.cache.get(targetChannelId);
  if (originChannel && originChannel.isTextBased()) {
    await originChannel.send({ content: messageContent }).catch(() => {});
  }
}

export async function handleCharInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  if (interaction.isStringSelectMenu() && interaction.customId === 'char_select_switch') {
    const targetCharId = interaction.values[0];
    await Character.updateMany({ guildId, userId }, { $set: { isActive: false } });
    await Character.findByIdAndUpdate(targetCharId, { $set: { isActive: true } });

    const container = await buildCharPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isButton()) {
    if (interaction.customId.startsWith('char_approve_')) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่กดอนุมัติได้', flags: [MessageFlags.Ephemeral] });

      const charId = interaction.customId.replace('char_approve_', '');
      const char = await Character.findById(charId);
      if (!char) {
        return interaction.reply({ content: '⚠️ ไม่พบข้อมูลคำขอตัวละครนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      }
      if (char.status === 'approved') {
        return interaction.reply({ content: 'ℹ️ ตัวละครนี้ได้รับการอนุมัติไปแล้ว', flags: [MessageFlags.Ephemeral] });
      }

      await Character.updateMany({ guildId, userId: char.userId }, { $set: { isActive: false } });
      char.status = 'approved';
      char.isActive = true;
      await char.save();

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
          { name: 'เผ่าพันธุ์', value: char.race, inline: true },
          { name: 'อายุ', value: char.age, inline: true },
          { name: 'อาชีพ', value: char.job, inline: true },
          { name: 'ฝ่าย', value: char.faction, inline: true }
        )
        .setTimestamp();

      await interaction.update({ embeds: [approvedEmbed], components: [] });

      await notifyPlayerInOriginChannel(
        interaction.guild,
        char.requestChannelId,
        `🎉 <@${char.userId}> สตาฟ (<@${userId}>) ได้กด **อนุมัติการลงทะเบียนตัวละคร "${char.name}"** ของคุณเรียบร้อยแล้ว! เช็กโปรไฟล์ได้ที่ \`/โปรไฟล์\``
      );
      return;
    }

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
          { name: 'เผ่าพันธุ์ / อาชีพ / ฝ่าย', value: `${char.race} | ${char.job} | ${char.faction}` }
        )
        .setTimestamp();

      await interaction.update({ embeds: [rejectedEmbed], components: [] });

      await notifyPlayerInOriginChannel(
        interaction.guild,
        char.requestChannelId,
        `⚠️ <@${char.userId}> คำขอลงทะเบียนตัวละคร **"${char.name}"** ไม่ผ่านการอนุมัติจากสตาฟ (<@${userId}>) กรุณาแก้ไขข้อมูลและส่งคำขอใหม่ใน \`/ตัวละคร\``
      );
      return;
    }

    if (interaction.customId.startsWith('char_edit_approve_')) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่กดอนุมัติได้', flags: [MessageFlags.Ephemeral] });

      const charId = interaction.customId.replace('char_edit_approve_', '');
      const char = await Character.findById(charId);
      if (!char || !char.pendingUpdate?.name) {
        return interaction.reply({ content: '⚠️ ไม่พบคำขอแก้ไขข้อมูลนี้ หรือดำเนินการไปแล้ว', flags: [MessageFlags.Ephemeral] });
      }

      const oldName = char.name;
      const originChannelId = char.pendingUpdate.requestChannelId || char.requestChannelId;

      char.name = char.pendingUpdate.name;
      char.race = char.pendingUpdate.race;
      char.age = char.pendingUpdate.age;
      char.job = char.pendingUpdate.job;
      char.faction = char.pendingUpdate.faction;
      char.pendingUpdate = undefined;
      await char.save();

      const approvedEditEmbed = new EmbedBuilder()
        .setColor(0x10b981)
        .setTitle('✅ อนุมัติการแก้ไขข้อมูลตัวละครแล้ว')
        .addFields(
          { name: 'ชื่อตัวละครใหม่', value: char.name, inline: true },
          { name: 'ผู้เล่น', value: `<@${char.userId}>`, inline: true },
          { name: 'ผู้อนุมัติ', value: `<@${userId}>`, inline: true },
          { name: 'เผ่าพันธุ์', value: char.race, inline: true },
          { name: 'อายุ', value: char.age, inline: true },
          { name: 'อาชีพ', value: char.job, inline: true },
          { name: 'ฝ่าย', value: char.faction, inline: true }
        )
        .setTimestamp();

      await interaction.update({ embeds: [approvedEditEmbed], components: [] });

      await notifyPlayerInOriginChannel(
        interaction.guild,
        originChannelId,
        `✅ <@${char.userId}> สตาฟ (<@${userId}>) ได้กด **อนุมัติคำขอแก้ไขข้อมูลตัวละคร "${oldName}" ➔ "${char.name}"** เรียบร้อยแล้ว!`
      );
      return;
    }

    if (interaction.customId.startsWith('char_edit_reject_')) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่กดปฏิเสธได้', flags: [MessageFlags.Ephemeral] });

      const charId = interaction.customId.replace('char_edit_reject_', '');
      const char = await Character.findById(charId);
      if (!char || !char.pendingUpdate?.name) {
        return interaction.reply({ content: '⚠️ ไม่พบคำขอแก้ไขข้อมูลนี้ หรือดำเนินการไปแล้ว', flags: [MessageFlags.Ephemeral] });
      }

      const originChannelId = char.pendingUpdate.requestChannelId || char.requestChannelId;
      char.pendingUpdate = undefined;
      await char.save();

      const rejectedEditEmbed = new EmbedBuilder()
        .setColor(0xef4444)
        .setTitle('❌ ปฏิเสธการแก้ไขข้อมูลตัวละคร')
        .addFields(
          { name: 'ตัวละคร (คงข้อมูลเดิม)', value: char.name, inline: true },
          { name: 'ผู้เล่น', value: `<@${char.userId}>`, inline: true },
          { name: 'ผู้ดำเนินการ', value: `<@${userId}>`, inline: true }
        )
        .setTimestamp();

      await interaction.update({ embeds: [rejectedEditEmbed], components: [] });

      await notifyPlayerInOriginChannel(
        interaction.guild,
        originChannelId,
        `⚠️ <@${char.userId}> คำขอแก้ไขข้อมูลตัวละคร **"${char.name}"** ไม่ผ่านการอนุมัติจากสตาฟ (<@${userId}>) (ระบบยังคงข้อมูลเดิมไว้)`
      );
      return;
    }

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
              .setCustomId('char_race')
              .setLabel('เผ่าพันธุ์')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น มนุษย์, เอลฟ์, ปีศาจ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_age')
              .setLabel('อายุ')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 21 ปี')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_job')
              .setLabel('อาชีพ')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น อัศวิน, จอมเวท, พ่อค้า')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_faction')
              .setLabel('ฝ่าย / สังกัด')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น อาณาจักรเหนือ, อิสระ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'char_btn_edit') {
      const activeChar = await getActiveCharacter(guildId, userId);
      if (!activeChar) {
        return interaction.reply({ content: '⚠️ ไม่พบตัวละครที่กำลังใช้งาน', flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`char_modal_edit_${activeChar._id}`)
        .setTitle('✏️ ส่งคำขอแก้ไขข้อมูลตัวละคร')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_name')
              .setLabel('ชื่อตัวละคร')
              .setStyle(TextInputStyle.Short)
              .setValue(activeChar.pendingUpdate?.name || activeChar.name)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_race')
              .setLabel('เผ่าพันธุ์')
              .setStyle(TextInputStyle.Short)
              .setValue(activeChar.pendingUpdate?.race || activeChar.race || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_age')
              .setLabel('อายุ')
              .setStyle(TextInputStyle.Short)
              .setValue(activeChar.pendingUpdate?.age || activeChar.age || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_job')
              .setLabel('อาชีพ')
              .setStyle(TextInputStyle.Short)
              .setValue(activeChar.pendingUpdate?.job || activeChar.job || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_faction')
              .setLabel('ฝ่าย / สังกัด')
              .setStyle(TextInputStyle.Short)
              .setValue(activeChar.pendingUpdate?.faction || activeChar.faction || 'ไม่ระบุ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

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
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'char_modal_create') {
      const name = interaction.fields.getTextInputValue('char_name').trim();
      const race = interaction.fields.getTextInputValue('char_race').trim();
      const age = interaction.fields.getTextInputValue('char_age').trim();
      const job = interaction.fields.getTextInputValue('char_job').trim();
      const faction = interaction.fields.getTextInputValue('char_faction').trim();

      const approvalChannel = interaction.guild.channels.cache.get(config?.approvalChannelId);
      if (!approvalChannel) {
        return interaction.reply({
          content: '⚠️ ไม่พบห้องอนุมัติตัวละคร กรุณาให้แอดมินตั้งค่า `/ตั้งค่า` ใหม่ก่อนครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const newChar = await Character.create({
        guildId,
        userId,
        name,
        race,
        age,
        job,
        faction,
        hp: 100,
        mp: 50,
        note: 'ไม่มีหมายเหตุ',
        status: 'pending',
        isActive: false,
        requestChannelId: interaction.channel.id,
      });

      const requestEmbed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setTitle('📋 คำขอลงทะเบียนตัวละครใหม่')
        .addFields(
          { name: 'ชื่อตัวละคร', value: newChar.name, inline: true },
          { name: 'ผู้เล่น', value: `<@${userId}>`, inline: true },
          { name: 'ห้องที่ส่งคำขอ', value: `<#${interaction.channel.id}>`, inline: true },
          { name: 'เผ่าพันธุ์', value: newChar.race, inline: true },
          { name: 'อายุ', value: newChar.age, inline: true },
          { name: 'อาชีพ', value: newChar.job, inline: true },
          { name: 'ฝ่าย', value: newChar.faction, inline: true }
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
        content: `<@&${config.staffRoleId}> มีคำขอลงทะเบียนตัวละครใหม่เข้ามาครับ!`,
        embeds: [requestEmbed],
        components: [row],
      });

      return interaction.reply({
        content: `⏳ ส่งคำขอลงทะเบียนตัวละคร **${newChar.name}** เรียบร้อยแล้ว เมื่อสตาฟกดยืนยัน ระบบจะแจ้งเตือนคุณในห้องนี้ครับ`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId.startsWith('char_modal_edit_')) {
      const charId = interaction.customId.replace('char_modal_edit_', '');
      const name = interaction.fields.getTextInputValue('char_name').trim();
      const race = interaction.fields.getTextInputValue('char_race').trim();
      const age = interaction.fields.getTextInputValue('char_age').trim();
      const job = interaction.fields.getTextInputValue('char_job').trim();
      const faction = interaction.fields.getTextInputValue('char_faction').trim();

      const approvalChannel = interaction.guild.channels.cache.get(config?.approvalChannelId);
      if (!approvalChannel) {
        return interaction.reply({
          content: '⚠️ ไม่พบห้องอนุมัติตัวละคร กรุณาให้แอดมินตั้งค่า `/ตั้งค่า` ใหม่ก่อนครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const char = await Character.findByIdAndUpdate(
        charId,
        {
          $set: {
            pendingUpdate: {
              name,
              race,
              age,
              job,
              faction,
              requestChannelId: interaction.channel.id,
            },
          },
        },
        { new: true }
      );

      if (!char) {
        return interaction.reply({ content: '❌ ไม่พบข้อมูลตัวละครนี้', flags: [MessageFlags.Ephemeral] });
      }

      const editEmbed = new EmbedBuilder()
        .setColor(0x3b82f6)
        .setTitle('📝 คำขอแก้ไขข้อมูลตัวละคร')
        .setDescription(`ผู้เล่น <@${userId}> ส่งคำขออัปเดตข้อมูลตัวละครจากห้อง <#${interaction.channel.id}>`)
        .addFields(
          {
            name: '📌 ข้อมูลเดิม',
            value:
              `**ชื่อ:** ${char.name}\n` +
              `**เผ่าพันธุ์:** ${char.race}\n` +
              `**อายุ:** ${char.age}\n` +
              `**อาชีพ:** ${char.job}\n` +
              `**ฝ่าย:** ${char.faction}`,
            inline: true,
          },
          {
            name: '🆕 ข้อมูลที่ขอแก้ไข',
            value:
              `**ชื่อ:** ${name}\n` +
              `**เผ่าพันธุ์:** ${race}\n` +
              `**อายุ:** ${age}\n` +
              `**อาชีพ:** ${job}\n` +
              `**ฝ่าย:** ${faction}`,
            inline: true,
          }
        )
        .setFooter({ text: `Character ID: ${char._id}` })
        .setTimestamp();

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`char_edit_approve_${char._id}`)
          .setLabel('✅ อนุมัติการแก้ไข')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`char_edit_reject_${char._id}`)
          .setLabel('❌ ปฏิเสธการแก้ไข')
          .setStyle(ButtonStyle.Danger)
      );

      await approvalChannel.send({
        content: `<@&${config.staffRoleId}> มีคำขอแก้ไขข้อมูลตัวละครเข้ามาครับ!`,
        embeds: [editEmbed],
        components: [row],
      });

      return interaction.reply({
        content: `⏳ ส่งคำขอแก้ไขข้อมูลตัวละครเรียบร้อยแล้ว เมื่อสตาฟกดยืนยัน ระบบจะแจ้งเตือนคุณในห้องนี้ครับ`,
        flags: [MessageFlags.Ephemeral],
      });
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('ตัวละคร')
    .setDescription('ลงทะเบียนตัวละครและสลับตัวละครที่กำลังเล่น'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId || !config.approvalChannelId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/ตั้งค่า` ก่อน',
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