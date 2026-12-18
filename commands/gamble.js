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
import { CharacterPayroll } from '../models/PayrollAndTax.js';
import { processGambleWinTax } from './payroll_tax.js';

export const GAME_META = {
  blackjack: { name: 'Blackjack (ไพ่ 21)', icon: '🃏', desc: 'จั่วไพ่สู้แต้มกับเจ้ามือ ห้ามเกิน 21 แต้ม' },
  slot: { name: 'Slot Machine (สล็อต)', icon: '🎰', desc: 'หมุนวงล้อ 3 ช่อง ลุ้นสัญลักษณ์เรียงรับรางวัล' },
  russian: { name: 'Russian Roulette (รัสเซียนรูเล็ต)', icon: '🔫', desc: 'ลูกโม่ 6 นัด (กระสุน 1 นัด) ผลัดกันลั่นไกแข่งกับบอท ใครโดนกระสุนก่อนแพ้' },
  roulette: { name: 'Roulette (รูเล็ต)', icon: '🎡', desc: 'สุ่มเลข 0-36 จริง (แทงสีแดง สีดำ หรือเลข 0)' },
  race: { name: 'Race (แข่งม้า)', icon: '🏇', desc: 'เลือกม้าแข่งหมายเลข 1-4 ลุ้นเข้าเส้นชัย' },
  shots: { name: 'Shots (ค็อกเทลมีพิษ)', icon: '🍸', desc: 'ระบบสุ่มใส่พิษ 2 จาก 5 แก้ว ผู้เล่น 2 คนผลัดกันหยิบ' },
};

const gambleSessions = new Map();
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
      isProcessing: false,
    });
  }
  return gambleSessions.get(userId);
}

export function getGameConfig(config, gameKey) {
  const defaults = {
    blackjack: { minBet: 10, winRate: 48, payoutMultiplier: 2 },
    slot: { minBet: 10, winRate: 35, payoutMultiplier: 3 },
    russian: { minBet: 20, winRate: 50, payoutMultiplier: 2 },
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
// แจ้งเตือนสตาฟเมื่อมีผู้เล่นชนะพนัน
// ============================================================================
async function notifyStaffGambleWin(client, guildId, config, { charName, userId, gameName, betAmount, grossWin, taxAmount, netWin }) {
  const alertChannelId = config?.gambleSettings?.winAlertChannelId;
  if (!alertChannelId || !client) return;

  const channel = await client.channels.fetch(alertChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return;

  const currencyIcon = config?.currencyIcon || '🪙';
  const currencyName = config?.currencyName || 'เหรียญทอง';

  const taxLine = taxAmount > 0
    ? `• **ภาษีพนันที่หัก:** ${currencyIcon} \`-${taxAmount.toLocaleString()}\` ${currencyName}\n`
    : '';

  const alertCard = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🚨 แจ้งเตือนสตาฟ: มีผู้เล่นชนะพนัน!\n` +
        `• **ผู้ชนะ:** **${charName}** (<@${userId}>)\n` +
        `• **เกมที่เล่น:** ${gameName}\n` +
        `• **เงินเดิมพัน:** ${currencyIcon} \`${betAmount.toLocaleString()}\` ${currencyName}\n` +
        `• **รางวัลรวมก่อนหักภาษี:** ${currencyIcon} \`${grossWin.toLocaleString()}\` ${currencyName}\n` +
        `${taxLine}` +
        `• **เงินรางวัลสุทธิที่ได้รับ:** ${currencyIcon} **\`${netWin.toLocaleString()}\`** ${currencyName}`
      )
    );

  await channel.send({
    components: [alertCard],
    flags: [MessageFlags.IsComponentsV2],
  }).catch(() => {});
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
  const stakeDisplay = stakeNote ? `\n🎁 **ของเดิมพันพิเศษ:** ${stakeNote}` : '';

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
          .setLabel(`🙋 เข้าร่วมเล่น (${bet.toLocaleString()})`)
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
          .setCustomId(`gamble_shots_pick_${idx}`)
          .setLabel(isPoison ? `☠️ #${idx + 1} พิษ!` : `✅ #${idx + 1} รอด`)
          .setStyle(isPoison ? ButtonStyle.Danger : ButtonStyle.Success)
          .setDisabled(true);
      }

      if (status === 'finished') {
        return new ButtonBuilder()
          .setCustomId(`gamble_shots_pick_${idx}`)
          .setLabel(isPoison ? `☠️ #${idx + 1} พิษ` : `🍸 #${idx + 1} ปกติ`)
          .setStyle(isPoison ? ButtonStyle.Danger : ButtonStyle.Secondary)
          .setDisabled(true);
      }

      return new ButtonBuilder()
        .setCustomId(`gamble_shots_pick_${idx}`)
        .setLabel(`🍸 แก้ว #${idx + 1}`)
        .setStyle(ButtonStyle.Primary);
    });
    container.addActionRowComponents(new ActionRowBuilder().addComponents(glassButtons));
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
  const gambleTaxRate = config?.gambleSettings?.gambleTaxRate ?? 5;
  const taxEnabled = config?.taxAndPayrollSettings?.taxEnabled !== false;

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  const gameKey = session.selectedGame;
  const meta = GAME_META[gameKey];
  const gCfg = getGameConfig(config, gameKey);

  // ปรับยอดเดิมพันอัตโนมัติไม่ให้เกินทรัพย์สินที่มี
  if (session.betAmount < gCfg.minBet) {
    session.betAmount = gCfg.minBet;
  }
  if (balance > 0 && session.betAmount > balance) {
    session.betAmount = Math.max(gCfg.minBet, balance);
  }

  const taxInfoText = taxEnabled && gambleTaxRate > 0 ? ` | ภาษีพนัน (จากกำไร): **\`${gambleTaxRate}%\`**` : '';

  let bodyText =
    `### 🎲 คาสิโนโรลเพลย์ — ${meta.icon} ${meta.name}\n` +
    `🎭 ตัวละคร: **${activeChar.name}** | ยอดเงินคงเหลือ: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n` +
    `> *${meta.desc}*\n` +
    `> ขั้นต่ำ: \`${gCfg.minBet.toLocaleString()}\` ${currencyName} | ตัวคูณชนะ: **\`${gCfg.payoutMultiplier}x\`**${taxInfoText} | เงินเดิมพันรอบนี้: ${currencyIcon} **\`${session.betAmount.toLocaleString()}\`** ${currencyName}`;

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
      const targetPrize = Math.floor(round.bet * gCfg.payoutMultiplier);
      bodyText +=
        `\n\n🔫 **ดวลกับบอท — ลูกโม่ 6 นัด (กระสุนจริง 1 นัด) | ลั่นไกไปแล้ว \`${round.shots}/6\` ช่อง**\n` +
        `⚔️ **กติกา:** สลับกันลั่นไกคนละ 1 นัด ใครโดนกระสุนก่อนแพ้ทันที!\n` +
        `🏆 รางวัลเมื่อบอทโดนกระสุน: ${currencyIcon} **\`${targetPrize.toLocaleString()}\`** ${currencyName} *(${gCfg.payoutMultiplier}x)*`;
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
        new ButtonBuilder()
          .setCustomId('gamble_rr_shoot')
          .setLabel(`🔫 ลั่นไกตาของคุณ (ช่องที่ ${round.shots + 1}/6)`)
          .setStyle(ButtonStyle.Danger)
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

    const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
    const currentBalance = wallet?.balance || 0;
    const gCfg = getGameConfig(config, session.selectedGame);
    const currentBet = Math.max(session.betAmount, gCfg.minBet);
    const newTotalBet = currentBet + addAmount;

    if (newTotalBet > currentBalance) {
      return interaction.reply({
        content:
          `❌ ไม่สามารถลงเงินเดิมพันเกินทรัพย์สินที่มีได้!\n` +
          `> ยอดเงินในกระเป๋าของคุณมี ${currencyIcon} \`${currentBalance.toLocaleString()}\` ${currencyName} (แต่ยอดเดิมพันที่ต้องการคือ \`${newTotalBet.toLocaleString()}\` ${currencyName})`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    session.betAmount = newTotalBet;

    const container = await buildGamblePanel(
      interaction,
      `💵 เพิ่มเงินเดิมพันเรียบร้อย! ยอดเดิมพันปัจจุบันคือ ${currencyIcon} **\`${session.betAmount.toLocaleString()}\`** ${currencyName}`
    );
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // รับค่าเปิดวงเกม SHOTS จาก Modal
  if (interaction.isModalSubmit() && interaction.customId === 'gamble_shots_modal_create') {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const gCfg = getGameConfig(config, 'shots');
    const rawBet = parseInt(interaction.fields.getTextInputValue('shots_bet'), 10);
    const stakeNote = interaction.fields.getTextInputValue('shots_stake')?.trim() || '';

    const bet = isNaN(rawBet) || rawBet < 0 ? gCfg.minBet : rawBet;
    if (bet === 0 && !stakeNote) {
      return interaction.editReply({
        content: '❌ กรุณาระบุจำนวนเงินเดิมพัน หรือระบุสิ่งของที่พนันอย่างน้อย 1 อย่างครับ',
      });
    }

    if (bet > 0) {
      const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
      const bal = wallet?.balance || 0;
      if (bet > bal) {
        return interaction.editReply({
          content: `❌ ไม่สามารถลงเงินเดิมพันเกินทรัพย์สินที่มีได้! ยอดเงินของ **${activeChar.name}** มี \`${bal.toLocaleString()}\` ${currencyName}`,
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
      return interaction.editReply({
        content: '❌ ไม่สามารถส่งการ์ดวงเล่นลงในห้องนี้ได้ (กรุณาเช็กสิทธิ์ Send Messages ของบอทในห้องนี้)',
      });
    }

    const sentMsg = await targetChannel.send({
      components: [lobbyContainer],
      flags: [MessageFlags.IsComponentsV2],
    });

    shotsLobbies.set(sentMsg.id, lobby);

    return interaction.editReply({
      content: '🍸 เปิดวงดวล **Shots (ค็อกเทลมีพิษ)** ในห้องนี้เรียบร้อยแล้ว! รอผู้เล่นคนที่ 2 กดเข้าร่วมได้เลยครับ',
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
        const bal = wallet?.balance || 0;
        if (lobby.bet > bal) {
          return interaction.reply({
            content: `❌ ไม่สามารถลงเงินเดิมพันเกินทรัพย์สินที่มีได้! ยอดเงินของ **${activeChar.name}** มี \`${bal.toLocaleString()}\` ${lobby.currencyName}`,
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

      if (lobby.isProcessing) {
        return interaction.reply({ content: '⏳ กำลังประมวลผลตาที่แล้ว กรุณารอสักครู่...', flags: [MessageFlags.Ephemeral] });
      }
      lobby.isProcessing = true;
      try {
        await interaction.deferUpdate();

        lobby.pickedGlasses[glassIdx] = currentPlayer.userId;
        const isPoison = lobby.poisonIndices.includes(glassIdx);

        if (isPoison) {
          currentPlayer.poisoned = true;
          lobby.status = 'finished';
          shotsLobbies.delete(interaction.message.id);

          const winner = lobby.players.find((p) => p.userId !== currentPlayer.userId);
          const totalPrize = lobby.bet * lobby.players.length;
          let taxAmount = 0;
          let netPrize = totalPrize;

          if (totalPrize > 0 && winner) {
            const taxEnabled = config?.taxAndPayrollSettings?.taxEnabled !== false;
            const winnerMember = interaction.guild?.members?.cache?.get(winner.userId);
            const winnerIsStaff = Boolean(config?.staffRoleId && winnerMember?.roles?.cache?.has(config.staffRoleId));
            const winnerPayroll = await CharacterPayroll.findOne({ guildId, characterId: winner.charId });
            const winnerTaxExempt = Boolean(winnerPayroll?.taxExempt);
            const profit = Math.max(0, totalPrize - lobby.bet);
            const rate = config?.gambleSettings?.gambleTaxRate ?? 5;

            if (taxEnabled && !winnerIsStaff && !winnerTaxExempt && profit > 0) {
              taxAmount = Math.floor((profit * rate) / 100);
            }
            netPrize = Math.max(0, totalPrize - taxAmount);

            await CharacterWallet.findOneAndUpdate(
              { characterId: winner.charId, guildId },
              { $inc: { balance: netPrize } }
            );

            // ย้ายงานออกใบเสร็จภาษี/โอนคลัง และแจ้งเตือนสตาฟไปทำเบื้องหลัง
            if (taxAmount > 0) {
              processGambleWinTax(
                interaction.client,
                guildId,
                { _id: winner.charId, name: winner.charName },
                winner.userId,
                GAME_META.shots.name,
                lobby.bet,
                totalPrize,
                { config, isStaff: winnerIsStaff, taxExempt: winnerTaxExempt, taxAmount }
              ).catch((err) => console.error('processGambleWinTax (shots) error:', err));
            }

            notifyStaffGambleWin(interaction.client, guildId, config, {
              charName: winner.charName,
              userId: winner.userId,
              gameName: `${GAME_META.shots.icon} ${GAME_META.shots.name}`,
              betAmount: lobby.bet,
              grossWin: totalPrize,
              taxAmount,
              netWin: netPrize,
            }).catch((err) => console.error('notifyStaffGambleWin (shots) error:', err));
          }

          const taxInfo = taxAmount > 0 ? ` *(หักภาษีพนัน \`${taxAmount.toLocaleString()}\` ${lobby.currencyName})*` : '';
          const prizeText = totalPrize > 0
            ? ` และคว้าเงินรางวัลสุทธิ **${lobby.currencyIcon} \`${netPrize.toLocaleString()}\` ${lobby.currencyName}**${taxInfo}`
            : '';
          const stakeText = lobby.stakeNote ? `\n🎁 **รางวัล/เงื่อนไขเดิมพัน:** ${lobby.stakeNote}` : '';

          const endContainer = buildShotsLobbyContainer(
            lobby,
            `☠️ **แก้วที่ #${glassIdx + 1} มียาพิษ!!**\n` +
              `🤢 **${currentPlayer.charName}** (<@${currentPlayer.userId}>) ดื่มเข้าไปเต็มๆ! **เกิดอาการอาเจียน อ่อนเพลีย และมึนเมาอย่างหนัก — แพ้พนันทันที!**\n` +
              `🏆 **${winner.charName}** (<@${winner.userId}>) เป็นฝ่ายชนะ${prizeText}!${stakeText}`
          );
          return interaction.editReply({ components: [endContainer], flags: [MessageFlags.IsComponentsV2] });
        }

        lobby.turnIndex = (lobby.turnIndex + 1) % 2;
        const safeContainer = buildShotsLobbyContainer(
          lobby,
          `😮‍💨 **แก้วที่ #${glassIdx + 1} ปลอดภัย!** **${currentPlayer.charName}** ดื่มค็อกเทลรสเลิศเข้าไปอย่างสบายใจ... สลับคิวให้อีกฝ่ายเลือกต่อ!`
        );
        return interaction.editReply({ components: [safeContainer], flags: [MessageFlags.IsComponentsV2] });
      } finally {
        lobby.isProcessing = false;
      }
    }

    if (interaction.customId === 'gamble_shots_cancel') {
      const lobby = shotsLobbies.get(interaction.message.id);
      if (!lobby || lobby.status !== 'waiting') {
        return interaction.reply({ content: '⚠️ ไม่สามารถยกเลิกวงเกมนี้ได้', flags: [MessageFlags.Ephemeral] });
      }
      if (lobby.creatorId !== userId) {
        return interaction.reply({ content: '🚫 เฉพาะคนเปิดวงเท่านั้นที่ยกเลิกวงได้', flags: [MessageFlags.Ephemeral] });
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
        '❌ **ยกเลิกวงเกม Shots** — ระบบคืนเงินเดิมพันเรียบร้อยแล้ว'
      );
      return interaction.update({ components: [cancelContainer], flags: [MessageFlags.IsComponentsV2] });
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
      const updated = await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId, balance: { $gte: bet } },
        { $inc: { balance: -bet } },
        { new: true }
      );
      if (!updated) {
        const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
        return { ok: false, balance: wallet?.balance || 0 };
      }
      return { ok: true, balance: updated.balance };
    };

    // จ่ายรางวัลชนะแบบไว: คำนวณภาษีในหน่วยความจำ -> อัปเดตกระเป๋าเงินทันที -> ย้ายงานภาษีและแจ้งเตือนสตาฟไปทำเบื้องหลัง
    const payoutWinWithTaxAndNotify = async (gameKey, betPaid, grossWin) => {
      const meta = GAME_META[gameKey];
      const taxEnabled = config?.taxAndPayrollSettings?.taxEnabled !== false;
      const isStaff = Boolean(config?.staffRoleId && interaction.member?.roles?.cache?.has(config.staffRoleId));
      const payroll = await CharacterPayroll.findOne({ guildId, characterId: activeChar._id });
      const taxExempt = Boolean(payroll?.taxExempt);
      const profit = Math.max(0, grossWin - betPaid);
      const rate = config?.gambleSettings?.gambleTaxRate ?? 5;

      const taxAmount = taxEnabled && !isStaff && !taxExempt && profit > 0
        ? Math.floor((profit * rate) / 100)
        : 0;
      const netWin = Math.max(0, grossWin - taxAmount);

      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: netWin }, $setOnInsert: { userId } },
        { upsert: true }
      );

      if (taxAmount > 0) {
        processGambleWinTax(
          interaction.client,
          guildId,
          activeChar,
          userId,
          meta.name,
          betPaid,
          grossWin,
          { config, isStaff, taxExempt, taxAmount }
        ).catch((err) => console.error('processGambleWinTax error:', err));
      }

      notifyStaffGambleWin(interaction.client, guildId, config, {
        charName: activeChar.name,
        userId,
        gameName: `${meta.icon} ${meta.name}`,
        betAmount: betPaid,
        grossWin,
        taxAmount,
        netWin,
      }).catch((err) => console.error('notifyStaffGambleWin error:', err));

      return { taxAmount, netWin };
    };

    const addRefund = async (amount) => {
      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: amount }, $setOnInsert: { userId } },
        { upsert: true }
      );
    };

    const isGameActionButton =
      interaction.customId === 'gamble_btn_start' ||
      interaction.customId === 'gamble_bj_hit' ||
      interaction.customId === 'gamble_bj_stand' ||
      interaction.customId === 'gamble_rr_shoot' ||
      interaction.customId.startsWith('gamble_play_roulette_') ||
      interaction.customId.startsWith('gamble_play_race_');

    if (isGameActionButton) {
      if (session.isProcessing) {
        return interaction.reply({
          content: '⏳ กำลังประมวลผลรอบก่อนหน้า กรุณารอสักครู่...',
          flags: [MessageFlags.Ephemeral],
        });
      }
      session.isProcessing = true;
      await interaction.deferUpdate();
    }

    try {
    if (interaction.customId === 'gamble_btn_start') {
      const check = await deductBet();
      if (!check.ok) {
        return interaction.followUp({
          content: `❌ ไม่สามารถลงเงินเดิมพันเกินทรัพย์สินที่มีได้! ยอดเงินของ **${activeChar.name}** มี \`${check.balance.toLocaleString()}\` ${currencyName} (ต้องการ \`${bet.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (session.selectedGame === 'slot') {
        const symbols = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'];
        const s1 = symbols[randInt(0, symbols.length - 1)];
        const s2 = symbols[randInt(0, symbols.length - 1)];
        const s3 = symbols[randInt(0, symbols.length - 1)];

        let banner = `🎰 **[ ${s1} | ${s2} | ${s3} ]**\n`;
        if (s1 === s2 && s2 === s3) {
          const grossWin = Math.floor(bet * gCfg.payoutMultiplier);
          const { taxAmount, netWin } = await payoutWinWithTaxAndNotify('slot', bet, grossWin);
          const taxTag = taxAmount > 0 ? ` *(หักภาษีพนัน \`-${taxAmount.toLocaleString()}\` ${currencyName})*` : '';
          banner += `🎉 **แจ็กพอต 3 ช่องตรงกัน!** รับเงินรางวัลสุทธิ ${currencyIcon} **\`${netWin.toLocaleString()}\`** ${currencyName}${taxTag}!`;
        } else if (s1 === s2 || s2 === s3 || s1 === s3) {
          const halfBack = Math.floor(bet * 0.5);
          await addRefund(halfBack);
          banner += `✨ **ออกคู่ 2 ช่อง!** รับเงินปลอบใจคืน ${currencyIcon} **\`${halfBack.toLocaleString()}\`** ${currencyName}`;
        } else {
          banner += `💀 **ไม่ตรงกันเลย!** เสียเงินเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`;
        }

        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(interaction, banner);
        return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      if (session.selectedGame === 'blackjack') {
        const deck = createShuffledDeck();
        const pCards = [deck.pop(), deck.pop()];
        const dCards = [deck.pop(), deck.pop()];
        session.activeRound = { type: 'blackjack', bet, deck, playerCards: pCards, dealerCards: dCards };
        const container = await buildGamblePanel(interaction);
        return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      if (session.selectedGame === 'russian') {
        const bulletPos = randInt(0, 5);
        session.activeRound = { type: 'russian', bet, shots: 0, bulletPos };
        const container = await buildGamblePanel(
          interaction,
          '🔫 **เริ่มดวล Russian Roulette กับบอท!** บรรจุกระสุน 1 นัดในลูกโม่ 6 ช่องแล้ว... **คุณเป็นฝ่ายลั่นไกก่อน!**'
        );
        return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

    }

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
        return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      const container = await buildGamblePanel(interaction);
      return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'gamble_bj_stand' && session.activeRound?.type === 'blackjack') {
      const round = session.activeRound;
      const pScore = calcBjScore(round.playerCards);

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
        const grossWin = Math.floor(round.bet * gCfg.payoutMultiplier);
        const { taxAmount, netWin } = await payoutWinWithTaxAndNotify('blackjack', round.bet, grossWin);
        const taxTag = taxAmount > 0 ? ` *(หักภาษีพนัน \`-${taxAmount.toLocaleString()}\` ${currencyName})*` : '';
        banner += `🎉 **คุณชนะ!** รับเงินรางวัลสุทธิ ${currencyIcon} **\`${netWin.toLocaleString()}\`** ${currencyName}${taxTag}!`;
      } else if (pScore === dScore) {
        await addRefund(round.bet);
        banner += `🤝 **เสมอ!** คืนเงินเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      } else {
        banner += `💀 **เจ้ามือชนะ!** เสียเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // เกม Russian Roulette ดวลสลับกันลั่นไกแข่งกับบอท
    if (interaction.customId === 'gamble_rr_shoot' && session.activeRound?.type === 'russian') {
      const round = session.activeRound;

      // 1. ตาของผู้เล่นลั่นไก
      const playerChamber = round.shots;
      round.shots += 1;

      if (playerChamber === round.bulletPos) {
        session.activeRound = null;
        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(
          interaction,
          `💥 **ปัง!! กระสุนลั่นใส่คุณในช่องที่ ${round.shots}/6!**\n💀 บอทเป็นฝ่ายรอดชีวิต — คุณแพ้เดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`
        );
        return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // 2. ผู้เล่นรอด -> บอทลั่นไกต่อทันทีในช่องถัดไป
      const botChamber = round.shots;
      round.shots += 1;

      if (botChamber === round.bulletPos) {
        const grossWin = Math.floor(round.bet * gCfg.payoutMultiplier);
        const { taxAmount, netWin } = await payoutWinWithTaxAndNotify('russian', round.bet, grossWin);
        const taxTag = taxAmount > 0 ? ` *(หักภาษีพนัน \`-${taxAmount.toLocaleString()}\` ${currencyName})*` : '';

        session.activeRound = null;
        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(
          interaction,
          `😮‍💨 **ตาคุณ (ช่อง ${playerChamber + 1}/6):** *แชะ!* ว่างเปล่า\n` +
            `💥 **ตาบอท (ช่อง ${botChamber + 1}/6):** **ปัง!! บอทโดนกระสุนเต็มๆ!**\n` +
            `🏆 **คุณชนะการดวล!** รับเงินรางวัลสุทธิ ${currencyIcon} **\`${netWin.toLocaleString()}\`** ${currencyName}${taxTag} *(${gCfg.payoutMultiplier}x)*!`
        );
        return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // 3. รอดทั้งคู่ -> วนกลับมาตาผู้เล่น
      const container = await buildGamblePanel(
        interaction,
        `😮‍💨 **ตาคุณ (ช่อง ${playerChamber + 1}/6):** *แชะ!* ว่างเปล่า — คุณรอด!\n` +
          `🤖 **ตาบอท (ช่อง ${botChamber + 1}/6):** *แชะ!* ว่างเปล่า — บอทรอดเช่นกัน! **ถึงตาคุณลั่นไกต่อ!**`
      );
      return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }


    if (interaction.customId.startsWith('gamble_play_roulette_')) {
      const check = await deductBet();
      if (!check.ok) {
        return interaction.followUp({
          content: `❌ ไม่สามารถลงเงินเดิมพันเกินทรัพย์สินที่มีได้! ยอดเงินของ **${activeChar.name}** มี \`${check.balance.toLocaleString()}\` ${currencyName} (ต้องการ \`${bet.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const choice = interaction.customId.replace('gamble_play_roulette_', '');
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
        const grossWin = Math.floor(bet * mult);
        const { taxAmount, netWin } = await payoutWinWithTaxAndNotify('roulette', bet, grossWin);
        const taxTag = taxAmount > 0 ? ` *(หักภาษีพนัน \`-${taxAmount.toLocaleString()}\` ${currencyName})*` : '';
        banner += `🎉 **ชนะเดิมพัน!** รับเงินรางวัลสุทธิ ${currencyIcon} **\`${netWin.toLocaleString()}\`** ${currencyName}${taxTag}!`;
      } else {
        banner += `💀 **แพ้เดิมพัน!** เสียเงิน \`${bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId.startsWith('gamble_play_race_')) {
      const check = await deductBet();
      if (!check.ok) {
        return interaction.followUp({
          content: `❌ ไม่สามารถลงเงินเดิมพันเกินทรัพย์สินที่มีได้! ยอดเงินของ **${activeChar.name}** มี \`${check.balance.toLocaleString()}\` ${currencyName} (ต้องการ \`${bet.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const pickedHorse = parseInt(interaction.customId.replace('gamble_play_race_', ''), 10);
      const winnerHorse = randInt(1, 4);
      const isWin = pickedHorse === winnerHorse;

      session.betAmount = gCfg.minBet;
      let banner = `🏇 **ผลการแข่งม้า:** ม้าหมายเลข **#${winnerHorse}** เข้าเส้นชัยเป็นอันดับ 1! *(คุณเชียร์ม้า #${pickedHorse})*\n`;
      if (isWin) {
        const grossWin = Math.floor(bet * gCfg.payoutMultiplier);
        const { taxAmount, netWin } = await payoutWinWithTaxAndNotify('race', bet, grossWin);
        const taxTag = taxAmount > 0 ? ` *(หักภาษีพนัน \`-${taxAmount.toLocaleString()}\` ${currencyName})*` : '';
        banner += `🎉 **ม้าของคุณเข้าวิน!** รับเงินรางวัลสุทธิ ${currencyIcon} **\`${netWin.toLocaleString()}\`** ${currencyName}${taxTag}!`;
      } else {
        banner += `💀 **ม้าของคุณแพ้!** เสียเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.editReply({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }
    } finally {
      if (isGameActionButton) session.isProcessing = false;
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('พนัน')
    .setDescription('เล่นเกมพนันทั้ง 6 เกม (Blackjack, Slot, Russian Roulette, Roulette, Race, Shots)'),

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