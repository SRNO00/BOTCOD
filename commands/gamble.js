import crypto from 'node:crypto';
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
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { getActiveCharacter } from './char.js';

export const GAME_META = {
  blackjack: { name: 'Blackjack (ไพ่ 21)', icon: '🃏', desc: 'จั่วไพ่สู้แต้มกับเจ้ามือ ห้ามเกิน 21 แต้ม (สุ่มสำรับไพ่จริง)' },
  slot: { name: 'Slot Machine (สล็อต)', icon: '🎰', desc: 'หมุนวงล้อ 3 ช่อง ลุ้นสัญลักษณ์เรียงรับรางวัล' },
  russian: { name: 'Russian Roulette (รัสเซียนรูเล็ต)', icon: '🔫', desc: 'ลูกโม่ 6 นัด เล่นคนเดียวหรือตั้งวงดวลกับคนอื่นในห้อง' },
  hilow: { name: 'Lower or Higher (สูงหรือต่ำ)', icon: '🔼', desc: 'ทายไพ่ใบถัดไปว่าจะสูงกว่าหรือต่ำกว่าใบแรก' },
  roulette: { name: 'Roulette (รูเล็ต)', icon: '🎡', desc: 'สุ่มเลข 0-36 จริง (แทงสีแดง สีดำ หรือเลข 0)' },
  race: { name: 'Race (แข่งม้า)', icon: '🏇', desc: 'เลือกม้าแข่งหมายเลข 1-4 ลุ้นเข้าเส้นชัย' },
  shots: { name: 'Shots (ค็อกเทลมีพิษ)', icon: '🍸', desc: 'โฮสต์ใส่พิษ 3 จาก 5 แก้ว ผู้เล่น 2 คนผลัดกันหยิบ ใครโดนพิษแพ้!' },
};

const gambleSessions = new Map();
const rrLobbies = new Map();
const shotsLobbies = new Map();

// ฟังก์ชันสุ่มตัวเลขที่ยุติธรรมด้วย crypto.randomInt
function randInt(min, maxInclusive) {
  return crypto.randomInt(min, maxInclusive + 1);
}

function getSession(userId) {
  if (!gambleSessions.has(userId)) {
    gambleSessions.set(userId, {
      selectedGame: 'blackjack',
      betAmount: 0,
      activeRound: null,
    });
  }
  return gambleSessions.get(userId);
}

export function getGameConfig(config, gameKey) {
  const defaults = {
    blackjack: { minBet: 10, winRate: 48, payoutMultiplier: 2 },
    slot: { minBet: 10, winRate: 35, payoutMultiplier: 3 },
    russian: { minBet: 20, winRate: 83, payoutMultiplier: 1.5 },
    hilow: { minBet: 10, winRate: 50, payoutMultiplier: 1.9 },
    roulette: { minBet: 10, winRate: 47, payoutMultiplier: 2 },
    race: { minBet: 10, winRate: 25, payoutMultiplier: 3.5 },
    shots: { minBet: 50, winRate: 40, payoutMultiplier: 2 },
  };
  const saved = config?.gambleSettings?.[gameKey];
  return {
    minBet: saved?.minBet ?? defaults[gameKey].minBet,
    winRate: saved?.winRate ?? defaults[gameKey].winRate,
    payoutMultiplier: saved?.payoutMultiplier ?? defaults[gameKey].payoutMultiplier,
  };
}

const SUITS = ['♠️', '♥️', '♦️', '♣️'];
const RANKS = [
  { label: 'A', val: 11, num: 1 },
  { label: '2', val: 2, num: 2 },
  { label: '3', val: 3, num: 3 },
  { label: '4', val: 4, num: 4 },
  { label: '5', val: 5, num: 5 },
  { label: '6', val: 6, num: 6 },
  { label: '7', val: 7, num: 7 },
  { label: '8', val: 8, num: 8 },
  { label: '9', val: 9, num: 9 },
  { label: '10', val: 10, num: 10 },
  { label: 'J', val: 10, num: 11 },
  { label: 'Q', val: 10, num: 12 },
  { label: 'K', val: 10, num: 13 },
];

// สร้างและสับสำรับไพ่ 52 ใบจริง (Fisher-Yates Shuffle)
function createShuffledDeck() {
  const deck = [];
  for (const s of SUITS) {
    for (const r of RANKS) {
      deck.push({ text: `${r.label}${s}`, val: r.val, num: r.num });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function calcBjScore(cards) {
  let total = cards.reduce((acc, c) => acc + c.val, 0);
  let aces = cards.filter((c) => c.num === 1).length;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

// ============================================================================
// UI สำหรับเกม SHOTS (ค็อกเทลใดมีพิษ? โฮสต์ 1 + ผู้เล่น 2 คน)
// ============================================================================
function buildShotsLobbyContainer(lobby, statusLog = '') {
  const {
    hostId,
    hostCharName,
    bet,
    stakeNote,
    currencyIcon,
    currencyName,
    players,
    status,
    poisonIndices,
    pickedGlasses,
    turnIndex,
  } = lobby;

  const totalPot = bet * players.length;
  const stakeDisplay = stakeNote
    ? `\n🎁 **ของเดิมพันพิเศษ:** ${stakeNote}`
    : '';

  const playerLines = players.length
    ? players
        .map((p, idx) => {
          const isTurn = status === 'playing' && idx === turnIndex;
          let badge = '🟢';
          if (status === 'finished') {
            badge = p.poisoned ? '🤢💀 **[โดนยาพิษ — แพ้!]**' : '🏆 **[รอดชีวิต — ชนะ!]**';
          } else if (isTurn) {
            badge = '👉';
          }
          return `${badge} **ผู้เล่น #${idx + 1}:** **${p.charName}** (<@${p.userId}>)${isTurn ? ' **[ถึงคิวเลือกแก้ว!]**' : ''}`;
        })
        .join('\n')
    : '*ยังไม่มีผู้เล่นเข้าร่วม (ต้องการผู้เล่น 2 คน ไม่รวมโฮสต์)*';

  let phaseInfo = '';
  if (status === 'waiting') {
    phaseInfo = `\n\n⏳ **สถานะ:** รอผู้เล่นเข้าร่วมวง (\`${players.length}/2\` คน)`;
  } else if (status === 'host_setup') {
    phaseInfo =
      `\n\n🧪 **ขั้นตอนของโฮสต์ (<@${hostId}>):**\n` +
      `โฮสต์กำลังผสมค็อกเทล 5 แก้ว และแอบใส่ **ยาพิษ (ฤทธิ์อาเจียน + เพลีย + มึนเมา) จำนวน \`${poisonIndices.length}/3\` แก้ว**\n` +
      `*(เฉพาะโฮสต์เท่านั้นที่กดปุ่มเลือกใส่ยาพิษได้ ผู้เล่นจะไม่เห็นว่าแก้วไหนมีพิษ)*`;
  } else if (status === 'playing') {
    const currentPlayer = players[turnIndex];
    phaseInfo =
      `\n\n🍸 **ค็อกเทลทั้ง 5 แก้วพร้อมเสิร์ฟ!** *(มีพิษซ่อนอยู่ 3 แก้ว)*\n` +
      `🎯 ถึงคิวของ **${currentPlayer.charName}** (<@${currentPlayer.userId}>) กดเลือกหยิบแก้วด้านล่าง!`;
  }

  let content =
    `### 🍸 เกม Shots — ค็อกเทลใดมีพิษ?\n` +
    `🎩 **โฮสต์ (ผู้ผสมแก้ว):** **${hostCharName}** (<@${hostId}>) *(ไม่ร่วมลงเล่น)*\n` +
    `💰 **เงินเดิมพันคนละ:** ${currencyIcon} \`${bet.toLocaleString()}\` ${currencyName} | **เงินรางวัลรวม: ${currencyIcon} \`${totalPot.toLocaleString()}\` ${currencyName}**${stakeDisplay}\n\n` +
    `**รายชื่อผู้เข้าแข่งขัน (2 คน):**\n${playerLines}${phaseInfo}`;

  if (statusLog) {
    content += `\n\n${statusLog}`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(status === 'finished' ? 0x10b981 : 0x9333ea)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  if (status === 'waiting') {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('gamble_shots_join')
          .setLabel(`🙋 เข้าร่วมเล่น (${bet.toLocaleString()} ${currencyName})`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(players.length >= 2),
        new ButtonBuilder()
          .setCustomId('gamble_shots_cancel')
          .setLabel('❌ ยกเลิกวง (คืนเงิน)')
          .setStyle(ButtonStyle.Danger)
      )
    );
  } else if (status === 'host_setup') {
    // ปุ่มให้โฮสต์กดเลือกใส่ยาพิษ 3 จาก 5 แก้ว
    const glassButtons = [0, 1, 2, 3, 4].map((idx) => {
      const hasPoison = poisonIndices.includes(idx);
      return new ButtonBuilder()
        .setCustomId(`gamble_shots_poison_${idx}`)
        .setLabel(hasPoison ? `☠️ แก้ว #${idx + 1} (พิษ)` : `🍸 แก้ว #${idx + 1}`)
        .setStyle(hasPoison ? ButtonStyle.Danger : ButtonStyle.Secondary);
    });
    container.addActionRowComponents(new ActionRowBuilder().addComponents(glassButtons));

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('gamble_shots_random_poison')
          .setLabel('🎲 ให้ระบบสุ่มใส่พิษ 3 แก้ว')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('gamble_shots_serve')
          .setLabel(`🍸 เสิร์ฟค็อกเทลให้ผู้เล่น (${poisonIndices.length}/3 พิษ)`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(poisonIndices.length !== 3),
        new ButtonBuilder()
          .setCustomId('gamble_shots_cancel')
          .setLabel('❌ ยกเลิกวง')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  } else if (status === 'playing' || status === 'finished') {
    const glassButtons = [0, 1, 2, 3, 4].map((idx) => {
      const pickedBy = pickedGlasses[idx];
      const isPoison = poisonIndices.includes(idx);

      if (pickedBy) {
        return new ButtonBuilder()
          .setCustomId(`gamble_shots_pick_${idx}`)
          .setLabel(isPoison ? `☠️ แก้ว #${idx + 1} (มีพิษ!)` : `✅ แก้ว #${idx + 1} (ปลอดภัย)`)
          .setStyle(isPoison ? ButtonStyle.Danger : ButtonStyle.Success)
          .setDisabled(true);
      }

      if (status === 'finished') {
        return new ButtonBuilder()
          .setCustomId(`gamble_shots_pick_${idx}`)
          .setLabel(isPoison ? `☠️ แก้ว #${idx + 1} (พิษ)` : `🍸 แก้ว #${idx + 1} (ปกติ)`)
          .setStyle(isPoison ? ButtonStyle.Danger : ButtonStyle.Secondary)
          .setDisabled(true);
      }

      return new ButtonBuilder()
        .setCustomId(`gamble_shots_pick_${idx}`)
        .setLabel(`🍸 หยิบแก้ว #${idx + 1}`)
        .setStyle(ButtonStyle.Primary);
    });
    container.addActionRowComponents(new ActionRowBuilder().addComponents(glassButtons));
  }

  return container;
}

// ============================================================================
// UI สำหรับเกม RUSSIAN ROULETTE MULTIPLAYER
// ============================================================================
function buildMultiplayerLobbyContainer(lobby, statusLog = '') {
  const { currencyIcon, currencyName, bet, players, status, turnIndex, chamberIndex } = lobby;
  const totalPot = bet * players.length;

  const playerLines = players
    .map((p, idx) => {
      if (!p.alive) return `💀 ~~**${p.charName}** (<@${p.userId}>)~~ *(ตกรอบ)*`;
      const isTurn = status === 'playing' && idx === turnIndex;
      return `${isTurn ? '👉' : '🟢'} **${p.charName}** (<@${p.userId}>)${isTurn ? ' **[ถึงคิวเหนี่ยวไก!]**' : ''}`;
    })
    .join('\n');

  let content =
    `### 🔫 วงดวล Russian Roulette (ผู้เล่น ${players.length}/6 คน)\n` +
    `💰 ค่าเดิมพันคนละ: ${currencyIcon} \`${bet.toLocaleString()}\` ${currencyName} | **เงินกองกลางผู้ชนะ: ${currencyIcon} \`${totalPot.toLocaleString()}\` ${currencyName}**\n\n` +
    `**รายชื่อผู้ร่วมวง:**\n${playerLines}`;

  if (status === 'playing') {
    const currentTurnPlayer = players[turnIndex];
    content +=
      `\n\n🔄 **ช่องกระสุนปัจจุบัน:** นัดที่ \`${chamberIndex + 1}/6\`\n` +
      `🎯 ถึงคิวของ **${currentTurnPlayer.charName}** (<@${currentTurnPlayer.userId}>) กดปุ่มเหนี่ยวไก!`;
  }

  if (statusLog) {
    content += `\n\n${statusLog}`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(status === 'finished' ? 0x10b981 : 0xdc2626)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));

  if (status === 'waiting') {
    container
      .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_mrr_join')
            .setLabel(`🙋 เข้าร่วมวง (${bet.toLocaleString()})`)
            .setStyle(ButtonStyle.Success)
            .setDisabled(players.length >= 6),
          new ButtonBuilder()
            .setCustomId('gamble_mrr_start')
            .setLabel('🔥 เริ่มดวลทันที')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(players.length < 2),
          new ButtonBuilder()
            .setCustomId('gamble_mrr_cancel')
            .setLabel('❌ ยกเลิกวง (คืนเงิน)')
            .setStyle(ButtonStyle.Danger)
        )
      );
  } else if (status === 'playing') {
    container
      .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_mrr_fire')
            .setLabel('🔫 เหนี่ยวไก!')
            .setStyle(ButtonStyle.Danger)
        )
      );
  }

  return container;
}

// ============================================================================
// แผงควบคุมคาสิโนหลัก
// ============================================================================
export async function buildGamblePanel(interaction, resultBanner = '') {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const session = getSession(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  const gameKey = session.selectedGame;
  const meta = GAME_META[gameKey];
  const gCfg = getGameConfig(config, gameKey);

  if (session.betAmount < gCfg.minBet) {
    session.betAmount = gCfg.minBet;
  }

  let bodyText =
    `### 🎲 คาสิโนโรลเพลย์ — ${meta.icon} ${meta.name}\n` +
    `🎭 ตัวละคร: **${activeChar.name}** | ยอดเงินคงเหลือ: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n` +
    `> *${meta.desc}*\n` +
    `> ขั้นต่ำ: \`${gCfg.minBet.toLocaleString()}\` ${currencyName} | ตัวคูณชนะ: **\`${gCfg.payoutMultiplier}x\`** | เงินเดิมพันรอบนี้: ${currencyIcon} **\`${session.betAmount.toLocaleString()}\`** ${currencyName}`;

  if (resultBanner) {
    bodyText += `\n\n${resultBanner}`;
  }

  const round = session.activeRound;
  if (round) {
    if (round.type === 'blackjack') {
      const pScore = calcBjScore(round.playerCards);
      bodyText +=
        `\n\n🃏 **ไพ่ในมือของคุณ:** ${round.playerCards.map((c) => `\`${c.text}\``).join(' ')} **(รวม ${pScore} แต้ม)**\n` +
        `🎩 **ไพ่เจ้ามือ:** \`${round.dealerCards[0].text}\` \`[??]\``;
    } else if (round.type === 'russian') {
      const currentMult = Number((1 + round.shots * (gCfg.payoutMultiplier - 1)).toFixed(2));
      const cashout = Math.floor(round.bet * currentMult);
      bodyText +=
        `\n\n🔫 **ลูกโม่ 6 นัด — เหนี่ยวไกไปแล้ว \`${round.shots}/5\` นัด!**\n` +
        `💰 เงินรางวัลสะสมปัจจุบัน: ${currencyIcon} **\`${cashout.toLocaleString()}\`** ${currencyName} *(${currentMult}x)*`;
    } else if (round.type === 'hilow') {
      bodyText += `\n\n🎴 **ไพ่ใบแรกที่เปิด:** \`${round.firstCard.text}\` *(แต้ม: ${round.firstCard.num})* — ทายว่าใบถัดไปจะสูงกว่าหรือต่ำกว่า?`;
    }
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xe11d48)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(bodyText))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  const gameSelect = new StringSelectMenuBuilder()
    .setCustomId('gamble_select_game')
    .setPlaceholder('เลือกเกมพนันที่ต้องการเล่น...')
    .setDisabled(Boolean(round))
    .addOptions(
      Object.entries(GAME_META).map(([key, info]) => ({
        label: `${info.icon} ${info.name}`,
        description: info.desc,
        value: key,
        default: key === gameKey,
      }))
    );
  container.addActionRowComponents(new ActionRowBuilder().addComponents(gameSelect));

  if (!round) {
    if (gameKey === 'shots') {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_shots_open_modal')
            .setLabel('🍸 เปิดวงเกม Shots (เป็นโฮสต์ผสมยาพิษ)')
            .setStyle(ButtonStyle.Primary)
        )
      );
    } else if (gameKey === 'russian') {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_bet_increase')
            .setLabel('💵 เพิ่มเงินเดิมพัน')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('gamble_btn_start')
            .setLabel('🔫 เล่นคนเดียว')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('gamble_mrr_create')
            .setLabel('👥 ตั้งวงดวลกับคนอื่นในห้อง')
            .setStyle(ButtonStyle.Danger)
        )
      );
    } else if (gameKey === 'roulette') {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_bet_increase')
            .setLabel('💵 เพิ่มเงินเดิมพัน')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('gamble_play_roulette_red')
            .setLabel('🔴 แทงสีแดง (18 ช่อง)')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId('gamble_play_roulette_black')
            .setLabel('⚫ แทงสีดำ (18 ช่อง)')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('gamble_play_roulette_green')
            .setLabel('🟢 แทงเลข 0 (5x)')
            .setStyle(ButtonStyle.Success)
        )
      );
    } else if (gameKey === 'race') {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_bet_increase')
            .setLabel('💵 เพิ่มเงินเดิมพัน')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId('gamble_play_race_1').setLabel('🏇 ม้า #1').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('gamble_play_race_2').setLabel('🏇 ม้า #2').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('gamble_play_race_3').setLabel('🏇 ม้า #3').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('gamble_play_race_4').setLabel('🏇 ม้า #4').setStyle(ButtonStyle.Primary)
        )
      );
    } else {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_bet_increase')
            .setLabel('💵 เพิ่มเงินเดิมพัน')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('gamble_btn_start')
            .setLabel(`▶️ เริ่มเล่น ${meta.name}`)
            .setStyle(ButtonStyle.Success)
        )
      );
    }
  } else if (round.type === 'blackjack') {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('gamble_bj_hit').setLabel('🃏 จั่วไพ่เพิ่ม (Hit)').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('gamble_bj_stand').setLabel('🛑 พอแล้ว (Stand)').setStyle(ButtonStyle.Success)
      )
    );
  } else if (round.type === 'russian') {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('gamble_rr_shoot').setLabel('🔫 เหนี่ยวไกนัดต่อไป').setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('gamble_rr_cashout')
          .setLabel('💰 หยุดรับเงินรางวัล')
          .setStyle(ButtonStyle.Success)
          .setDisabled(round.shots === 0)
      )
    );
  } else if (round.type === 'hilow') {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('gamble_hl_high').setLabel('🔼 สูงกว่า (Higher)').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('gamble_hl_low').setLabel('🔽 ต่ำกว่า (Lower)').setStyle(ButtonStyle.Danger)
      )
    );
  }

  return container;
}

export async function handleGambleInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const session = getSession(userId);
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'gamble_select_game') {
    if (session.activeRound) {
      return interaction.reply({ content: '⚠️ กรุณาเล่นรอบปัจจุบันให้จบก่อนเปลี่ยนเกม', flags: [MessageFlags.Ephemeral] });
    }
    session.selectedGame = interaction.values[0];
    const gCfg = getGameConfig(config, session.selectedGame);
    session.betAmount = gCfg.minBet;
    const container = await buildGamblePanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isModalSubmit() && interaction.customId === 'gamble_modal_bet_add') {
    const addAmount = parseInt(interaction.fields.getTextInputValue('add_bet_input'), 10);
    if (isNaN(addAmount) || addAmount <= 0) {
      return interaction.reply({
        content: '❌ กรุณากรอกจำนวนเงินที่ต้องการเพิ่มเป็นตัวเลขมากกว่า 0',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const gCfg = getGameConfig(config, session.selectedGame);
    const currentBet = Math.max(session.betAmount, gCfg.minBet);
    session.betAmount = currentBet + addAmount;

    const container = await buildGamblePanel(
      interaction,
      `💵 เพิ่มเงินเดิมพันเรียบร้อย! ยอดเดิมพันปัจจุบันคือ ${currencyIcon} **\`${session.betAmount.toLocaleString()}\`** ${currencyName}`
    );
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // รับค่าเปิดวงเกม SHOTS จาก Modal
  if (interaction.isModalSubmit() && interaction.customId === 'gamble_shots_modal_create') {
    const gCfg = getGameConfig(config, 'shots');
    const rawBet = parseInt(interaction.fields.getTextInputValue('shots_bet'), 10);
    const stakeNote = interaction.fields.getTextInputValue('shots_stake')?.trim() || '';

    const bet = isNaN(rawBet) || rawBet < 0 ? gCfg.minBet : rawBet;
    if (bet === 0 && !stakeNote) {
      return interaction.reply({
        content: '❌ กรุณาระบุจำนวนเงินเดิมพัน หรือระบุสิ่งของที่พนันอย่างน้อย 1 อย่างครับ',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const lobby = {
      guildId,
      hostId: userId,
      hostCharName: activeChar.name,
      bet,
      stakeNote,
      currencyIcon,
      currencyName,
      status: 'waiting',
      players: [],
      poisonIndices: [],
      pickedGlasses: {},
      turnIndex: 0,
    };

    const lobbyContainer = buildShotsLobbyContainer(
      lobby,
      '📣 เปิดวงเรียบร้อย! ผู้เล่น 2 คนในห้องกดปุ่ม **🙋 เข้าร่วมเล่น** ได้เลย *(โฮสต์ไม่ร่วมลงเล่น)*'
    );
    const sentMsg = await interaction.channel.send({
      components: [lobbyContainer],
      flags: [MessageFlags.IsComponentsV2],
    });

    shotsLobbies.set(sentMsg.id, lobby);

    return interaction.reply({
      content: '🍸 เปิดวงเกม **Shots (ค็อกเทลมีพิษ)** ในห้องนี้เรียบร้อยแล้ว! เมื่อผู้เล่นครบ 2 คน ระบบจะให้คุณเลือกใส่ยาพิษ 3 แก้วครับ',
      flags: [MessageFlags.Ephemeral],
    });
  }

  if (interaction.isButton()) {
    // ========================================================================
    // เกม SHOTS (ค็อกเทลมีพิษ: โฮสต์ 1 + ผู้เล่น 2 คน)
    // ========================================================================
    if (interaction.customId === 'gamble_shots_open_modal') {
      const gCfg = getGameConfig(config, 'shots');
      const modal = new ModalBuilder()
        .setCustomId('gamble_shots_modal_create')
        .setTitle('🍸 เปิดวงเกม Shots (โฮสต์ผสมยาพิษ)')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('shots_bet')
              .setLabel(`เงินเดิมพันต่อคน (${currencyName}) (ใส่ 0 ได้ถ้าพนันของ)`)
              .setStyle(TextInputStyle.Short)
              .setValue(String(gCfg.minBet))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('shots_stake')
              .setLabel('สิ่งที่พนันเพิ่มเติม / เงื่อนไขโรล (ไม่บังคับ)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น ผู้แพ้ต้องทำตามคำสั่ง 1 อย่าง หรือ ไอเท็มพิเศษ')
              .setRequired(false)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'gamble_shots_join') {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'waiting') {
        return interaction.reply({ content: '⚠️ วงเกมนี้ปิดรับผู้เล่นแล้วครับ', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId === userId) {
        return interaction.reply({
          content: '🎩 คุณเป็น **โฮสต์ (ผู้ผสมแก้ว)** ของวงนี้ ไม่สามารถลงเล่นเองได้ครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }
      if (lobby.players.some((p) => p.userId === userId)) {
        return interaction.reply({ content: 'ℹ️ คุณเข้าร่วมวงเกมนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.players.length >= 2) {
        return interaction.reply({ content: '⚠️ ผู้เล่นครบ 2 คนแล้วครับ', flags: [MessageFlags.Ephemeral] });
      }

      if (lobby.bet > 0) {
        const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
        if (!wallet || wallet.balance < lobby.bet) {
          return interaction.reply({
            content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ต้องใช้ \`${lobby.bet.toLocaleString()}\` ${lobby.currencyName})`,
            flags: [MessageFlags.Ephemeral],
          });
        }
        wallet.balance -= lobby.bet;
        await wallet.save();
      }

      lobby.players.push({
        userId,
        charId: activeChar._id.toString(),
        charName: activeChar.name,
        poisoned: false,
      });

      if (lobby.players.length === 2) {
        lobby.status = 'host_setup';
        const setupContainer = buildShotsLobbyContainer(
          lobby,
          `🧪 **ผู้เล่นครบ 2 คนแล้ว!** เชิญโฮสต์ <@${lobby.hostId}> กดเลือกใส่ **ยาพิษ 3 แก้ว** จาก 5 แก้วด้านล่าง!`
        );
        return interaction.update({ components: [setupContainer], flags: [MessageFlags.IsComponentsV2] });
      }

      const waitContainer = buildShotsLobbyContainer(
        lobby,
        `➕ **${activeChar.name}** (<@${userId}>) เข้าร่วมเล่นแล้ว! *(รอผู้เล่นอีก 1 คน)*`
      );
      return interaction.update({ components: [waitContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId.startsWith('gamble_shots_poison_')) {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'host_setup') {
        return interaction.reply({ content: '⚠️ ไม่สามารถตั้งค่าพิษในขั้นตอนนี้ได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะ **โฮสต์** เท่านั้นที่เลือกใส่ยาพิษได้', flags: [MessageFlags.Ephemeral] });
      }

      const glassIdx = parseInt(interaction.customId.replace('gamble_shots_poison_', ''), 10);
      const pos = lobby.poisonIndices.indexOf(glassIdx);

      if (pos >= 0) {
        lobby.poisonIndices.splice(pos, 1);
      } else {
        if (lobby.poisonIndices.length >= 3) {
          return interaction.reply({
            content: '⚠️ ใส่ยาพิษครบ 3 แก้วแล้ว! กดซ้ำที่แก้วเดิมหากต้องการเอาออก หรือกดปุ่ม **🍸 เสิร์ฟค็อกเทล**',
            flags: [MessageFlags.Ephemeral],
          });
        }
        lobby.poisonIndices.push(glassIdx);
      }

      const updated = buildShotsLobbyContainer(lobby);
      return interaction.update({ components: [updated], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_shots_random_poison') {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'host_setup') {
        return interaction.reply({ content: '⚠️ ไม่สามารถสุ่มพิษในขั้นตอนนี้ได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะ **โฮสต์** เท่านั้นที่กดสุ่มได้', flags: [MessageFlags.Ephemeral] });
      }

      const pool = [0, 1, 2, 3, 4];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = randInt(0, i);
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      lobby.poisonIndices = pool.slice(0, 3);

      const updated = buildShotsLobbyContainer(
        lobby,
        '🎲 โฮสต์สุ่มใส่ยาพิษครบ 3 แก้วแล้ว กดปุ่ม **🍸 เสิร์ฟค็อกเทล** เพื่อเริ่มเกมได้เลย!'
      );
      return interaction.update({ components: [updated], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_shots_serve') {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'host_setup') {
        return interaction.reply({ content: '⚠️ เกมนี้เริ่มไปแล้ว', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะ **โฮสต์** เท่านั้นที่เสิร์ฟแก้วได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.poisonIndices.length !== 3) {
        return interaction.reply({ content: '⚠️ ต้องใส่ยาพิษให้ครบ 3 แก้วก่อนเสิร์ฟครับ', flags: [MessageFlags.Ephemeral] });
      }

      lobby.status = 'playing';
      lobby.turnIndex = randInt(0, 1); // สุ่มผู้เล่นที่ได้หยิบแก้วก่อน

      const serveContainer = buildShotsLobbyContainer(
        lobby,
        '🍸 **โฮสต์ยกถาดค็อกเทลทั้ง 5 แก้วมาเสิร์ฟแล้ว!** *(ซ่อนป้ายยาพิษเรียบร้อย)*'
      );
      return interaction.update({ components: [serveContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId.startsWith('gamble_shots_pick_')) {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'playing') {
        return interaction.reply({ content: '⚠️ เกมนี้จบลงแล้วครับ', flags: [MessageFlags.Ephemeral] });
      }

      const currentPlayer = lobby.players[lobby.turnIndex];
      if (currentPlayer.userId !== userId) {
        return interaction.reply({
          content: `⏳ ยังไม่ถึงคิวของคุณ! ตอนนี้เป็นคิวของ **${currentPlayer.charName}** (<@${currentPlayer.userId}>)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const glassIdx = parseInt(interaction.customId.replace('gamble_shots_pick_', ''), 10);
      if (lobby.pickedGlasses[glassIdx]) {
        return interaction.reply({ content: '⚠️ แก้วนี้ถูกหยิบไปแล้วครับ', flags: [MessageFlags.Ephemeral] });
      }

      lobby.pickedGlasses[glassIdx] = currentPlayer.userId;
      const isPoison = lobby.poisonIndices.includes(glassIdx);

      if (isPoison) {
        currentPlayer.poisoned = true;
        lobby.status = 'finished';
        shotsLobbies.delete(interaction.message.id);

        const winner = lobby.players.find((p) => p.userId !== currentPlayer.userId);
        const totalPrize = lobby.bet * lobby.players.length;

        if (totalPrize > 0 && winner) {
          await CharacterWallet.findOneAndUpdate(
            { characterId: winner.charId, guildId },
            { $inc: { balance: totalPrize } }
          );
        }

        const prizeText = totalPrize > 0 ? ` และคว้าเงินรางวัล **${lobby.currencyIcon} \`${totalPrize.toLocaleString()}\` ${lobby.currencyName}**` : '';
        const stakeText = lobby.stakeNote ? `\n🎁 **รางวัล/เงื่อนไขเดิมพัน:** ${lobby.stakeNote}` : '';

        const endContainer = buildShotsLobbyContainer(
          lobby,
          `☠️ **แก้วที่ #${glassIdx + 1} มียาพิษ!!**\n` +
            `🤢 **${currentPlayer.charName}** (<@${currentPlayer.userId}>) ดื่มเข้าไปเต็มๆ! **เกิดอาการอาเจียน อ่อนเพลีย และมึนเมาอย่างหนัก — แพ้พนันทันที!**\n` +
            `🏆 **${winner.charName}** (<@${winner.userId}>) เป็นฝ่ายชนะ${prizeText}!${stakeText}`
        );
        return interaction.update({ components: [endContainer], flags: [MessageFlags.IsComponentsV2] });
      }

      // กรณีแก้วปลอดภัย -> สลับคิวให้อีกคนเลือกต่อ
      lobby.turnIndex = (lobby.turnIndex + 1) % 2;
      const safeContainer = buildShotsLobbyContainer(
        lobby,
        `😮‍💨 **แก้วที่ #${glassIdx + 1} ปลอดภัย!** **${currentPlayer.charName}** ดื่มค็อกเทลรสเลิศเข้าไปอย่างสบายใจ... สลับคิวให้อีกฝ่ายเลือกต่อ!`
      );
      return interaction.update({ components: [safeContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_shots_cancel') {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status === 'playing' || lobby.status === 'finished') {
        return interaction.reply({ content: '⚠️ ไม่สามารถยกเลิกวงเกมนี้ได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะ **โฮสต์** เท่านั้นที่ยกเลิกวงได้', flags: [MessageFlags.Ephemeral] });
      }

      if (lobby.bet > 0) {
        for (const p of lobby.players) {
          await CharacterWallet.findOneAndUpdate(
            { characterId: p.charId, guildId },
            { $inc: { balance: lobby.bet } }
          );
        }
      }

      lobby.status = 'finished';
      shotsLobbies.delete(interaction.message.id);

      const cancelContainer = buildShotsLobbyContainer(
        lobby,
        '❌ **โฮสต์ยกเลิกวงเกม Shots** — ระบบคืนเงินเดิมพันให้ผู้เล่นเรียบร้อยแล้ว'
      );
      return interaction.update({ components: [cancelContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    // ========================================================================
    // โหมด RUSSIAN ROULETTE MULTIPLAYER (สุ่มช่องกระสุนจริง)
    // ========================================================================
    if (interaction.customId === 'gamble_mrr_create') {
      const gCfg = getGameConfig(config, 'russian');
      const bet = Math.max(session.betAmount, gCfg.minBet);

      const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
      if (!wallet || wallet.balance < bet) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับตั้งวงเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      wallet.balance -= bet;
      await wallet.save();

      const lobby = {
        guildId,
        hostId: userId,
        bet,
        currencyIcon,
        currencyName,
        status: 'waiting',
        turnIndex: 0,
        chamberIndex: 0,
        bulletIndex: randInt(0, 5),
        players: [
          {
            userId,
            charId: activeChar._id.toString(),
            charName: activeChar.name,
            alive: true,
          },
        ],
      };

      const lobbyContainer = buildMultiplayerLobbyContainer(lobby, '⏳ รอผู้เล่นอื่นในห้องกด **🙋 เข้าร่วมวง** (ขั้นต่ำ 2 คน)');
      const sentMsg = await interaction.channel.send({
        components: [lobbyContainer],
        flags: [MessageFlags.IsComponentsV2],
      });

      rrLobbies.set(sentMsg.id, lobby);
      session.betAmount = gCfg.minBet;

      return interaction.reply({
        content: `🔫 เปิดวงดวล **Russian Roulette** ในห้องนี้เรียบร้อยแล้ว! รอผู้เล่นคนอื่นกดเข้าร่วมครับ`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'gamble_mrr_join') {
      const lobby = rrLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'waiting') {
        return interaction.reply({ content: '⚠️ วงดวลนี้เริ่มเกมไปแล้วหรือถูกปิดไปแล้วครับ', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.players.some((p) => p.userId === userId)) {
        return interaction.reply({ content: 'ℹ️ คุณอยู่ในวงดวลนี้แล้ว', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.players.length >= 6) {
        return interaction.reply({ content: '⚠️ วงดวลเต็มแล้ว (สูงสุด 6 คน)', flags: [MessageFlags.Ephemeral] });
      }

      const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
      if (!wallet || wallet.balance < lobby.bet) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ต้องใช้ \`${lobby.bet.toLocaleString()}\` ${lobby.currencyName})`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      wallet.balance -= lobby.bet;
      await wallet.save();

      lobby.players.push({
        userId,
        charId: activeChar._id.toString(),
        charName: activeChar.name,
        alive: true,
      });

      const updatedContainer = buildMultiplayerLobbyContainer(
        lobby,
        `➕ **${activeChar.name}** (<@${userId}>) เข้าร่วมวงดวลแล้ว!`
      );
      return interaction.update({ components: [updatedContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_mrr_cancel') {
      const lobby = rrLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'waiting') {
        return interaction.reply({ content: '⚠️ ไม่สามารถยกเลิกวงดวลนี้ได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะคนตั้งวงเท่านั้นที่กดยกเลิกได้', flags: [MessageFlags.Ephemeral] });
      }

      for (const p of lobby.players) {
        await CharacterWallet.findOneAndUpdate(
          { characterId: p.charId, guildId },
          { $inc: { balance: lobby.bet } }
        );
      }

      lobby.status = 'finished';
      rrLobbies.delete(interaction.message.id);

      const cancelledContainer = buildMultiplayerLobbyContainer(
        lobby,
        '❌ **หัวหน้าวงยกเลิกการดวล** — ระบบคืนเงินเดิมพันให้ผู้เล่นทุกคนเรียบร้อยแล้ว'
      );
      return interaction.update({ components: [cancelledContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_mrr_start') {
      const lobby = rrLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'waiting') {
        return interaction.reply({ content: '⚠️ วงดวลนี้เริ่มไปแล้วหรือหมดอายุ', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.hostId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะคนตั้งวงเท่านั้นที่กดเริ่มเกมได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.players.length < 2) {
        return interaction.reply({ content: '⚠️ ต้องมีผู้เล่นอย่างน้อย 2 คนจึงจะเริ่มดวลได้', flags: [MessageFlags.Ephemeral] });
      }

      for (let i = lobby.players.length - 1; i > 0; i--) {
        const j = randInt(0, i);
        [lobby.players[i], lobby.players[j]] = [lobby.players[j], lobby.players[i]];
      }
      lobby.status = 'playing';
      lobby.turnIndex = 0;
      lobby.chamberIndex = 0;
      lobby.bulletIndex = randInt(0, 5);

      const startedContainer = buildMultiplayerLobbyContainer(
        lobby,
        '🔥 **เริ่มการดวล!** หมุนลูกโม่ 6 ช่องเรียบร้อย ผลัดกันกดปุ่มเหนี่ยวไกตามคิว!'
      );
      return interaction.update({ components: [startedContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_mrr_fire') {
      const lobby = rrLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'playing') {
        return interaction.reply({ content: '⚠️ เกมนี้จบลงแล้ว', flags: [MessageFlags.Ephemeral] });
      }

      const shooter = lobby.players[lobby.turnIndex];
      if (shooter.userId !== userId) {
        return interaction.reply({
          content: `⏳ ยังไม่ถึงคิวของคุณ! ตอนนี้เป็นคิวของ **${shooter.charName}** (<@${shooter.userId}>)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const isHit = lobby.chamberIndex === lobby.bulletIndex;
      let logText = '';

      if (isHit) {
        shooter.alive = false;
        logText = `💥 **ปัง!! กระสุนลั่นใส่ ${shooter.charName} (<@${shooter.userId}>) ตกรอบทันที!**`;
        lobby.chamberIndex = 0;
        lobby.bulletIndex = randInt(0, 5);
      } else {
        lobby.chamberIndex += 1;
        logText = `😮‍💨 *แชะ!* **${shooter.charName}** รอดชีวิต!`;
      }

      const alivePlayers = lobby.players.filter((p) => p.alive);

      if (alivePlayers.length === 1) {
        const winner = alivePlayers[0];
        const totalPrize = lobby.bet * lobby.players.length;

        await CharacterWallet.findOneAndUpdate(
          { characterId: winner.charId, guildId },
          { $inc: { balance: totalPrize } }
        );

        lobby.status = 'finished';
        rrLobbies.delete(interaction.message.id);

        const winContainer = buildMultiplayerLobbyContainer(
          lobby,
          `${logText}\n\n🏆 **ผู้รอดชีวิตคนสุดท้ายคือ ${winner.charName} (<@${winner.userId}>)!**\n💰 กวาดเงินกองกลางทั้งหมด **${lobby.currencyIcon} \`${totalPrize.toLocaleString()}\` ${lobby.currencyName}**!`
        );
        return interaction.update({ components: [winContainer], flags: [MessageFlags.IsComponentsV2] });
      }

      let nextIdx = (lobby.turnIndex + 1) % lobby.players.length;
      while (!lobby.players[nextIdx].alive) {
        nextIdx = (nextIdx + 1) % lobby.players.length;
      }
      lobby.turnIndex = nextIdx;

      const nextContainer = buildMultiplayerLobbyContainer(lobby, logText);
      return interaction.update({ components: [nextContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_bet_increase') {
      const modal = new ModalBuilder()
        .setCustomId('gamble_modal_bet_add')
        .setTitle('💵 เพิ่มเงินเดิมพัน')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('add_bet_input')
              .setLabel('จำนวนเงินที่ต้องการเพิ่มเข้าไป (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 50')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    const gCfg = getGameConfig(config, session.selectedGame);
    const bet = Math.max(session.betAmount, gCfg.minBet);

    const deductBet = async () => {
      const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
      if (!wallet || wallet.balance < bet) return false;
      wallet.balance -= bet;
      await wallet.save();
      return true;
    };

    const addReward = async (amount) => {
      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: amount }, $setOnInsert: { userId } },
        { upsert: true }
      );
    };

    // ========================================================================
    // 1. เริ่มเกมหลัก (สุ่มจริงทุกเกม ไม่มีล็อกผลตามปุ่ม)
    // ========================================================================
    if (interaction.customId === 'gamble_btn_start') {
      if (!(await deductBet())) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      // SLOT MACHINE: สุ่มจริงทีละวงล้อแยกกัน (3 ช่อง)
      if (session.selectedGame === 'slot') {
        const symbols = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'];
        const s1 = symbols[randInt(0, symbols.length - 1)];
        const s2 = symbols[randInt(0, symbols.length - 1)];
        const s3 = symbols[randInt(0, symbols.length - 1)];

        let banner = `🎰 **[ ${s1} | ${s2} | ${s3} ]**\n`;
        if (s1 === s2 && s2 === s3) {
          const winMoney = Math.floor(bet * gCfg.payoutMultiplier);
          await addReward(winMoney);
          banner += `🎉 **แจ็กพอต 3 ช่องตรงกัน!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
        } else if (s1 === s2 || s2 === s3 || s1 === s3) {
          const halfBack = Math.floor(bet * 0.5);
          await addReward(halfBack);
          banner += `✨ **ออกคู่ 2 ช่อง!** รับเงินปลอบใจคืน ${currencyIcon} **\`${halfBack.toLocaleString()}\`** ${currencyName}`;
        } else {
          banner += `💀 **ไม่ตรงกันเลย!** เสียเงินเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`;
        }

        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(interaction, banner);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // BLACKJACK: สับสำรับไพ่ 52 ใบจริงและแจกตามลำดับ
      if (session.selectedGame === 'blackjack') {
        const deck = createShuffledDeck();
        const pCards = [deck.pop(), deck.pop()];
        const dCards = [deck.pop(), deck.pop()];
        session.activeRound = { type: 'blackjack', bet, deck, playerCards: pCards, dealerCards: dCards };
        const container = await buildGamblePanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // RUSSIAN ROULETTE (เล่นคนเดียว): บรรจุกระสุน 1 นัดลงใน 6 ช่องแบบสุ่มตำแหน่งจริงตั้งแต่เริ่มเกม
      if (session.selectedGame === 'russian') {
        const bulletPos = randInt(0, 5);
        session.activeRound = { type: 'russian', bet, shots: 0, bulletPos };
        const container = await buildGamblePanel(
          interaction,
          '🔫 บรรจุกระสุน 1 นัดลงในลูกโม่ 6 ช่องแบบสุ่มแล้ว... กด **เหนี่ยวไก** เพื่อวัดดวง!'
        );
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // LOWER OR HIGHER: สับสำรับไพ่ 52 ใบจริง
      if (session.selectedGame === 'hilow') {
        const deck = createShuffledDeck();
        const firstCard = deck.pop();
        session.activeRound = { type: 'hilow', bet, deck, firstCard };
        const container = await buildGamblePanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }
    }

    // ========================================================================
    // 2. BLACKJACK (จั่วและเล่นตามสำรับไพ่จริง)
    // ========================================================================
    if (interaction.customId === 'gamble_bj_hit' && session.activeRound?.type === 'blackjack') {
      const round = session.activeRound;
      round.playerCards.push(round.deck.pop());
      const pScore = calcBjScore(round.playerCards);

      if (pScore > 21) {
        session.activeRound = null;
        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(
          interaction,
          `💥 **แต้มเกิน 21 (Bust)!** ไพ่ของคุณ: ${round.playerCards.map((c) => `\`${c.text}\``).join(' ')} (**${pScore} แต้ม**)\n💀 แพ้เจ้ามือ เสียเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`
        );
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      const container = await buildGamblePanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_bj_stand' && session.activeRound?.type === 'blackjack') {
      const round = session.activeRound;
      const pScore = calcBjScore(round.playerCards);

      // เจ้ามือจั่วไพ่จริงจากสำรับจนกว่าแต้มจะถึง 17 (กฎมาตรฐานคาสิโน)
      const dCards = [...round.dealerCards];
      while (calcBjScore(dCards) < 17) {
        dCards.push(round.deck.pop());
      }

      const dScore = calcBjScore(dCards);
      session.activeRound = null;
      session.betAmount = gCfg.minBet;

      let banner =
        `🃏 **ไพ่คุณ:** ${round.playerCards.map((c) => `\`${c.text}\``).join(' ')} (**${pScore}**) vs **เจ้ามือ:** ${dCards.map((c) => `\`${c.text}\``).join(' ')} (**${dScore}**)\n`;

      if (dScore > 21 || pScore > dScore) {
        const winMoney = Math.floor(round.bet * gCfg.payoutMultiplier);
        await addReward(winMoney);
        banner += `🎉 **คุณชนะ!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
      } else if (pScore === dScore) {
        await addReward(round.bet);
        banner += `🤝 **เสมอ!** คืนเงินเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      } else {
        banner += `💀 **เจ้ามือชนะ!** เสียเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ========================================================================
    // 3. RUSSIAN ROULETTE (เช็กตำแหน่งกระสุนจริงในลูกโม่)
    // ========================================================================
    if (interaction.customId === 'gamble_rr_shoot' && session.activeRound?.type === 'russian') {
      const round = session.activeRound;
      const currentChamber = round.shots;
      round.shots += 1;

      if (currentChamber === round.bulletPos) {
        session.activeRound = null;
        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(
          interaction,
          `💥 **ปัง!! กระสุนลั่นในนัดที่ ${round.shots}!**\n💀 คุณแพ้เกม เสียเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`
        );
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      if (round.shots >= 5) {
        const mult = Number((1 + 5 * (gCfg.payoutMultiplier - 1)).toFixed(2));
        const winMoney = Math.floor(round.bet * mult);
        await addReward(winMoney);
        session.activeRound = null;
        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(
          interaction,
          `🏆 **รอดครบทั้ง 5 นัด!** รับรางวัลสูงสุด ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName} *(${mult}x)*!`
        );
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      const container = await buildGamblePanel(interaction, `😮‍💨 *แชะ!* นัดที่ **${round.shots}** ว่างเปล่า! คุณรอดชีวิต`);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_rr_cashout' && session.activeRound?.type === 'russian') {
      const round = session.activeRound;
      const mult = Number((1 + round.shots * (gCfg.payoutMultiplier - 1)).toFixed(2));
      const winMoney = Math.floor(round.bet * mult);
      await addReward(winMoney);
      session.activeRound = null;
      session.betAmount = gCfg.minBet;

      const container = await buildGamblePanel(
        interaction,
        `💰 **ถอนตัวสำเร็จ!** รอดไป \`${round.shots}\` นัด รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`
      );
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ========================================================================
    // 4. LOWER OR HIGHER (จั่วไพ่ใบจริงจากสำรับ)
    // ========================================================================
    if (['gamble_hl_high', 'gamble_hl_low'].includes(interaction.customId) && session.activeRound?.type === 'hilow') {
      const round = session.activeRound;
      const guessHigh = interaction.customId === 'gamble_hl_high';
      const firstNum = round.firstCard.num;
      const nextCard = round.deck.pop();

      session.activeRound = null;
      session.betAmount = gCfg.minBet;

      let banner = `🎴 ไพ่ใบแรก: \`${round.firstCard.text}\` ➔ ไพ่ใบที่สอง: \`${nextCard.text}\`\n`;
      if (nextCard.num === firstNum) {
        await addReward(round.bet);
        banner += `🤝 **แต้มเท่ากัน (เสมอ)!** คืนเงินเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      } else if ((guessHigh && nextCard.num > firstNum) || (!guessHigh && nextCard.num < firstNum)) {
        const winMoney = Math.floor(round.bet * gCfg.payoutMultiplier);
        await addReward(winMoney);
        banner += `🎉 **ทายถูก!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
      } else {
        banner += `💀 **ทายผิด!** เสียเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ========================================================================
    // 5. ROULETTE (สุ่มช่องวงล้อ 0 - 36 จริง ไม่ขึ้นกับปุ่มที่กด!)
    // ========================================================================
    if (interaction.customId.startsWith('gamble_play_roulette_')) {
      if (!(await deductBet())) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const choice = interaction.customId.replace('gamble_play_roulette_', '');

      // สุ่มเลขจริง 0 - 36 (0 = เขียว, 1-18 = แดง, 19-36 = ดำ -> โอกาสแดง 18/37, ดำ 18/37, เขียว 1/37)
      const spunNumber = randInt(0, 36);
      let resultColor = 'green';
      if (spunNumber >= 1 && spunNumber <= 18) resultColor = 'red';
      else if (spunNumber >= 19) resultColor = 'black';

      const colorMap = { red: '🔴 สีแดง', black: '⚫ สีดำ', green: '🟢 เลข 0' };
      const isWin = choice === resultColor;

      session.betAmount = gCfg.minBet;
      let banner = `🎡 วงล้อหมุนออก: **${colorMap[resultColor]}** *(หมายเลข \`${spunNumber}\` | คุณแทง ${colorMap[choice]})*\n`;
      if (isWin) {
        const mult = choice === 'green' ? 5 : gCfg.payoutMultiplier;
        const winMoney = Math.floor(bet * mult);
        await addReward(winMoney);
        banner += `🎉 **ชนะเดิมพัน!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
      } else {
        banner += `💀 **แพ้เดิมพัน!** เสียเงิน \`${bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ========================================================================
    // 6. RACE (สุ่มม้าเข้าเส้นชัยจาก 4 ตัวอย่างยุติธรรม)
    // ========================================================================
    if (interaction.customId.startsWith('gamble_play_race_')) {
      if (!(await deductBet())) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const pickedHorse = parseInt(interaction.customId.replace('gamble_play_race_', ''), 10);
      const winnerHorse = randInt(1, 4);
      const isWin = pickedHorse === winnerHorse;

      session.betAmount = gCfg.minBet;
      let banner = `🏇 **ผลการแข่งม้า:** ม้าหมายเลข **#${winnerHorse}** เข้าเส้นชัยเป็นอันดับ 1! *(คุณเชียร์ม้า #${pickedHorse})*\n`;
      if (isWin) {
        const winMoney = Math.floor(bet * gCfg.payoutMultiplier);
        await addReward(winMoney);
        banner += `🎉 **ม้าของคุณเข้าวิน!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
      } else {
        banner += `💀 **ม้าของคุณแพ้!** เสียเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('พนัน')
    .setDescription('เล่นเกมพนันทั้ง 7 เกม (Blackjack, Slot, Russian Roulette, Hi-Low, Roulette, Race, Shots)'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

    if (!isStaff && !isPlayer) {
      return interaction.reply({
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่เล่นได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id, interaction.member);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาลงทะเบียนด้วย `/ตัวละคร` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildGamblePanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};