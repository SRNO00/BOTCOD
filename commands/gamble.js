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
  russian: { name: 'Russian Roulette (รัสเซียนรูเล็ต)', icon: '🔫', desc: 'ลูกโม่ 6 นัด เหนี่ยวไกสะสมตัวคูณรางวัล' },
  hilow: { name: 'Lower or Higher (สูงหรือต่ำ)', icon: '🔼', desc: 'ทายไพ่ใบถัดไปว่าจะสูงกว่าหรือต่ำกว่าใบแรก' },
  roulette: { name: 'Roulette (รูเล็ต)', icon: '🎡', desc: 'เลือกแทงสีแดง สีดำ หรือเลข 0' },
  race: { name: 'Race (แข่งม้า)', icon: '🏇', desc: 'เลือกม้าแข่งหมายเลข 1-4 ลุ้นเข้าเส้นชัย' },
};

const gambleSessions = new Map();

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
  };
  const saved = config?.gambleSettings?.[gameKey];
  return {
    minBet: saved?.minBet ?? defaults[gameKey].minBet,
    winRate: saved?.winRate ?? defaults[gameKey].winRate,
    payoutMultiplier: saved?.payoutMultiplier ?? defaults[gameKey].payoutMultiplier,
  };
}

// ฟังก์ชันช่วยเหลือสำหรับไพ่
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

function drawCard() {
  const s = SUITS[Math.floor(Math.random() * SUITS.length)];
  const r = RANKS[Math.floor(Math.random() * RANKS.length)];
  return { text: `${r.label}${s}`, val: r.val, num: r.num };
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

export async function buildGamblePanel(interaction, resultBanner = '') {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const session = getSession(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  const gameKey = session.selectedGame;
  const meta = GAME_META[gameKey];
  const gCfg = getGameConfig(config, gameKey);

  // ปรับยอดเดิมพันเริ่มต้นให้ไม่ต่ำกว่าขั้นต่ำของเกมนั้น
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

  // แสดงสถานะระหว่างเล่นรอบพิเศษ (Blackjack / Russian Roulette / Hi-Low)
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

  // เมนูเลือกเกม (ล็อกไว้ถ้ากำลังเล่นค้างรอบ)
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

  // ปุ่มควบคุมตามสถานะเกม
  if (!round) {
    // 1. แถวเพิ่มเงินเดิมพัน (ลูกโรลเพิ่มได้ได้อย่างเดียว ลดไม่ได้) + ปุ่มเริ่มเล่น
    if (gameKey === 'roulette') {
      container.addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('gamble_bet_increase')
            .setLabel('💵 เพิ่มเงินเดิมพัน')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('gamble_play_roulette_red')
            .setLabel('🔴 แทงสีแดง')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId('gamble_play_roulette_black')
            .setLabel('⚫ แทงสีดำ')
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

  const activeChar = await getActiveCharacter(guildId, userId);
  if (!activeChar) {
    return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
  }

  // เปลี่ยนเกม
  if (interaction.isStringSelectMenu() && interaction.customId === 'gamble_select_game') {
    if (session.activeRound) {
      return interaction.reply({ content: '⚠️ กรุณาเล่นรอบปัจจุบันให้จบก่อนเปลี่ยนเกม', flags: [MessageFlags.Ephemeral] });
    }
    session.selectedGame = interaction.values[0];
    const gCfg = getGameConfig(config, session.selectedGame);
    session.betAmount = gCfg.minBet; // รีเซ็ตเป็นขั้นต่ำของเกมใหม่
    const container = await buildGamblePanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // Modal เพิ่มเงินเดิมพัน (เพิ่มได้อย่างเดียว ลดไม่ได้)
  if (interaction.isModalSubmit() && interaction.customId === 'gamble_modal_bet_add') {
    const addAmount = parseInt(interaction.fields.getTextInputValue('add_bet_input'), 10);
    if (isNaN(addAmount) || addAmount <= 0) {
      return interaction.reply({
        content: '❌ กรุณากรอกจำนวนเงินที่ต้องการเพิ่มเป็นตัวเลขมากกว่า 0 (สามารถเพิ่มเงินเดิมพันได้อย่างเดียว)',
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

  if (interaction.isButton()) {
    // ปุ่มเพิ่มเงินเดิมพัน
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

    // ฟังก์ชันหักเงินเดิมพันตอนเริ่มรอบ
    const deductBet = async () => {
      const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
      if (!wallet || wallet.balance < bet) {
        return false;
      }
      wallet.balance -= bet;
      await wallet.save();
      return true;
    };

    // ฟังก์ชันจ่ายรางวัล
    const addReward = async (amount) => {
      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: amount }, $setOnInsert: { userId } },
        { upsert: true }
      );
    };

    // ================= 1. เริ่มเกมหลัก (Blackjack / Slot / Russian / HiLow) =================
    if (interaction.customId === 'gamble_btn_start') {
      if (!(await deductBet())) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      // --- SLOT MACHINE ---
      if (session.selectedGame === 'slot') {
        const symbols = ['🍒', '🍋', '🍇', '🔔', '💎', '7️⃣'];
        const isWin = Math.random() * 100 < gCfg.winRate;
        let s1, s2, s3;
        if (isWin) {
          const sym = symbols[Math.floor(Math.random() * symbols.length)];
          s1 = sym;
          s2 = sym;
          s3 = sym;
        } else {
          s1 = symbols[Math.floor(Math.random() * symbols.length)];
          s2 = symbols[Math.floor(Math.random() * symbols.length)];
          do {
            s3 = symbols[Math.floor(Math.random() * symbols.length)];
          } while (s1 === s2 && s2 === s3);
        }

        let banner = `🎰 **[ ${s1} | ${s2} | ${s3} ]**\n`;
        if (isWin) {
          const winMoney = Math.floor(bet * gCfg.payoutMultiplier);
          await addReward(winMoney);
          banner += `🎉 **แจ็กพอตแตก!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
        } else {
          banner += `💀 **พลาดรางวัล!** เสียเงินเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`;
        }

        session.betAmount = gCfg.minBet;
        const container = await buildGamblePanel(interaction, banner);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // --- BLACKJACK ---
      if (session.selectedGame === 'blackjack') {
        const pCards = [drawCard(), drawCard()];
        const dCards = [drawCard(), drawCard()];
        const pScore = calcBjScore(pCards);

        if (pScore === 21) {
          const winMoney = Math.floor(bet * gCfg.payoutMultiplier);
          await addReward(winMoney);
          session.betAmount = gCfg.minBet;
          const container = await buildGamblePanel(
            interaction,
            `🃏 **BLACKJACK 21 แต้มทันที!** (${pCards.map((c) => c.text).join(' ')})\n🎉 ชนะรับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`
          );
          return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
        }

        session.activeRound = { type: 'blackjack', bet, playerCards: pCards, dealerCards: dCards };
        const container = await buildGamblePanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // --- RUSSIAN ROULETTE ---
      if (session.selectedGame === 'russian') {
        const bulletChamber = Math.floor(Math.random() * 6) + 1;
        session.activeRound = { type: 'russian', bet, shots: 0, bulletChamber };
        const container = await buildGamblePanel(interaction, '🔫 บรรจุกระสุน 1 นัดลงในลูกโม่ 6 ช่องแล้ว... กด **เหนี่ยวไก** เพื่อวัดดวง!');
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      // --- LOWER OR HIGHER ---
      if (session.selectedGame === 'hilow') {
        const firstCard = drawCard();
        session.activeRound = { type: 'hilow', bet, firstCard };
        const container = await buildGamblePanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }
    }

    // ================= 2. ปุ่มเล่นระหว่างรอบ BLACKJACK =================
    if (interaction.customId === 'gamble_bj_hit' && session.activeRound?.type === 'blackjack') {
      const round = session.activeRound;
      round.playerCards.push(drawCard());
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
      while (calcBjScore(round.dealerCards) < 17) {
        round.dealerCards.push(drawCard());
      }
      // ปรับสมดุลตาม winRate ที่สตาฟตั้ง
      let dScore = calcBjScore(round.dealerCards);
      const forceWin = Math.random() * 100 < gCfg.winRate;
      if (!forceWin && dScore < pScore && pScore <= 20) {
        round.dealerCards = [{ text: '10♠️', val: 10, num: 10 }, { text: `${Math.min(11, pScore + 1 - 10)}♥️`, val: Math.min(11, pScore + 1 - 10), num: 10 }];
        dScore = calcBjScore(round.dealerCards);
      }

      session.activeRound = null;
      session.betAmount = gCfg.minBet;

      let banner =
        `🃏 **ไพ่คุณ:** ${round.playerCards.map((c) => `\`${c.text}\``).join(' ')} (**${pScore}**) vs **เจ้ามือ:** ${round.dealerCards.map((c) => `\`${c.text}\``).join(' ')} (**${dScore}**)\n`;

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

    // ================= 3. ปุ่มเล่นระหว่างรอบ RUSSIAN ROULETTE =================
    if (interaction.customId === 'gamble_rr_shoot' && session.activeRound?.type === 'russian') {
      const round = session.activeRound;
      round.shots += 1;
      const survived = Math.random() * 100 < gCfg.winRate && round.shots !== round.bulletChamber;

      if (!survived) {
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

    // ================= 4. ปุ่มเล่นระหว่างรอบ LOWER OR HIGHER =================
    if (['gamble_hl_high', 'gamble_hl_low'].includes(interaction.customId) && session.activeRound?.type === 'hilow') {
      const round = session.activeRound;
      const guessHigh = interaction.customId === 'gamble_hl_high';
      const isWin = Math.random() * 100 < gCfg.winRate;

      let nextCard = drawCard();
      if (isWin) {
        if (guessHigh && nextCard.num <= round.firstCard.num) {
          nextCard = { text: 'K♠️', val: 10, num: 13 };
        } else if (!guessHigh && nextCard.num >= round.firstCard.num) {
          nextCard = { text: 'A♦️', val: 11, num: 1 };
        }
      } else {
        if (guessHigh && nextCard.num > round.firstCard.num) {
          nextCard = { text: '2♣️', val: 2, num: 2 };
        } else if (!guessHigh && nextCard.num < round.firstCard.num) {
          nextCard = { text: 'Q♥️', val: 10, num: 12 };
        }
      }

      session.activeRound = null;
      session.betAmount = gCfg.minBet;

      let banner = `🎴 ไพ่ใบแรก: \`${round.firstCard.text}\` ➔ ไพ่ใบที่สอง: \`${nextCard.text}\`\n`;
      if (isWin) {
        const winMoney = Math.floor(round.bet * gCfg.payoutMultiplier);
        await addReward(winMoney);
        banner += `🎉 **ทายถูก!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
      } else {
        banner += `💀 **ทายผิด!** เสียเดิมพัน \`${round.bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ================= 5. เกม ROULETTE =================
    if (interaction.customId.startsWith('gamble_play_roulette_')) {
      if (!(await deductBet())) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const choice = interaction.customId.replace('gamble_play_roulette_', '');
      const isWin = Math.random() * 100 < gCfg.winRate;
      let resultColor = choice;
      if (!isWin) {
        resultColor = choice === 'red' ? 'black' : 'red';
      }
      const colorMap = { red: '🔴 สีแดง', black: '⚫ สีดำ', green: '🟢 เลข 0' };

      session.betAmount = gCfg.minBet;
      let banner = `🎡 วงล้อหยุดที่: **${colorMap[resultColor]}** *(คุณแทง ${colorMap[choice]})*\n`;
      if (isWin) {
        const mult = choice === 'green' ? gCfg.payoutMultiplier * 2.5 : gCfg.payoutMultiplier;
        const winMoney = Math.floor(bet * mult);
        await addReward(winMoney);
        banner += `🎉 **ชนะเดิมพัน!** รับเงินรางวัล ${currencyIcon} **\`${winMoney.toLocaleString()}\`** ${currencyName}!`;
      } else {
        banner += `💀 **แพ้เดิมพัน!** เสียเงิน \`${bet.toLocaleString()}\` ${currencyName}`;
      }

      const container = await buildGamblePanel(interaction, banner);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ================= 6. เกม RACE (แข่งม้า) =================
    if (interaction.customId.startsWith('gamble_play_race_')) {
      if (!(await deductBet())) {
        return interaction.reply({
          content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอสำหรับเดิมพัน \`${bet.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const pickedHorse = parseInt(interaction.customId.replace('gamble_play_race_', ''), 10);
      const isWin = Math.random() * 100 < gCfg.winRate;
      let winnerHorse = pickedHorse;
      if (!isWin) {
        const others = [1, 2, 3, 4].filter((n) => n !== pickedHorse);
        winnerHorse = others[Math.floor(Math.random() * others.length)];
      }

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
    .setDescription('เล่นเกมพนันทั้ง 6 เกม (Blackjack, Slot, Russian Roulette, Hi-Low, Roulette, Race)'),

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

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id);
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