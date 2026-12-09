import {
  SlashCommandBuilder,
  ChannelType,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import { getActiveCharacter } from './char.js';
import { formatRoleplayClock } from './profile.js';

function buildSmsCard({ guildId, senderChar, senderUserId, targetChar, targetUserId, fromChannelName, clockText, messageText, isStaffLog = false }) {
  const headerTitle = isStaffLog
    ? `### 🕵️ บันทึกข้อความโทรศัพท์ (สำหรับสตาฟ)`
    : `### 📱 ใบส่งข้อความทางโทรศัพท์ (SMS)`;

  const container = new ContainerBuilder()
    .setAccentColor(isStaffLog ? 0x64748b : 0x0ea5e9)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${headerTitle}\n` +
          `📤 **จาก:** **${senderChar.name}** (<@${senderUserId}>) *(ส่งจากห้อง: #${fromChannelName})*\n` +
          `📥 **ถึง:** **${targetChar.name}** (<@${targetUserId}>)\n` +
          `${clockText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`> ${messageText.replace(/\n/g, '\n> ')}`)
    );

  // แนบปุ่มตอบกลับเฉพาะในใบข้อความของผู้รับ (ไม่แสดงในห้อง Log สตาฟ)
  if (!isStaffLog) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`phone_reply:${guildId}:${senderUserId}`)
            .setLabel(`💬 ตอบกลับไปยัง ${senderChar.name}`)
            .setStyle(ButtonStyle.Primary)
        )
      );
  }

  return container;
}

// ฟังก์ชันส่งข้อความแบบส่วนตัวให้เห็นเฉพาะผู้รับและสตาฟ
async function deliverPrivateSms({ guild, config, senderMember, senderChar, targetMember, targetChar, fromChannel, fallbackChannel, messageText }) {
  const clockText = formatRoleplayClock(config);
  const fromChannelName = fromChannel?.name || 'แชทส่วนตัว';

  const receiverCard = buildSmsCard({
    guildId: guild.id,
    senderChar,
    senderUserId: senderMember.id,
    targetChar,
    targetUserId: targetMember.id,
    fromChannelName,
    clockText,
    messageText,
    isStaffLog: false,
  });

  const staffCard = buildSmsCard({
    guildId: guild.id,
    senderChar,
    senderUserId: senderMember.id,
    targetChar,
    targetUserId: targetMember.id,
    fromChannelName,
    clockText,
    messageText,
    isStaffLog: true,
  });

  // 1. ส่งสำเนาให้สตาฟเห็นในห้องแจ้งเตือนของสตาฟ
  const staffChannel = guild.channels.cache.get(config.approvalChannelId);
  if (staffChannel && staffChannel.isTextBased()) {
    await staffChannel.send({
      components: [staffCard],
      flags: [MessageFlags.IsComponentsV2],
    }).catch(() => {});
  }

  // 2. ส่งใบข้อความเข้า DM ของผู้รับโดยตรง (เห็นเฉพาะผู้รับ)
  let deliveredVia = 'dm';
  try {
    await targetMember.send({
      components: [receiverCard],
      flags: [MessageFlags.IsComponentsV2],
    });
  } catch (_) {
    // 3. กรณีผู้รับปิด DM: สร้าง Private Thread ในห้องปลายทาง (เห็นเฉพาะ ผู้รับ + ผู้ส่ง + สตาฟ)
    deliveredVia = 'thread';
    const hostChannel = fallbackChannel?.type === ChannelType.GuildText
      ? fallbackChannel
      : guild.channels.cache.find((c) => c.type === ChannelType.GuildText);

    if (hostChannel) {
      const thread = await hostChannel.threads.create({
        name: `📱-${senderChar.name}-ถึง-${targetChar.name}`.slice(0, 95),
        type: ChannelType.PrivateThread,
        invitable: false,
      });

      await thread.members.add(targetMember.id).catch(() => {});
      await thread.members.add(senderMember.id).catch(() => {});

      // ดึงสตาฟที่ออนไลน์เข้าเธรดด้วย
      const staffMembers = guild.members.cache.filter((m) => m.roles.cache.has(config.staffRoleId));
      for (const [, staff] of staffMembers) {
        await thread.members.add(staff.id).catch(() => {});
      }

      await thread.send({
        content: `<@${targetMember.id}> <@&${config.staffRoleId}>`,
        components: [receiverCard],
        flags: [MessageFlags.IsComponentsV2],
      });
    }
  }

  return deliveredVia;
}

export async function handlePhoneInteraction(interaction) {
  // กดปุ่ม "ตอบกลับไปยัง..." (รองรับทั้งกดจาก DM และกดจากในเซิร์ฟเวอร์)
  if (interaction.isButton() && interaction.customId.startsWith('phone_reply:')) {
    const [, guildId, replyToUserId] = interaction.customId.split(':');

    const modal = new ModalBuilder()
      .setCustomId(`phone_modal_reply:${guildId}:${replyToUserId}`)
      .setTitle('📱 พิมพ์ข้อความตอบกลับทางโทรศัพท์')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('sms_content')
            .setLabel('ข้อความที่ต้องการส่งกลับ')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('พิมพ์ข้อความสนทนาของคุณที่นี่...')
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  // รับข้อความตอบกลับจาก Modal
  if (interaction.isModalSubmit() && interaction.customId.startsWith('phone_modal_reply:')) {
    const [, guildId, targetUserId] = interaction.customId.split(':');
    const messageText = interaction.fields.getTextInputValue('sms_content').trim();

    const guild = interaction.client.guilds.cache.get(guildId);
    if (!guild) {
      return interaction.reply({ content: '⚠️ ไม่พบข้อมูลเซิร์ฟเวอร์', flags: [MessageFlags.Ephemeral] });
    }

    const config = await GuildConfig.findOne({ guildId });
    const senderMember = await guild.members.fetch(interaction.user.id).catch(() => null);
    const targetMember = await guild.members.fetch(targetUserId).catch(() => null);

    if (!senderMember || !targetMember) {
      return interaction.reply({ content: '⚠️ ไม่พบข้อมูลผู้เล่นในเซิร์ฟเวอร์', flags: [MessageFlags.Ephemeral] });
    }

    const isStaff = config?.staffRoleId && senderMember.roles.cache.has(config.staffRoleId);
    const hasPhone = config?.phoneRoleId && senderMember.roles.cache.has(config.phoneRoleId);

    if (!isStaff && !hasPhone) {
      return interaction.reply({
        content: '📵 คุณไม่มีโทรศัพท์ (ต้องมียศโทรศัพท์จึงจะตอบกลับข้อความได้)',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const senderChar = await getActiveCharacter(guildId, senderMember.id);
    const targetChar = await getActiveCharacter(guildId, targetMember.id);
    if (!senderChar || !targetChar) {
      return interaction.reply({ content: '⚠️ ไม่พบข้อมูลตัวละครของผู้ส่งหรือผู้รับ', flags: [MessageFlags.Ephemeral] });
    }

    const deliveredVia = await deliverPrivateSms({
      guild,
      config,
      senderMember,
      senderChar,
      targetMember,
      targetChar,
      fromChannel: interaction.channel,
      fallbackChannel: interaction.channel,
      messageText,
    });

    const note =
      deliveredVia === 'dm'
        ? 'ส่งเข้าแชทส่วนตัว (DM) ของผู้รับและแจ้งสตาฟเรียบร้อยแล้ว'
        : 'ผู้รับปิด DM ระบบจึงสร้างห้องเธรดส่วนตัว (เห็นเฉพาะผู้รับและสตาฟ) ให้แล้ว';

    return interaction.reply({
      content: `✅ ตอบกลับไปยัง **${targetChar.name}** เรียบร้อยแล้ว! *(${note})*`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('แชท')
    .setDescription('ส่งใบข้อความทางโทรศัพท์แบบส่วนตัว (เห็นเฉพาะผู้รับข้อความและสตาฟ)')
    .addUserOption((opt) =>
      opt.setName('ผู้รับ').setDescription('เลือกผู้เล่นที่ต้องการส่งข้อความหา').setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('ข้อความ').setDescription('พิมพ์ข้อความที่ต้องการส่ง').setRequired(true)
    )
    .addChannelOption((opt) =>
      opt
        .setName('ห้องสำรองกรณีปิดdm')
        .setDescription('เลือกห้องสำหรับเปิดเธรดส่วนตัว (ใช้เฉพาะกรณีที่ผู้รับปิดแชทส่วนตัว DM)')
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(false)
    ),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const userId = interaction.user.id;
    const config = await GuildConfig.findOne({ guildId });

    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const hasPhone = config.phoneRoleId && interaction.member.roles.cache.has(config.phoneRoleId);

    if (!isStaff && !hasPhone) {
      return interaction.reply({
        content: config.phoneRoleId
          ? `📵 คุณไม่มีโทรศัพท์! (ต้องมี <@&${config.phoneRoleId}> จึงจะส่งข้อความได้)`
          : '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้กำหนดยศโทรศัพท์ กรุณาให้แอดมินตั้งค่าใน `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const targetUser = interaction.options.getUser('ผู้รับ');
    const messageText = interaction.options.getString('ข้อความ').trim();
    const fallbackChannel = interaction.options.getChannel('ห้องสำรองกรณีปิดdm') || interaction.channel;

    if (targetUser.bot) {
      return interaction.reply({ content: '❌ ไม่สามารถส่งข้อความหาบอทได้', flags: [MessageFlags.Ephemeral] });
    }

    const senderChar = await getActiveCharacter(guildId, userId);
    if (!senderChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาลงทะเบียนด้วย `/ตัวละคร` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!targetMember) {
      return interaction.reply({ content: '⚠️ ไม่พบผู้รับในเซิร์ฟเวอร์นี้', flags: [MessageFlags.Ephemeral] });
    }

    const targetChar = await getActiveCharacter(guildId, targetUser.id);
    if (!targetChar) {
      return interaction.reply({
        content: `⚠️ <@${targetUser.id}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const deliveredVia = await deliverPrivateSms({
      guild: interaction.guild,
      config,
      senderMember: interaction.member,
      senderChar,
      targetMember,
      targetChar,
      fromChannel: interaction.channel,
      fallbackChannel,
      messageText,
    });

    const statusMsg =
      deliveredVia === 'dm'
        ? `📱 ส่งใบข้อความส่วนตัวไปยัง **${targetChar.name}** (<@${targetUser.id}>) และส่งบันทึกให้สตาฟเรียบร้อยแล้ว! *(คนอื่นในห้องจะไม่เห็นข้อความนี้)*`
        : `📱 ผู้รับปิดแชทส่วนตัว (DM) ระบบจึงเปิด **เธรดลับ** ที่เห็นเฉพาะ **${targetChar.name}** และ **สตาฟ** ให้เรียบร้อยแล้ว!`;

    return interaction.reply({
      content: statusMsg,
      flags: [MessageFlags.Ephemeral],
    });
  },
};