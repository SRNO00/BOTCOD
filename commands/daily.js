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
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import CharacterWallet from '../models/CharacterWallet.js';
import DailyQuest from '../models/DailyQuest.js';
import { getActiveCharacter } from './char.js';

const DEFAULT_QUESTIONS = [
  {
    question: 'ถ้าเจอผู้เล่นใหม่กำลังสับสนระบบในเซิร์ฟเวอร์ ควรทำอย่างไร?',
    choices: [
      'แนะนำวิธีใช้งานเบื้องต้นอย่างสุภาพ',
      'แกล้งหลอกให้โอนเงินทั้งหมดให้เรา',
      'เมินเฉยและด่าซ้ำ',
      'สแปมข้อความรัวๆ ใส่',
    ],
    answerIndex: 0,
  },
  {
    question: 'การโรลเพลย์ (Roleplay) ที่ดีควรคำนึงถึงสิ่งใดเป็นสำคัญ?',
    choices: [
      'เอาชนะทุกสถานการณ์โดยไม่สนเหตุผล (Godmodding)',
      'เคารพกติกา เนื้อเรื่อง และความรู้สึกของผู้เล่นอื่น',
      'นำข้อมูลนอกบทบาท (OOC) มาใช้เอาเปรียบในบทบาท (IC)',
      'พิมพ์คำหยาบคายใส่คนอื่นตลอดเวลา',
    ],
    answerIndex: 1,
  },
  {
    question: 'เมื่อตัวละครได้รับบาดเจ็บหนักจากการต่อสู้ในโรล ควรทำอย่างไร?',
    choices: [
      'ทำเป็นไม่รู้สึกอะไรแล้ววิ่งหนีไปทันที',
      'โรลเพลย์อาการบาดเจ็บตามความสมจริงหรือไปรักษาตัว',
      'ลบบัญชีตัวละครทิ้งทันที',
      'โวยวายใส่สตาฟในช่องแชทหลัก',
    ],
    answerIndex: 1,
  },
];

const CARD_ICON_POOLS = [
  ['⚔️', '🛡️', '💎'],
  ['🧪', '📜', '👑'],
  ['🔥', '💧', '🌿'],
  ['🍎', '🍇', '🍒'],
  ['🐱', '🐶', '🦊'],
];

// เก็บสถานะกระดานไพ่ 6 ใบ และข้อคำถามของวันนี้ชั่วคราวในหน่วยความจำ
const memoryGameState = new Map();
const dailyQuizIndexState = new Map();

function getTodayBangkokKey() {
  const now = new Date();
  const bangkokMs = now.getTime() + 7 * 60 * 60 * 1000;
  const bkkDate = new Date(bangkokMs);
  const y = bkkDate.getUTCFullYear();
  const m = String(bkkDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bkkDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getSecondsUntilMidnightBangkok() {
  const now = new Date();
  const bangkokMs = now.getTime() + 7 * 60 * 60 * 1000;
  const bkkDate = new Date(bangkokMs);
  const nextMidnightBkk = Date.UTC(
    bkkDate.getUTCFullYear(),
    bkkDate.getUTCMonth(),
    bkkDate.getUTCDate() + 1,
    0,
    0,
    0
  );
  return Math.max(1, Math.floor((nextMidnightBkk - bangkokMs) / 1000));
}

function formatCountdown(totalSec) {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return `${hrs} ชั่วโมง ${mins} นาที`;
}

function createShuffledBoard() {
  const pool = CARD_ICON_POOLS[crypto.randomInt(0, CARD_ICON_POOLS.length)];
  const cards = [...pool, ...pool];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

async function getOrCreateDailyRecord(guildId, userId, characterId) {
  const todayKey = getTodayBangkokKey();
  let record = await DailyQuest.findOne({ guildId, characterId });
  if (!record) {
    record = await DailyQuest.create({
      guildId,
      userId,
      characterId,
      goodKidPoints: 0,
      lastCompletedDate: '',
      lastCompletedType: '',
    });
  } else if (record.lastCompletedDate && record.lastCompletedDate !== todayKey) {
    // ขึ้นวันใหม่แล้ว รีเซ็ตสถานะการทำภารกิจของเมื่อวาน
    record.lastCompletedDate = '';
    record.lastCompletedType = '';
    await record.save();
  }
  return record;
}

function buildMemoryBoardRows(charId, gameState, disableAll = false) {
  const { cards, matched, flipped, mismatch } = gameState;
  const rows = [];

  for (let r = 0; r < 2; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 3; c++) {
      const idx = r * 3 + c;
      const isMatched = matched.includes(idx);
      const isFlipped = flipped.includes(idx);
      const isMismatch = mismatch.includes(idx);

      let label = '🃏';
      let style = ButtonStyle.Secondary;
      let disabled = disableAll;

      if (isMatched) {
        label = cards[idx];
        style = ButtonStyle.Success;
        disabled = true;
      } else if (isMismatch) {
        label = cards[idx];
        style = ButtonStyle.Danger;
      } else if (isFlipped) {
        label = cards[idx];
        style = ButtonStyle.Primary;
        disabled = true;
      }

      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`daily_mem_flip:${charId}:${idx}`)
          .setLabel(label)
          .setStyle(style)
          .setDisabled(disabled)
      );
    }
    rows.push(row);
  }
  return rows;
}

export async function buildDailyPanel(guildId, userId, char, config) {
  const record = await getOrCreateDailyRecord(guildId, userId, char._id);
  const todayKey = getTodayBangkokKey();
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const minigameReward = config?.dailyQuestSettings?.minigameReward ?? 150;
  const quizPointsReward = config?.dailyQuestSettings?.quizPointsReward ?? 1;
  const countdownText = formatCountdown(getSecondsUntilMidnightBangkok());

  const isDoneToday = record.lastCompletedDate === todayKey && Boolean(record.lastCompletedType);
  const minigameDoneToday = isDoneToday && record.lastCompletedType === 'minigame';
  const quizDoneToday = isDoneToday && record.lastCompletedType === 'quiz';

  let mgStatus;
  if (minigameDoneToday) {
    mgStatus = `✅ **เลือกทำภารกิจนี้แล้ววันนี้** *(รับเงินรางวัล ${currencyIcon} \`${minigameReward.toLocaleString()}\` ${currencyName} เรียบร้อย)*`;
  } else if (quizDoneToday) {
    mgStatus = `🔒 **ปิดรับสิทธิ์วันนี้** *(เนื่องจากคุณเลือกทำภารกิจตอบคำถามไปแล้ว)*`;
  } else {
    mgStatus = `⬜ **เลือกได้** *(รางวัลการันตี 100%: ${currencyIcon} \`${minigameReward.toLocaleString()}\` ${currencyName})*`;
  }

  let qzStatus;
  if (quizDoneToday) {
    qzStatus = `✅ **เลือกทำภารกิจนี้แล้ววันนี้** *(รับ \`+${quizPointsReward}\` แต้มเด็กดีเรียบร้อย)*`;
  } else if (minigameDoneToday) {
    qzStatus = `🔒 **ปิดรับสิทธิ์วันนี้** *(เนื่องจากคุณเลือกเล่นมินิเกมรับเงินไปแล้ว)*`;
  } else {
    qzStatus = `⬜ **เลือกได้** *(รางวัล: \`+${quizPointsReward}\` แต้มเด็กดี)*`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0x10b981)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 📅 ภารกิจรายวัน (Daily Quests)\n` +
          `👤 **ตัวละคร:** ${char.name} (<@${userId}>)\n` +
          `🌟 **แต้มเด็กดีสะสมทั้งหมด:** **\`${(record.goodKidPoints || 0).toLocaleString()}\`** แต้ม\n` +
          `⏳ **รีเซ็ตภารกิจรอบถัดไปในอีก:** \`${countdownText}\` *(เวลา 00:00 น. เวลาไทย)*\n` +
          `📌 **กติกา:** เลือกทำได้เพียง **1 อย่างต่อวันเท่านั้น** *(รับเงิน หรือ รับแต้มเด็กดี)*\n\n` +
          `1️⃣ **มินิเกมจับคู่ไพ่ความจำ (6 ใบ / 3 คู่)**\n` +
          `> ${mgStatus}\n\n` +
          `2️⃣ **ตอบคำถามประจำวัน (รับแต้มเด็กดี)**\n` +
          `> ${qzStatus}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`daily_start_minigame:${char._id}`)
        .setLabel(
          minigameDoneToday
            ? '✅ เลือกเล่นมินิเกมแล้ว'
            : isDoneToday
              ? '🔒 ใช้สิทธิ์วันนี้แล้ว'
              : '🃏 เล่นมินิเกมจับคู่ไพ่ (รับเงิน)'
        )
        .setStyle(isDoneToday ? ButtonStyle.Secondary : ButtonStyle.Success)
        .setDisabled(isDoneToday),
      new ButtonBuilder()
        .setCustomId(`daily_start_quiz:${char._id}`)
        .setLabel(
          quizDoneToday
            ? '✅ เลือกตอบคำถามแล้ว'
            : isDoneToday
              ? '🔒 ใช้สิทธิ์วันนี้แล้ว'
              : '❓ ตอบคำถาม (รับแต้มเด็กดี)'
        )
        .setStyle(isDoneToday ? ButtonStyle.Secondary : ButtonStyle.Primary)
        .setDisabled(isDoneToday),
      new ButtonBuilder()
        .setCustomId(`daily_refresh:${char._id}`)
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return container;
}

export async function handleDailyInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const todayKey = getTodayBangkokKey();

  if (interaction.isButton()) {
    // รีเฟรชหน้าภารกิจรายวัน
    if (interaction.customId.startsWith('daily_refresh:')) {
      const char = await getActiveCharacter(guildId, userId);
      if (!char) {
        return interaction.reply({ content: '⚠️ ไม่พบตัวละครที่ใช้งานอยู่', flags: [MessageFlags.Ephemeral] });
      }
      const container = await buildDailyPanel(guildId, userId, char, config);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // เริ่มมินิเกมจับคู่ไพ่ 6 ใบ (3 คู่)
    if (interaction.customId.startsWith('daily_start_minigame:')) {
      const charId = interaction.customId.split(':')[1];
      const record = await getOrCreateDailyRecord(guildId, userId, charId);

      if (record.lastCompletedDate === todayKey && record.lastCompletedType) {
        return interaction.reply({
          content: '✅ คุณใช้สิทธิ์ทำภารกิจรายวันของวันนี้ไปแล้ว (เลือกได้เพียง 1 อย่างต่อวัน) กรุณารอรีเซ็ตเวลา 00:00 น. ครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const stateKey = `${guildId}:${charId}`;
      const gameState = {
        cards: createShuffledBoard(),
        matched: [],
        flipped: [],
        mismatch: [],
        moves: 0,
      };
      memoryGameState.set(stateKey, gameState);

      const minigameReward = config?.dailyQuestSettings?.minigameReward ?? 150;
      const boardRows = buildMemoryBoardRows(charId, gameState, false);

      return interaction.reply({
        content:
          `### 🃏 มินิเกมจับคู่ไพ่ความจำ (6 ใบ / 3 คู่)\n` +
          `• กติกา: กดเปิดไพ่ทีละใบเพื่อจับคู่สัญลักษณ์ที่เหมือนกันให้ครบทั้ง **3 คู่** *(ไม่จำกัดจำนวนครั้งที่เปิด การันตีรับเงินรางวัล 100%)*\n` +
          `• รางวัลเมื่อจับคู่ครบ: ${currencyIcon} **\`${minigameReward.toLocaleString()}\`** ${currencyName}\n` +
          `• ความคืบหน้า: จับคู่ได้แล้ว **\`0 / 3\`** คู่`,
        components: boardRows,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // กดเปิดไพ่แต่ละใบในกระดาน
    if (interaction.customId.startsWith('daily_mem_flip:')) {
      const [, charId, idxStr] = interaction.customId.split(':');
      const cardIdx = parseInt(idxStr, 10);
      const stateKey = `${guildId}:${charId}`;

      const record = await getOrCreateDailyRecord(guildId, userId, charId);
      if (record.lastCompletedDate === todayKey && record.lastCompletedType) {
        return interaction.update({
          content: '✅ คุณใช้สิทธิ์ทำภารกิจรายวันของวันนี้ไปแล้วครับ',
          components: [],
        });
      }

      let gameState = memoryGameState.get(stateKey);
      if (!gameState) {
        gameState = {
          cards: createShuffledBoard(),
          matched: [],
          flipped: [],
          mismatch: [],
          moves: 0,
        };
        memoryGameState.set(stateKey, gameState);
      }

      // ถ้ากำลังแสดงคู่ที่เปิดผิดจากรอบก่อน ให้คว่ำคู่เก่ากลับก่อนแล้วเปิดใบใหม่ที่เพิ่งกด
      if (gameState.mismatch.length > 0) {
        gameState.mismatch = [];
        gameState.flipped = [];
      }

      if (gameState.matched.includes(cardIdx) || gameState.flipped.includes(cardIdx)) {
        return interaction.deferUpdate();
      }

      gameState.flipped.push(cardIdx);
      gameState.moves += 1;

      const minigameReward = config?.dailyQuestSettings?.minigameReward ?? 150;

      // เปิดใบที่ 1
      if (gameState.flipped.length === 1) {
        const boardRows = buildMemoryBoardRows(charId, gameState, false);
        return interaction.update({
          content:
            `### 🃏 มินิเกมจับคู่ไพ่ความจำ (6 ใบ / 3 คู่)\n` +
            `• เปิดไพ่ใบแรกได้ **${gameState.cards[cardIdx]}** — กรุณากดเลือกเปิดไพ่ใบที่ 2 เพื่อจับคู่!\n` +
            `• ความคืบหน้า: จับคู่ได้แล้ว **\`${gameState.matched.length / 2} / 3\`** คู่ *(จำนวนครั้งที่เปิด: ${gameState.moves})*`,
          components: boardRows,
        });
      }

      // เปิดครบ 2 ใบ -> ตรวจว่าตรงคู่หรือไม่
      const [firstIdx, secondIdx] = gameState.flipped;
      const isPairMatch = gameState.cards[firstIdx] === gameState.cards[secondIdx];

      if (isPairMatch) {
        gameState.matched.push(firstIdx, secondIdx);
        gameState.flipped = [];

        // ครบทั้ง 3 คู่ (6 ใบ) -> จบเกม บันทึกโควต้า และแจกเงินรางวัลทันที!
        if (gameState.matched.length >= 6) {
          record.lastCompletedDate = todayKey;
          record.lastCompletedType = 'minigame';
          await record.save();
          memoryGameState.delete(stateKey);

          const wallet = await CharacterWallet.findOneAndUpdate(
            { characterId: charId, guildId },
            { $inc: { balance: minigameReward }, $setOnInsert: { userId } },
            { upsert: true, new: true }
          );

          const finalRows = buildMemoryBoardRows(charId, gameState, true);

          return interaction.update({
            content:
              `🎉 **จับคู่ไพ่ครบทั้ง 3 คู่สำเร็จแล้ว!** *(เปิดทั้งหมด ${gameState.moves} ครั้ง)*\n` +
              `💰 ได้รับเงินรางวัลภารกิจรายวัน: ${currencyIcon} **+${minigameReward.toLocaleString()}** ${currencyName}\n` +
              `💳 ยอดเงินคงเหลือในกระเป๋า: ${currencyIcon} \`${wallet.balance.toLocaleString()}\` ${currencyName}\n` +
              `*(ใช้สิทธิ์ภารกิจรายวันของวันนี้เรียบร้อยแล้ว)*`,
            components: finalRows,
          });
        }

        const boardRows = buildMemoryBoardRows(charId, gameState, false);
        return interaction.update({
          content:
            `### 🃏 มินิเกมจับคู่ไพ่ความจำ (6 ใบ / 3 คู่)\n` +
            `✨ **จับคู่สำเร็จ! (${gameState.cards[firstIdx]} ${gameState.cards[secondIdx]})** — กดเปิดไพ่ใบต่อไปได้เลย!\n` +
            `• ความคืบหน้า: จับคู่ได้แล้ว **\`${gameState.matched.length / 2} / 3\`** คู่ *(จำนวนครั้งที่เปิด: ${gameState.moves})*`,
          components: boardRows,
        });
      }

      // ไม่ตรงคู่ -> โชว์สีแดงให้จำตำแหน่ง แล้วกดเปิดใบถัดไปไพ่จะคว่ำกลับอัตโนมัติ
      gameState.mismatch = [firstIdx, secondIdx];
      gameState.flipped = [];

      const boardRows = buildMemoryBoardRows(charId, gameState, false);
      return interaction.update({
        content:
          `### 🃏 มินิเกมจับคู่ไพ่ความจำ (6 ใบ / 3 คู่)\n` +
          `❌ **ยังไม่ตรงคู่!** (${gameState.cards[firstIdx]} กับ ${gameState.cards[secondIdx]}) — จำตำแหน่งไว้แล้วกดเปิดไพ่ใบถัดไปได้เลย\n` +
          `• ความคืบหน้า: จับคู่ได้แล้ว **\`${gameState.matched.length / 2} / 3\`** คู่ *(จำนวนครั้งที่เปิด: ${gameState.moves})*`,
        components: boardRows,
      });
    }

    // เริ่มตอบคำถามประจำวัน (รับแต้มเด็กดี)
    if (interaction.customId.startsWith('daily_start_quiz:')) {
      const charId = interaction.customId.split(':')[1];
      const record = await getOrCreateDailyRecord(guildId, userId, charId);

      if (record.lastCompletedDate === todayKey && record.lastCompletedType) {
        return interaction.reply({
          content: '✅ คุณใช้สิทธิ์ทำภารกิจรายวันของวันนี้ไปแล้ว (เลือกได้เพียง 1 อย่างต่อวัน) กรุณารอรีเซ็ตเวลา 00:00 น. ครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const customQuestions = config?.dailyQuestSettings?.questions || [];
      const pool = customQuestions.length > 0 ? customQuestions : DEFAULT_QUESTIONS;

      const quizKey = `${guildId}:${charId}:${todayKey}`;
      let qIdx = dailyQuizIndexState.get(quizKey);
      if (qIdx === undefined || qIdx < 0 || qIdx >= pool.length) {
        qIdx = crypto.randomInt(0, pool.length);
        dailyQuizIndexState.set(quizKey, qIdx);
      }

      const qObj = pool[qIdx];
      const choicesText = qObj.choices
        .map((c, idx) => `**${idx + 1}.** ${c}`)
        .join('\n');

      const row = new ActionRowBuilder().addComponents(
        qObj.choices.map((_, idx) =>
          new ButtonBuilder()
            .setCustomId(`daily_answer_quiz:${charId}:${idx}`)
            .setLabel(`ข้อที่ ${idx + 1}`)
            .setStyle(ButtonStyle.Primary)
        )
      );

      return interaction.reply({
        content:
          `### ❓ คำถามประจำวัน (รับแต้มเด็กดี)\n` +
          `> **${qObj.question}**\n\n` +
          `${choicesText}`,
        components: [row],
        flags: [MessageFlags.Ephemeral],
      });
    }

    // ตรวจคำตอบประจำวัน
    if (interaction.customId.startsWith('daily_answer_quiz:')) {
      const [, charId, ansIdxStr] = interaction.customId.split(':');
      const chosenIdx = parseInt(ansIdxStr, 10);
      const record = await getOrCreateDailyRecord(guildId, userId, charId);

      if (record.lastCompletedDate === todayKey && record.lastCompletedType) {
        return interaction.update({
          content: '✅ คุณใช้สิทธิ์ทำภารกิจรายวันของวันนี้ไปแล้วครับ',
          components: [],
        });
      }

      const customQuestions = config?.dailyQuestSettings?.questions || [];
      const pool = customQuestions.length > 0 ? customQuestions : DEFAULT_QUESTIONS;
      const quizKey = `${guildId}:${charId}:${todayKey}`;
      const savedIdx = dailyQuizIndexState.get(quizKey);
      const qIdx =
        savedIdx !== undefined && savedIdx >= 0 && savedIdx < pool.length
          ? savedIdx
          : 0;
      const qObj = pool[qIdx];

      record.lastCompletedDate = todayKey;
      record.lastCompletedType = 'quiz';
      dailyQuizIndexState.delete(quizKey);

      const quizPointsReward = config?.dailyQuestSettings?.quizPointsReward ?? 1;

      if (chosenIdx === qObj.answerIndex) {
        record.goodKidPoints = (record.goodKidPoints || 0) + quizPointsReward;
        await record.save();

        return interaction.update({
          content:
            `🎉 **ตอบถูกต้อง!** (${qObj.choices[qObj.answerIndex]})\n` +
            `🌟 ได้รับ **+${quizPointsReward} แต้มเด็กดี**! *(แต้มเด็กดีสะสมทั้งหมด: **\`${record.goodKidPoints.toLocaleString()}\`** แต้ม)*\n` +
            `*(ใช้สิทธิ์ภารกิจรายวันของวันนี้เรียบร้อยแล้ว)*`,
          components: [],
        });
      }

      await record.save();
      return interaction.update({
        content:
          `❌ **ตอบผิด!** คำตอบที่ถูกต้องคือ: **${qObj.choices[qObj.answerIndex]}**\n` +
          `*(วันนี้ไม่ได้รับแต้มเด็กดี สามารถกลับมาเลือกทำภารกิจใหม่ได้ในวันพรุ่งนี้หลังเวลา 00:00 น. ครับ)*`,
        components: [],
      });
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('ภารกิจรายวัน')
    .setDescription('ทำภารกิจรายวัน (เลือกเล่นมินิเกมรับเงิน หรือ ตอบคำถามรับแต้มเด็กดี)'),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const userId = interaction.user.id;
    const config = await GuildConfig.findOne({ guildId });

    if (!config) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า กรุณาแจ้งสตาฟพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const char = await getActiveCharacter(guildId, userId);
    if (!char) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาสร้างตัวละครผ่าน `/ลงทะเบียน` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildDailyPanel(guildId, userId, char, config);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};