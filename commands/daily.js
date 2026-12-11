import crypto from 'node:crypto';
import {
  SlashCommandBuilder,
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
import CharacterWallet from '../models/CharacterWallet.js';
import DailyQuest from '../models/DailyQuest.js';
import { getActiveCharacter } from './char.js';

const activeSessions = new Map();

export function getBangkokDateKey() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  const d = parts.find((p) => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

function getTimeUntilResetText() {
  const now = new Date();
  const bkkNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Bangkok' }));
  const nextMidnight = new Date(bkkNow);
  nextMidnight.setHours(24, 0, 0, 0);
  const diffMs = Math.max(0, nextMidnight - bkkNow);
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  return `${hrs} ชั่วโมง ${mins} นาที`;
}

function evaluateCodeGuess(secret, guess) {
  const hints = ['⬛', '⬛', '⬛'];
  const secretUsed = [false, false, false];
  const guessUsed = [false, false, false];

  for (let i = 0; i < 3; i++) {
    if (guess[i] === secret[i]) {
      hints[i] = '🟩';
      secretUsed[i] = true;
      guessUsed[i] = true;
    }
  }
  for (let i = 0; i < 3; i++) {
    if (guessUsed[i]) continue;
    for (let j = 0; j < 3; j++) {
      if (!secretUsed[j] && guess[i] === secret[j]) {
        hints[i] = '🟨';
        secretUsed[j] = true;
        break;
      }
    }
  }
  return hints.join(' ');
}

function buildSimpleV2Card(color, text, actionRow = null) {
  const container = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));

  if (actionRow) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addActionRowComponents(actionRow);
  }
  return container;
}

async function buildDailyPanel(guildId, userId, char, config) {
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const dqCfg = config?.dailyQuestSettings || {};
  const minigameReward = dqCfg.minigameReward ?? 150;
  const quizPointsReward = dqCfg.quizPointsReward ?? 1;
  const questionsCount = (dqCfg.questions || []).length;

  let record = await DailyQuest.findOne({ guildId, characterId: char._id });
  if (!record) {
    record = await DailyQuest.create({
      guildId,
      characterId: char._id,
      userId,
      goodKidPoints: 0,
    });
  }

  const todayKey = getBangkokDateKey();
  const alreadyDoneToday = record.lastCompletedDate === todayKey;
  const resetIn = getTimeUntilResetText();

  const statusLine = alreadyDoneToday
    ? `✅ **สถานะวันนี้ (${todayKey}):** ทำภารกิจรายวันเรียบร้อยแล้ว (${record.lastCompletedType === 'minigame' ? '🎮 มินิเกม' : '📚 ตอบคำถาม'})\n⏳ **รีเซ็ตภารกิจรอบใหม่ในอีก:** \`${resetIn}\` *(เวลา 00:00 น. เวลาไทย)*`
    : `🟢 **สถานะวันนี้ (${todayKey}):** ยังไม่ได้ทำภารกิจ *(เลือกทำได้ 1 แบบต่อวัน รีเซ็ตเวลา 00:00 น. เวลาไทย)*`;

  const container = new ContainerBuilder()
    .setAccentColor(alreadyDoneToday ? 0x64748b : 0x22c55e)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 📅 ภารกิจรายวันของ **${char.name}**\n` +
          `🌟 **แต้มเด็กดีสะสมปัจจุบัน:** **\`${record.goodKidPoints.toLocaleString()}\`** แต้ม\n` +
          `${statusLine}\n\n` +
          `**1️⃣ แบบมินิเกม (ถอดรหัสหีบสมบัติ 3 หลัก)**\n` +
          `> ทายรหัสลับตัวเลข 3 หลักให้ถูกต้องภายใน 4 ครั้ง รับเงินรางวัลทันที ${currencyIcon} **\`${minigameReward.toLocaleString()}\`** ${currencyName}\n\n` +
          `**2️⃣ แบบตอบคำถาม (สะสมแต้มเด็กดี)**\n` +
          `> สุ่มตอบคำถามวัดความรู้รอบตัวและกติกา 1 ข้อ ตอบถูกรับ **\`+${quizPointsReward}\` แต้มเด็กดี** *(มีคำถามในคลัง ${questionsCount} ข้อ)*`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('daily_start_minigame')
          .setLabel(`🎮 เลือกมินิเกม (+${minigameReward.toLocaleString()} ${currencyName})`.slice(0, 80))
          .setStyle(ButtonStyle.Primary)
          .setDisabled(alreadyDoneToday),
        new ButtonBuilder()
          .setCustomId('daily_start_quiz')
          .setLabel(`📚 เลือกตอบคำถาม (+${quizPointsReward} แต้มเด็กดี)`.slice(0, 80))
          .setStyle(ButtonStyle.Success)
          .setDisabled(alreadyDoneToday || questionsCount === 0)
      )
    );

  return container;
}

export async function handleDailyInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const char = await getActiveCharacter(guildId, userId, interaction.member);

  if (!char) {
    return interaction.reply({
      content: '⚠️ คุณยังไม่มีตัวละครที่อนุมัติ กรุณาสร้างตัวละครก่อนทำภารกิจรายวัน',
      flags: [MessageFlags.Ephemeral],
    });
  }

  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const dqCfg = config?.dailyQuestSettings || {};
  const minigameReward = dqCfg.minigameReward ?? 150;
  const quizPointsReward = dqCfg.quizPointsReward ?? 1;
  const todayKey = getBangkokDateKey();

  const record = await DailyQuest.findOneAndUpdate(
    { guildId, characterId: char._id },
    { $setOnInsert: { userId, goodKidPoints: 0 } },
    { upsert: true, new: true }
  );

  // ============================================================================
  // 1. เริ่มหรือเล่นต่อมินิเกมถอดรหัส 3 หลัก
  // ============================================================================
  if (interaction.isButton() && interaction.customId === 'daily_start_minigame') {
    if (record.lastCompletedDate === todayKey) {
      return interaction.reply({
        content: `⏳ วันนี้ตัวละคร **${char.name}** ทำภารกิจรายวันไปแล้วครับ (รีเซ็ตเวลา 00:00 น. เวลาไทย)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const sessionKey = `${guildId}:${char._id}`;
    let session = activeSessions.get(sessionKey);
    if (!session || session.type !== 'minigame' || session.dateKey !== todayKey) {
      const secret = String(crypto.randomInt(0, 1000)).padStart(3, '0');
      session = { type: 'minigame', dateKey: todayKey, secret, attempts: [] };
      activeSessions.set(sessionKey, session);
    }

    const historyText = session.attempts.length
      ? session.attempts
          .map((a, idx) => `ครั้งที่ ${idx + 1}: \`[ ${a.guess.split('').join(' ')} ]\` ➔ ${a.hint}`)
          .join('\n')
      : '*ยังไม่มีประวัติการทาย กดปุ่มด้านล่างเพื่อใส่ตัวเลข 3 หลัก*';

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('daily_minigame_guess_btn')
        .setLabel(`🔐 กรอกรหัส 3 หลัก (เหลือโอกาส ${4 - session.attempts.length}/4 ครั้ง)`)
        .setStyle(ButtonStyle.Primary)
    );

    const card = buildSimpleV2Card(
      0x3b82f6,
      `### 🎮 มินิเกม: ถอดรหัสหีบสมบัติ 3 หลัก\n` +
        `• **เป้าหมาย:** ทายเลขรหัสลับ 3 หลัก (\`000\` - \`999\`) ให้ถูกต้องภายใน **4 ครั้ง**\n` +
        `• **ความหมายสัญลักษณ์:** 🟩 = ถูกตัวเลขและถูกตำแหน่ง | 🟨 = มีเลขนี้แต่ผิดตำแหน่ง | ⬛ = ไม่มีเลขนี้\n\n` +
        `📜 **ประวัติการทายของคุณ:**\n${historyText}`,
      row
    );

    return interaction.update({
      components: [card],
      flags: [MessageFlags.IsComponentsV2],
    });
  }

  if (interaction.isButton() && interaction.customId === 'daily_minigame_guess_btn') {
    const modal = new ModalBuilder()
      .setCustomId('daily_modal:minigame_guess')
      .setTitle('🔐 กรอกรหัสผ่าน 3 หลัก (000 - 999)')
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('code_input')
            .setLabel('ใส่ตัวเลข 3 หลัก (เช่น 482)')
            .setStyle(TextInputStyle.Short)
            .setMinLength(3)
            .setMaxLength(3)
            .setPlaceholder('000 - 999')
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  if (interaction.isModalSubmit() && interaction.customId === 'daily_modal:minigame_guess') {
    if (record.lastCompletedDate === todayKey) {
      return interaction.reply({
        content: '⏳ วันนี้คุณทำภารกิจรายวันเสร็จสิ้นไปแล้วครับ',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const sessionKey = `${guildId}:${char._id}`;
    const session = activeSessions.get(sessionKey);
    if (!session || session.type !== 'minigame' || session.dateKey !== todayKey) {
      return interaction.reply({
        content: '⚠️ เซสชันมินิเกมหมดอายุ กรุณาพิมพ์ `/ภารกิจรายวัน` ใหม่อีกครั้ง',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const rawGuess = interaction.fields.getTextInputValue('code_input').trim();
    if (!/^\d{3}$/.test(rawGuess)) {
      return interaction.reply({
        content: '❌ กรุณากรอกเฉพาะตัวเลข 3 หลักเท่านั้น (เช่น `059` หรือ `724`)',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const hint = evaluateCodeGuess(session.secret, rawGuess);
    session.attempts.push({ guess: rawGuess, hint });

    // กรณีทายถูก!
    if (rawGuess === session.secret) {
      activeSessions.delete(sessionKey);
      record.lastCompletedDate = todayKey;
      record.lastCompletedType = 'minigame';
      await record.save();

      const wallet = await CharacterWallet.findOneAndUpdate(
        { characterId: char._id, guildId },
        { $inc: { balance: minigameReward }, $setOnInsert: { userId } },
        { upsert: true, new: true }
      );

      const card = buildSimpleV2Card(
        0x22c55e,
        `### 🎉 ปลดล็อกหีบสมบัติสำเร็จ! รหัสที่ถูกต้องคือ **\`${session.secret}\`**\n` +
          `> • ตัวละคร **${char.name}** ได้รับรางวัลภารกิจรายวัน: ${currencyIcon} **\`+${minigameReward.toLocaleString()}\`** ${currencyName}\n` +
          `> • ยอดเงินคงเหลือปัจจุบัน: ${currencyIcon} \`${wallet.balance.toLocaleString()}\` ${currencyName}\n` +
          `> • ภารกิจรายวันของวันนี้เสร็จสิ้นแล้ว (รีเซ็ตใหม่เวลา 00:00 น. เวลาไทย)`
      );

      return interaction.update({
        components: [card],
        flags: [MessageFlags.IsComponentsV2],
      });
    }

    // กรณีใช้ครบ 4 ครั้งแล้วยังไม่ถูก
    if (session.attempts.length >= 4) {
      activeSessions.delete(sessionKey);
      record.lastCompletedDate = todayKey;
      record.lastCompletedType = 'minigame';
      await record.save();

      const historyText = session.attempts
        .map((a, idx) => `ครั้งที่ ${idx + 1}: \`[ ${a.guess.split('').join(' ')} ]\` ➔ ${a.hint}`)
        .join('\n');

      const card = buildSimpleV2Card(
        0xef4444,
        `### 💥 เสียใจด้วย! หีบสมบัติล็อกถาวรแล้ว *(ใช้โอกาสครบ 4 ครั้ง)*\n` +
          `🔑 รหัสที่ถูกต้องคือ **\`${session.secret}\`**\n\n` +
          `📜 **ประวัติการทายของคุณ:**\n${historyText}\n\n` +
          `> *ใช้สิทธิ์ภารกิจรายวันของวันนี้ไปแล้ว กลับมาลองใหม่พรุ่งนี้เวลา 00:00 น. (เวลาไทย) นะครับ!*`
      );

      return interaction.update({
        components: [card],
        flags: [MessageFlags.IsComponentsV2],
      });
    }

    const historyText = session.attempts
      .map((a, idx) => `ครั้งที่ ${idx + 1}: \`[ ${a.guess.split('').join(' ')} ]\` ➔ ${a.hint}`)
      .join('\n');

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('daily_minigame_guess_btn')
        .setLabel(`🔐 ทายครั้งต่อไป (เหลือโอกาส ${4 - session.attempts.length}/4 ครั้ง)`)
        .setStyle(ButtonStyle.Primary)
    );

    const card = buildSimpleV2Card(
      0x3b82f6,
      `### 🎮 มินิเกม: ถอดรหัสหีบสมบัติ 3 หลัก\n` +
        `• **ความหมายสัญลักษณ์:** 🟩 = ถูกตัวเลขและถูกตำแหน่ง | 🟨 = มีเลขนี้แต่ผิดตำแหน่ง | ⬛ = ไม่มีเลขนี้\n\n` +
        `📜 **ประวัติการทายของคุณ:**\n${historyText}`,
      row
    );

    return interaction.update({
      components: [card],
      flags: [MessageFlags.IsComponentsV2],
    });
  }

  // ============================================================================
  // 2. เริ่มภารกิจตอบคำถามสะสมแต้มเด็กดี
  // ============================================================================
  if (interaction.isButton() && interaction.customId === 'daily_start_quiz') {
    if (record.lastCompletedDate === todayKey) {
      return interaction.reply({
        content: `⏳ วันนี้ตัวละคร **${char.name}** ทำภารกิจรายวันไปแล้วครับ (รีเซ็ตเวลา 00:00 น. เวลาไทย)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const questions = dqCfg.questions || [];
    if (!questions.length) {
      return interaction.reply({
        content: '⚠️ ยังไม่มีคำถามในระบบ กรุณาแจ้งสตาฟให้เพิ่มคำถามก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const sessionKey = `${guildId}:${char._id}`;
    let session = activeSessions.get(sessionKey);
    if (!session || session.type !== 'quiz' || session.dateKey !== todayKey) {
      const qIdx = crypto.randomInt(0, questions.length);
      session = { type: 'quiz', dateKey: todayKey, qIdx };
      activeSessions.set(sessionKey, session);
    }

    const qObj = questions[session.qIdx] || questions[0];
    const labels = ['ก', 'ข', 'ค', 'ง'];

    const choiceButtons = qObj.choices.slice(0, 4).map((choiceText, i) =>
      new ButtonBuilder()
        .setCustomId(`daily_quiz_ans:${i}`)
        .setLabel(`${labels[i]}. ${choiceText}`.slice(0, 80))
        .setStyle(ButtonStyle.Secondary)
    );

    const card = buildSimpleV2Card(
      0x10b981,
      `### 📚 ภารกิจตอบคำถามสะสมแต้มเด็กดี\n` +
        `❓ **คำถาม:** ${qObj.question}\n\n` +
        qObj.choices
          .slice(0, 4)
          .map((c, i) => `**${labels[i]}.** ${c}`)
          .join('\n') +
        `\n\n> *เลือกคำตอบที่ถูกต้องเพียง 1 ครั้ง เพื่อรับ **+${quizPointsReward} แต้มเด็กดี***`,
      new ActionRowBuilder().addComponents(choiceButtons)
    );

    return interaction.update({
      components: [card],
      flags: [MessageFlags.IsComponentsV2],
    });
  }

  if (interaction.isButton() && interaction.customId.startsWith('daily_quiz_ans:')) {
    if (record.lastCompletedDate === todayKey) {
      return interaction.reply({
        content: '⏳ วันนี้คุณทำภารกิจรายวันเสร็จสิ้นไปแล้วครับ',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const pickedIdx = parseInt(interaction.customId.split(':')[1], 10);
    const sessionKey = `${guildId}:${char._id}`;
    const session = activeSessions.get(sessionKey);
    const questions = dqCfg.questions || [];

    if (!session || session.type !== 'quiz' || session.dateKey !== todayKey || !questions.length) {
      return interaction.reply({
        content: '⚠️ เซสชันคำถามหมดอายุ กรุณาพิมพ์ `/ภารกิจรายวัน` ใหม่อีกครั้ง',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const qObj = questions[session.qIdx] || questions[0];
    const labels = ['ก', 'ข', 'ค', 'ง'];
    const isCorrect = pickedIdx === qObj.answerIndex;

    activeSessions.delete(sessionKey);
    record.lastCompletedDate = todayKey;
    record.lastCompletedType = 'quiz';

    if (isCorrect) {
      record.goodKidPoints += quizPointsReward;
      await record.save();

      const card = buildSimpleV2Card(
        0x22c55e,
        `### 🌟 ตอบถูกต้อง! เก่งมาก!\n` +
          `> • **คำถาม:** ${qObj.question}\n` +
          `> • **คำตอบที่ถูก:** ${labels[qObj.answerIndex]}. ${qObj.choices[qObj.answerIndex]}\n` +
          `> • ตัวละคร **${char.name}** ได้รับ **\`+${quizPointsReward}\` แต้มเด็กดี** (รวมสะสมทั้งหมด: **\`${record.goodKidPoints.toLocaleString()}\`** แต้ม)\n` +
          `> • ภารกิจรายวันของวันนี้เสร็จสิ้นแล้ว (รีเซ็ตใหม่เวลา 00:00 น. เวลาไทย)`
      );

      return interaction.update({
        components: [card],
        flags: [MessageFlags.IsComponentsV2],
      });
    }

    await record.save();
    const card = buildSimpleV2Card(
      0xef4444,
      `### ❌ ตอบผิด! น่าเสียดาย\n` +
        `> • **คำถาม:** ${qObj.question}\n` +
        `> • **คำตอบที่คุณเลือก:** ${labels[pickedIdx]}. ${qObj.choices[pickedIdx] || '-'}\n` +
        `> • **เฉลยที่ถูกต้องคือ:** ${labels[qObj.answerIndex]}. ${qObj.choices[qObj.answerIndex]}\n` +
        `> • แต้มเด็กดีสะสมคงเหลือ: **\`${record.goodKidPoints.toLocaleString()}\`** แต้ม *(กลับมาตอบใหม่พรุ่งนี้เวลา 00:00 น. เวลาไทย)*`
    );

    return interaction.update({
      components: [card],
      flags: [MessageFlags.IsComponentsV2],
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('ภารกิจรายวัน')
    .setDescription('ทำภารกิจรายวัน (เลือกมินิเกมรับเงิน หรือ ตอบคำถามสะสมแต้มเด็กดี ได้ 1 ครั้งต่อวัน)'),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const userId = interaction.user.id;
    const config = await GuildConfig.findOne({ guildId });

    if (!config) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า กรุณาพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const char = await getActiveCharacter(guildId, userId, interaction.member);
    if (!char) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่อนุมัติ กรุณาสร้างตัวละครผ่านคำสั่ง `/ตัวละคร` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const panel = await buildDailyPanel(guildId, userId, char, config);
    return interaction.reply({
      components: [panel],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};