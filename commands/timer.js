import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

function formatSeconds(sec) {
  const safe = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  if (mins > 0) return `${mins} นาที ${rem} วินาที`;
  return `${rem} วินาที`;
}

function buildTimerContainer({ title, ownerId, totalSeconds, remainingSeconds, endTimestamp, status }) {
  // status: 'running' | 'paused' | 'finished' | 'cancelled'
  let accentColor = 0x3b82f6; // น้ำเงิน
  let header = '### ⏱️ กำลังจับเวลา';
  let body = '';

  if (status === 'running') {
    accentColor = 0x3b82f6;
    header = '### ⏱️ กำลังจับเวลา';
    body =
      `📌 **หัวข้อ:** ${title}\n` +
      `👤 **ผู้ตั้งเวลา:** <@${ownerId}>\n` +
      `⏳ **หมดเวลาใน:** <t:${endTimestamp}:R> *(เวลาที่ตั้ง: \`${formatSeconds(totalSeconds)}\`)*\n` +
      `🎯 **เวลาสิ้นสุด:** <t:${endTimestamp}:T>`;
  } else if (status === 'paused') {
    accentColor = 0xf59e0b; // ส้ม
    header = '### ⏸️ หยุดจับเวลาชั่วคราว';
    body =
      `📌 **หัวข้อ:** ${title}\n` +
      `👤 **ผู้ตั้งเวลา:** <@${ownerId}>\n` +
      `⏳ **เวลาที่เหลือ:** \`${formatSeconds(remainingSeconds)}\``;
  } else if (status === 'finished') {
    accentColor = 0xef4444; // แดง
    header = '### ⏰ หมดเวลาแล้ว!';
    body =
      `📌 **หัวข้อ:** ${title}\n` +
      `👤 **ผู้ตั้งเวลา:** <@${ownerId}>\n` +
      `✅ **จับเวลาครบ:** \`${formatSeconds(totalSeconds)}\``;
  } else {
    accentColor = 0x6b7280; // เทา
    header = '### 🛑 ยกเลิกการจับเวลาแล้ว';
    body =
      `📌 **หัวข้อ:** ${title}\n` +
      `👤 **ผู้ตั้งเวลา:** <@${ownerId}>`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`${header}\n\n${body}`)
    );

  if (status === 'running' || status === 'paused') {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(status === 'running' ? 'timer_pause' : 'timer_resume')
            .setLabel(status === 'running' ? '⏸️ หยุดชั่วคราว' : '▶️ เดินต่อ')
            .setStyle(status === 'running' ? ButtonStyle.Secondary : ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId('timer_add_10')
            .setLabel('➕ +10 วิ')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('timer_add_30')
            .setLabel('➕ +30 วิ')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('timer_cancel')
            .setLabel('🛑 ยกเลิก')
            .setStyle(ButtonStyle.Danger)
        )
      );
  }

  return container;
}

export default {
  data: new SlashCommandBuilder()
    .setName('จับเวลา')
    .setDescription('เริ่มจับเวลาถอยหลัง')
    .addIntegerOption((opt) =>
      opt
        .setName('วินาที')
        .setDescription('จำนวนวินาทีที่ต้องการจับเวลา (1 - 3600)')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(3600)
    )
    .addStringOption((opt) =>
      opt
        .setName('หัวข้อ')
        .setDescription('หัวข้อหรือกิจกรรมที่กำลังจับเวลา (ไม่ใส่ก็ได้)')
        .setRequired(false)
        .setMaxLength(100)
    ),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const ownerId = interaction.user.id;
    const initialSeconds = interaction.options.getInteger('วินาที', true);
    const title = interaction.options.getString('หัวข้อ')?.trim() || 'จับเวลาทั่วไป';

    const config = await GuildConfig.findOne({ guildId });
    const staffRoleId = config?.staffRoleId || null;

    let totalSeconds = initialSeconds;
    let remainingMs = initialSeconds * 1000;
    let endAtMs = Date.now() + remainingMs;
    let status = 'running';
    let timeoutHandle = null;

    const getEndUnix = () => Math.ceil(endAtMs / 1000);

    const container = buildTimerContainer({
      title,
      ownerId,
      totalSeconds,
      remainingSeconds: remainingMs / 1000,
      endTimestamp: getEndUnix(),
      status,
    });

    await interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2],
    });

    const message = await interaction.fetchReply();

    const collector = message.createMessageComponentCollector({
      time: 1000 * 60 * 60 * 2, // เปิดรับปุ่มสูงสุด 2 ชั่วโมง
    });

    const scheduleFinish = () => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      const delay = Math.max(0, endAtMs - Date.now());
      timeoutHandle = setTimeout(async () => {
        if (status !== 'running') return;
        status = 'finished';
        collector.stop('finished');

        const doneContainer = buildTimerContainer({
          title,
          ownerId,
          totalSeconds,
          remainingSeconds: 0,
          endTimestamp: getEndUnix(),
          status: 'finished',
        });

        await message
          .edit({
            components: [doneContainer],
            flags: [MessageFlags.IsComponentsV2],
          })
          .catch(() => {});

        await message
          .reply({
            content: `⏰ **หมดเวลาแล้ว!** — **${title}** (<@${ownerId}>)`,
          })
          .catch(() => {});
      }, delay);
    };

    scheduleFinish();

    collector.on('collect', async (btn) => {
      const isOwner = btn.user.id === ownerId;
      const isStaff = staffRoleId && btn.member?.roles?.cache?.has(staffRoleId);

      if (!isOwner && !isStaff) {
        return btn.reply({
          content: '🚫 เฉพาะผู้ตั้งเวลาหรือสตาฟเท่านั้นที่กดควบคุมนาฬิกานี้ได้',
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (btn.customId === 'timer_pause' && status === 'running') {
        remainingMs = Math.max(0, endAtMs - Date.now());
        if (timeoutHandle) clearTimeout(timeoutHandle);
        status = 'paused';
      } else if (btn.customId === 'timer_resume' && status === 'paused') {
        endAtMs = Date.now() + remainingMs;
        status = 'running';
        scheduleFinish();
      } else if (btn.customId === 'timer_add_10' || btn.customId === 'timer_add_30') {
        const addSec = btn.customId === 'timer_add_10' ? 10 : 30;
        totalSeconds += addSec;
        if (status === 'running') {
          endAtMs += addSec * 1000;
          scheduleFinish();
        } else if (status === 'paused') {
          remainingMs += addSec * 1000;
        }
      } else if (btn.customId === 'timer_cancel') {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        status = 'cancelled';
        collector.stop('cancelled');
      }

      const updated = buildTimerContainer({
        title,
        ownerId,
        totalSeconds,
        remainingSeconds: remainingMs / 1000,
        endTimestamp: getEndUnix(),
        status,
      });

      return btn.update({
        components: [updated],
        flags: [MessageFlags.IsComponentsV2],
      });
    });

    collector.on('end', () => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    });
  },
};