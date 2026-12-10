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
  blackjack: { name: 'Blackjack (ไพ่ 21)', icon: '🃏', desc: 'จั่วไพ่สู้แต้มกับเจ้ามือ ห้ามเกิน 21 แต้ม' },
  slot: { name: 'Slot Machine (สล็อต)', icon: '🎰', desc: 'หมุนวงล้อ 3 ช่อง ลุ้นสัญลักษณ์เรียงรับรางวัล' },
  russian: { name: 'Russian Roulette (รัสเซียนรูเล็ต)', icon: '🔫', desc: 'ลูกโม่ 6 นัด เล่นคนเดียวหรือตั้งวงดวลกับคนอื่นในห้อง' },
  hilow: { name: 'Lower or Higher (สูงหรือต่ำ)', icon: '🔼', desc: 'ทายไพ่ใบถัดไปว่าจะสูงกว่าหรือต่ำกว่าใบแรก' },
  roulette: { name: 'Roulette (รูเล็ต)', icon: '🎡', desc: 'สุ่มเลข 0-36 จริง (แทงสีแดง สีดำ หรือเลข 0)' },
  race: { name: 'Race (แข่งม้า)', icon: '🏇', desc: 'เลือกม้าแข่งหมายเลข 1-4 ลุ้นเข้าเส้นชัย' },
  shots: { name: 'Shots (ค็อกเทลมีพิษ)', icon: '🍸', desc: 'ระบบสุ่มใส่พิษ 2 จาก 5 แก้ว ผู้เล่น 2 คนผลัดกันหยิบ' },
};

const gambleSessions = new Map();
const rrLobbies = new Map();
const shotsLobbies = new Map();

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
// UI สำหรับเกม SHOTS (ระบบเป็นโฮสต์สุ่มยาพิษ 2 จาก 5 แก้ว — ผู้เล่น 2 คน)
// ============================================================================
function buildShotsLobbyContainer(lobby, statusLog = '') {
  const {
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
  const stakeDisplay = stakeNote ? `\n🎁 **ของเดิมพันพิเศษ:** ${stakeNote}` : '';  const playerLines = players.length ? players .map((p, idx) => { const isTurn = status === 'playing' && idx === turnIndex; let badge = '🟢'; if (status === 'finished') { badge = p.poisoned ? '🤢💀 **[โดนยาพิษ — แพ้!]**' : '🏆 **[รอดชีวิต — ชนะ!]**'; } else if (isTurn) { badge = '👉'; } return `${badge} **ผู้เล่น #${idx + 1}:** **${p.charName}** (<@${p.userId}>)${isTurn ? ' **[ถึงคิวเลือกแก้ว!]**' : ''}`;
        })
        .join('\n')
    : '*ยังไม่มีผู้เล่นเข้าร่วม*';

  let phaseInfo = '';
  if (status === 'waiting') {
    phaseInfo = `\n\n⏳ **สถานะ:** รอผู้เล่นคนที่ 2 กดเข้าร่วมวง (\`${players.length}/2\` คน)`;
  } else if (status === 'playing') {
    const currentPlayer = players[turnIndex];
    phaseInfo =
      `\n\n🍸 **ระบบเสิร์ฟค็อกเทลทั้ง 5 แก้วแล้ว!** *(สุ่มซ่อนยาพิษไว้ 2 แก้วแบบลับสุดยอด)*\n` +
      `🎯 ถึงคิวของ **${currentPlayer.charName}** (<@${currentPlayer.userId}>) กดเลือกหยิบแก้วด้านล่าง!`;
  }

  let content =
    `### 🍸 เกม Shots — ค็อกเทลใดมีพิษ?\n` +
    `🤖 **โฮสต์ (ผู้ผสมแก้ว):** **ระบบคาสิโน** *(สุ่มใส่ยาพิษ 2 จาก 5 แก้วอัตโนมัติ)*\n` +
    `💰 **เดิมพันคนละ:** ${currencyIcon} \`${bet.toLocaleString()}\` ${currencyName} | **รางวัลรวม: ${currencyIcon} \`${totalPot.toLocaleString()}\` ${currencyName}**${stakeDisplay}\n\n` +
    `**รายชื่อผู้เข้าแข่งขัน (2 คน):**\n${playerLines}${phaseInfo}`;

  if (statusLog) {
    content += `\n\n${statusLog}`; }  const container = new ContainerBuilder() .setAccentColor(status === 'finished' ? 0x10b981 : 0x9333ea) .addTextDisplayComponents(new TextDisplayBuilder().setContent(content)) .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));  if (status === 'waiting') { container.addActionRowComponents( new ActionRowBuilder().addComponents( new ButtonBuilder() .setCustomId('gamble_shots_join') .setLabel(`🙋 เข้าร่วมเล่น (${bet.toLocaleString()})`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(players.length >= 2),
        new ButtonBuilder()
          .setCustomId('gamble_shots_cancel')
          .setLabel('❌ ยกเลิกวง (คืนเงิน)')
          .setStyle(ButtonStyle.Danger)
      )
    );
  } else if (status === 'playing' || status === 'finished') {
    const glassButtons = [0, 1, 2, 3, 4].map((idx) => {
      const pickedBy = pickedGlasses[idx];
      const isPoison = poisonIndices.includes(idx);

      if (pickedBy) {
        return new ButtonBuilder()
          .setCustomId(`gamble_shots_pick_${idx}`) .setLabel(isPoison ? `☠️ #${idx + 1} พิษ!` : `✅ #${idx + 1} รอด`) .setStyle(isPoison ? ButtonStyle.Danger : ButtonStyle.Success) .setDisabled(true); }  if (status === 'finished') { return new ButtonBuilder() .setCustomId(`gamble_shots_pick_${idx}`)
          .setLabel(isPoison ? `☠️ #${idx + 1} พิษ` : `🍸 #${idx + 1} ปกติ`)
          .setStyle(isPoison ? ButtonStyle.Danger : ButtonStyle.Secondary)
          .setDisabled(true);
      }

      return new ButtonBuilder()
        .setCustomId(`gamble_shots_pick_${idx}`) .setLabel(`🍸 แก้ว #${idx + 1}`)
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
      if (!p.alive) return `💀 ~~**${p.charName}** (<@${p.userId}>)~~ *(ตกรอบ)*`; const isTurn = status === 'playing' && idx === turnIndex; return `${isTurn ? '👉' : '🟢'} **${p.charName}** (<@${p.userId}>)${isTurn ? ' **[ถึงคิวเหนี่ยวไก!]**' : ''}`; }) .join('\n');  let content = `### 🔫 วงดวล Russian Roulette (ผู้เล่น ${players.length}/6 คน)\n` + `💰 ค่าเดิมพันคนละ: ${currencyIcon} \`${bet.toLocaleString()}\` ${currencyName} \vert{} **เงินกองกลางผู้ชนะ: ${currencyIcon} \`${totalPot.toLocaleString()}\` ${currencyName}**\n\n` +
    `**รายชื่อผู้ร่วมวง:**\n${playerLines}`;

  if (status === 'playing') {
    const currentTurnPlayer = players[turnIndex];
    content +=
      `\n\n🔄 **ช่องกระสุนปัจจุบัน:** นัดที่ \`${chamberIndex + 1}/6\`\n` +
      `🎯 ถึงคิวของ **${currentTurnPlayer.charName}** (<@${currentTurnPlayer.userId}>) กดปุ่มเหนี่ยวไก!`;
  }

  if (statusLog) {
    content += `\n\n${statusLog}`; }  const container = new ContainerBuilder() .setAccentColor(status === 'finished' ? 0x10b981 : 0xdc2626) .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));  if (status === 'waiting') { container .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)) .addActionRowComponents( new ActionRowBuilder().addComponents( new ButtonBuilder() .setCustomId('gamble_mrr_join') .setLabel(`🙋 เข้าร่วมวง (${bet.toLocaleString()})`)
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
    `> ขั้นต่ำ: \`${gCfg.minBet.toLocaleString()}\` ${currencyName} | ตัวคูณชนะ: **\`${gCfg.payoutMultiplier}x\`** | เงินเดิมพันรอบนี้: ${currencyIcon} **\`${session.betAmount.toLocaleString()}\`** ${currencyName}`;  if (resultBanner) { bodyText += `\n\n${resultBanner}`;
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
            .setLabel('🍸 เปิดวงดวล Shots (ระบบสุ่มยาพิษ 2/5 แก้ว)')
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

  // รับค่าเปิดวงเกม SHOTS จาก Modal (ระบบเป็นโฮสต์ คนเปิดวงลงเล่นเป็นผู้เล่น #1)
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

    if (bet > 0) {
      const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
      if (!wallet || wallet.balance < bet) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเปิดวงเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }
      wallet.balance -= bet;
      await wallet.save();
    }

    const lobby = {
      guildId,
      creatorId: userId,
      bet,
      stakeNote,
      currencyIcon,
      currencyName,
      status: 'waiting',
      players: [
        {
          userId,
          charId: activeChar._id.toString(),
          charName: activeChar.name,
          poisoned: false,
        },
      ],
      poisonIndices: [],
      pickedGlasses: {},
      turnIndex: 0,
    };

    const lobbyContainer = buildShotsLobbyContainer(
      lobby,
      '📣 เปิดวงเรียบร้อย! รอผู้เล่นคนที่ 2 ในห้องกดปุ่ม **🙋 เข้าร่วมเล่น** *(เมื่อครบ 2 คน ระบบจะสุ่มใส่ยาพิษ 2 จาก 5 แก้วอัตโนมัติ)*'
    );

    const targetChannel = interaction.channel || (await interaction.client.channels.fetch(interaction.channelId).catch(() => null));
    if (!targetChannel) {
      if (bet > 0) {
        await CharacterWallet.findOneAndUpdate(
          { characterId: activeChar._id, guildId },
          { $inc: { balance: bet } }
        );
      }
      return interaction.reply({
        content: '❌ ไม่สามารถส่งการ์ดวงเล่นลงในห้องนี้ได้ (กรุณาเช็กสิทธิ์ Send Messages ของบอทในห้องนี้)',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const sentMsg = await targetChannel.send({
      components: [lobbyContainer],
      flags: [MessageFlags.IsComponentsV2],
    });

    shotsLobbies.set(sentMsg.id, lobby);

    return interaction.reply({
      content: '🍸 เปิดวงดวล **Shots (ค็อกเทลมีพิษ)** ในห้องนี้เรียบร้อยแล้ว! รอผู้เล่นคนที่ 2 กดเข้าร่วมได้เลยครับ',
      flags: [MessageFlags.Ephemeral],
    });
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'gamble_shots_open_modal') {
      const gCfg = getGameConfig(config, 'shots');
      const modal = new ModalBuilder()
        .setCustomId('gamble_shots_modal_create')
        .setTitle('🍸 เปิดวงดวล Shots (ระบบสุ่มยาพิษ)')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('shots_bet')
              .setLabel('เงินเดิมพันต่อคน (ใส่ 0 ได้ถ้าพนันของ)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(gCfg.minBet))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('shots_stake')
              .setLabel('สิ่งที่พนันเพิ่มเติม / เงื่อนไขโรล')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น ผู้แพ้ต้องทำตามคำสั่ง 1 อย่าง')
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
      if (lobby.players.some((p) => p.userId === userId)) {
        return interaction.reply({ content: 'ℹ️ คุณอยู่ในวงเกมนี้แล้ว', flags: [MessageFlags.Ephemeral] });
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

      // เมื่อผู้เล่นครบ 2 คน -> ระบบสุ่มใส่ยาพิษ 2 จาก 5 แก้วและเริ่มเกมทันที
      const pool = [0, 1, 2, 3, 4];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = randInt(0, i);
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      lobby.poisonIndices = pool.slice(0, 2);
      lobby.status = 'playing';
      lobby.turnIndex = randInt(0, 1);

      const firstPlayer = lobby.players[lobby.turnIndex];
      const serveContainer = buildShotsLobbyContainer(
        lobby,
        `🎲 **ผู้เล่นครบ 2 คนแล้ว!** ระบบได้สุ่มใส่ **ยาพิษ 2 จาก 5 แก้ว** เรียบร้อย!\n` +
          `🍸 เชิญ **${firstPlayer.charName}** (<@${firstPlayer.userId}>) เลือกหยิบแก้วใบแรก!`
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

      lobby.turnIndex = (lobby.turnIndex + 1) % 2;
      const safeContainer = buildShotsLobbyContainer(
        lobby,
        `😮‍💨 **แก้วที่ #${glassIdx + 1} ปลอดภัย!** **${currentPlayer.charName}** ดื่มค็อกเทลรสเลิศเข้าไปอย่างสบายใจ... สลับคิวให้อีกฝ่ายเลือกต่อ!`
      );
      return interaction.update({ components: [safeContainer], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_shots_cancel') {
      const lobby = shotsLobbies.get(interaction.message.id);
    }
  }
}