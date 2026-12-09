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

function canUsePhone(member, config) {
  if (!member || !config) return false;
  const isStaff = config.staffRoleId && member.roles.cache.has(config.staffRoleId);
  const hasPhone = config.phoneRoleId && member.roles.cache.has(config.phoneRoleId);
  return Boolean(isStaff || hasPhone);
}

function buildSmsCard({ guildId, senderChar, senderUserId, targetChar, targetUserId, fromChannelName, clockText, messageText, isStaffLog = false }) {
  const headerTitle = isStaffLog
    ? `### 🕵️ บันทึกข้อความทางโทรศัพท์ (SMS Log)`
    : `### 📱 ใบส่งข้อความทางโทรศัพท์ (SMS)`;

  const container = new ContainerBuilder()
    .setAccentColor(isStaffLog ? 0x64748b : 0x0ea5e9)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${headerTitle}\n` +
          `📤 **จาก:** **${senderChar.name}** (<@${senderUserId}>) *(จากห้อง: #${fromChannelName})*\n` +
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

  // 1. ส่งบันทึกข้อความไปห้องแจ้งเตือนแชทที่ตั้งแยกไว้ (ถ้ายังไม่ตั้งแยก จะใช้ห้องอนุมัติเป็นสำรอง)
  const logChannelId = config.phoneLogChannelId || config.approvalChannelId;
  const logChannel = guild.channels.cache.get(logChannelId);
  if (logChannel && logChannel.isTextBased()) {
    await logChannel.send({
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
    // 3. กรณีผู้รับปิด DM: สร้าง Private Thread ในห้องสำรอง (เห็นเฉพาะ ผู้รับ + ผู้ส่ง + สตาฟ)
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

    // เช็กว่าทั้งคนตอบกลับและคนรับปลายทางต้องมียศโทรศัพท์ (หรือเป็นสตาฟ)
    if (!canUsePhone(senderMember, config)) {
      return interaction.reply({
        content: '📵 คุณไม่มีโทรศัพท์! (ต้องมียศโทรศัพท์จึงจะตอบกลับข้อความได้)',
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (!canUsePhone(targetMember, config)) {
      return interaction.reply({
        content: `📵 ไม่สามารถส่งข้อความกลับได้ เนื่องจาก **${targetMember.displayName}** ไม่มีโทรศัพท์ (ไม่มียศโทรศัพท์)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // ส่ง senderMember และ targetMember เข้าไปด้วย เพื่อให้สตาฟที่ยังไม่มีตัวละครใช้งานได้ทันที
    const senderChar = await getActiveCharacter(guildId, senderMember.id, senderMember);
    const targetChar = await getActiveCharacter(guildId, targetMember.id, targetMember);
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
        ? 'ส่งเข้าแชทส่วนตัว (DM) ของผู้รับและบันทึกให้สตาฟเรียบร้อยแล้ว'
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
    .setDescription('ส่งใบข้อความทางโทรศัพท์แบบส่วนตัว (ต้องมียศโทรศัพท์ทั้งผู้ส่งและผู้รับ)')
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

    if (!config.phoneRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้กำหนด **ยศโทรศัพท์** กรุณาให้แอดมินตั้งค่าใน `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // 1. เช็กฝั่งผู้ส่งว่ามียศโทรศัพท์ (หรือเป็นสตาฟ) หรือไม่
    if (!canUsePhone(interaction.member, config)) {
      return interaction.reply({
        content: `📵 คุณไม่มีโทรศัพท์! (ต้องมี <@&${config.phoneRoleId}> จึงจะส่งข้อความได้)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const targetUser = interaction.options.getUser('ผู้รับ');
    const messageText = interaction.options.getString('ข้อความ').trim();
    const fallbackChannel = interaction.options.getChannel('ห้องสำรองกรณีปิดdm') || interaction.channel;

    if (targetUser.bot) {
      return interaction.reply({ content: '❌ ไม่สามารถส่งข้อความหาบอทได้', flags: [MessageFlags.Ephemeral] });
    }

    const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!targetMember) {
      return interaction.reply({ content: '⚠️ ไม่พบผู้รับในเซิร์ฟเวอร์นี้', flags: [MessageFlags.Ephemeral] });
    }

    // 2. เช็กฝั่งผู้รับว่ามียศโทรศัพท์ (หรือเป็นสตาฟ) หรือไม่
    if (!canUsePhone(targetMember, config)) {
      return interaction.reply({
        content: `📵 ไม่สามารถส่งข้อความหา <@${targetUser.id}> ได้ เนื่องจากอีกฝ่ายไม่มีโทรศัพท์ (ต้องมี <@&${config.phoneRoleId}> ทั้งคู่จึงจะติดต่อกันได้)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // ส่ง interaction.member และ targetMember เข้าไปด้วย เพื่อให้สตาฟที่ยังไม่มีตัวละครใช้งานได้ทันที
    const senderChar = await getActiveCharacter(guildId, userId, interaction.member);
    if (!senderChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาลงทะเบียนด้วย `/ตัวละคร` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const targetChar = await getActiveCharacter(guildId, targetUser.id, targetMember);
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
        ? `📱 ส่งใบข้อความส่วนตัวไปยัง **${targetChar.name}** (<@${targetUser.id}>) และส่งบันทึกเข้าห้องแจ้งเตือนสตาฟเรียบร้อยแล้ว!`
        : `📱 ผู้รับปิดแชทส่วนตัว (DM) ระบบจึงเปิด **เธรดลับ** ที่เห็นเฉพาะ **${targetChar.name}** และ **สตาฟ** ให้เรียบร้อยแล้ว!`;

    return interaction.reply({
      content: statusMsg,
      flags: [MessageFlags.Ephemeral],
    });
  },
};