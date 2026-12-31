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
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import Character from '../models/Character.js';
import CharacterWallet from '../models/CharacterWallet.js';
import ShopItem from '../models/ShopItem.js';
import PlayerInventory from '../models/PlayerInventory.js';
import { LotteryDraw, LotteryTicket } from '../models/LotteryData.js';
import { getActiveCharacter } from './char.js';
import { getRoleplayDateTime } from '../utils/rpTime.js';

function randInt(min, maxInclusive) {
  return crypto.randomInt(min, maxInclusive + 1);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function parseDrawKeyToNumber(key) {
  const match = String(key || '').match(/^Y(\d+)-M(\d+)-D(\d+)$/);
  if (!match) return null;
  return (
    parseInt(match[1], 10) * 10000 +
    parseInt(match[2], 10) * 100 +
    parseInt(match[3], 10)
  );
}

// คำนวณงวดหวยปัจจุบันตาม "วันเวลาในโรล" (วันที่ 1-15 เปิดขายงวดวันที่ 16 / วันที่ 16-30 เปิดขายงวดวันที่ 1 เดือนถัดไป)
export function getCurrentDrawInfo(config) {
  const rp = getRoleplayDateTime(config);
  let year = rp.year;
  let month = rp.month;
  const day = rp.day;

  let targetDay = 16;
  if (day < 16) {
    targetDay = 16;
  } else {
    targetDay = 1;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  const drawKey = `Y${year}-M${pad2(month)}-D${pad2(targetDay)}`;
  const drawLabel = `งวดวันที่ ${targetDay} เดือน ${month} ปีที่ ${year} (ตามเวลาในโรล)`;
  return { drawKey, drawLabel, year, month, targetDay, rp };
}

// ส่งประกาศผลหวยเข้าห้องแจ้งเตือนที่สตาฟตั้งค่าไว้
export async function announceLotteryResult(client, guildId, config, draw) {
  const channelId = config?.lotterySettings?.announceChannelId;
  if (!channelId || !client || !draw?.winningNumber) return;

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return;

  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const prizeAmount = config?.lotterySettings?.prizeAmount ?? 2000;

  // ค้นหาผู้โชคดีที่ซื้อเลขตรงกับรางวัลในงวดนี้
  const winningTickets = await LotteryTicket.find({
    guildId,
    drawKey: draw.drawKey,
    purchasedNumbers: draw.winningNumber,
  });

  let winnersText = '*งวดนี้ยังไม่มีผู้โชคดีถูกรางวัล*';
  if (winningTickets.length > 0) {
    const winnerLines = [];
    for (const t of winningTickets) {
      const char = await Character.findById(t.characterId).catch(() => null);
      const charName = char ? `**${char.name}**` : 'ตัวละคร';
      winnerLines.push(`• 🏆 ${charName} (<@${t.userId}>)`);
    }
    winnersText = winnerLines.join('\n');
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xfacc15)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 📣 ประกาศผลสลากกินแบ่งประจำเมือง!\n` +
          `📅 **${draw.drawLabel}**\n\n` +
          `🎯 **เลขรางวัลที่ออก (2 ตัวท้าย):**\n` +
          `# 🎊 \`${draw.winningNumber}\` 🎊\n\n` +
          `💰 **เงินรางวัล:** ${currencyIcon} **\`${prizeAmount.toLocaleString()}\`** ${currencyName}\n` +
          `🎉 **รายชื่อผู้โชคดีในงวดนี้ (${winningTickets.length} คน):**\n${winnersText}\n\n` +
          `-# ผู้ที่ถูกรางวัลสามารถพิมพ์คำสั่ง \`/หวย\` เพื่อกดปุ่มขึ้นเงินรางวัลเข้ากระเป๋าได้ทันที!`
      )
    );

  await channel
    .send({
      components: [container],
      flags: [MessageFlags.IsComponentsV2],
    })
    .catch(() => {});
}

// ตรวจสอบและออกรางวัลให้ทุกงวดที่ถึงกำหนดวันที่ 1 หรือ 16 ตามเวลาในโรลแล้ว
export async function processDueLotteryDraws(guildId, config, client = null) {
  const rp = getRoleplayDateTime(config);
  const nowNum = parseDrawKeyToNumber(rp.dateKey);
  if (nowNum === null) return;

  const pendingDraws = await LotteryDraw.find({ guildId, winningNumber: null });
  for (const draw of pendingDraws) {
    const drawNum = parseDrawKeyToNumber(draw.drawKey);
    // เมื่อวันเวลาในโรลเดินถึงหรือเลยวันที่กำหนดออกรางวัล (<= nowNum) ให้ออกรางวัลทันทีแบบ Atomic
    if (drawNum !== null && drawNum <= nowNum) {
      const winNum = pad2(randInt(0, 99));
      const updatedDraw = await LotteryDraw.findOneAndUpdate(
        { _id: draw._id, winningNumber: null },
        { $set: { winningNumber: winNum, drawnAt: new Date() } },
        { returnDocument: 'after' }
      );

      if (updatedDraw && client) {
        await announceLotteryResult(client, guildId, config, updatedDraw);
      }
    }
  }
}

// ฟังก์ชันสำหรับให้ Loop ใน bot.js เรียกตรวจออกรางวัลหวยอัตโนมัติทุกเซิร์ฟเวอร์
export async function runAutomatedLotteryDraws(client) {
  const configs = await GuildConfig.find({});
  for (const config of configs) {
    await processDueLotteryDraws(config.guildId, config, client).catch(() => {});
    // สร้างแผงหวยงวดถัดไปเตรียมไว้ล่วงหน้า
    await getOrCreateCurrentDraw(config.guildId, config, client).catch(() => {});
  }
}

// ดึงหรือสร้างแผงสลากงวดปัจจุบันตามวันเวลาในโรล
export async function getOrCreateCurrentDraw(guildId, config = null, client = null) {
  const cfg = config || (await GuildConfig.findOne({ guildId }));
  await processDueLotteryDraws(guildId, cfg, client);
  const { drawKey, drawLabel } = getCurrentDrawInfo(cfg);

  let draw = await LotteryDraw.findOne({ guildId, drawKey });
  if (!draw) {
    const boardSet = new Set();
    while (boardSet.size < 10) {
      boardSet.add(pad2(randInt(0, 99)));
    }
    try {
      draw = await LotteryDraw.create({
        guildId,
        drawKey,
        drawLabel,
        boardNumbers: Array.from(boardSet).sort(),
        winningNumber: null,
      });
    } catch (err) {
      if (err?.code === 11000) {
        draw = await LotteryDraw.findOne({ guildId, drawKey });
      } else {
        throw err;
      }
    }
  }
  return draw;
}

async function getOrCreateTicket(guildId, characterId, userId, drawKey) {
  let ticket = await LotteryTicket.findOne({ guildId, characterId, drawKey });
  if (!ticket) {
    try {
      ticket = await LotteryTicket.create({
        guildId,
        characterId,
        userId,
        drawKey,
        purchasedNumbers: [],
        petHintNumbers: [],
      });
    } catch (err) {
      if (err?.code === 11000) {
        ticket = await LotteryTicket.findOne({ guildId, characterId, drawKey });
      } else {
        throw err;
      }
    }
  }
  return ticket;
}

async function grantLotteryTicketItem(guildId, characterId, userId, drawLabel) {
  const itemName = `ใบลอตเตอรี่ (${drawLabel})`.slice(0, 90);
  let shopItem = await ShopItem.findOne({ guildId, name: itemName });
  if (!shopItem) {
    shopItem = await ShopItem.create({
      guildId,
      name: itemName,
      icon: '🎟️',
      description: `สลากกินแบ่งประจำ${drawLabel} (ตรวจผลรางวัลได้ที่คำสั่ง /หวย)`,
      buyPrice: 0,
      sellPrice: 0,
      stock: -1,
      inShop: false,
    });
  }

  let inv = await PlayerInventory.findOne({ characterId, guildId });
  if (!inv) {
    inv = await PlayerInventory.create({ characterId, userId, guildId, items: [] });
  }
  const idx = inv.items.findIndex((e) => e.itemId.toString() === shopItem._id.toString());
  if (idx >= 0) inv.items[idx].quantity += 1;
  else inv.items.push({ itemId: shopItem._id, quantity: 1 });
  await inv.save();
}

export async function buildLotteryPanel(interaction, bannerMsg = '') {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const ticketPrice = config?.lotterySettings?.ticketPrice ?? 50;
  const prizeAmount = config?.lotterySettings?.prizeAmount ?? 2000;
  const rp = getRoleplayDateTime(config);

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  const draw = await getOrCreateCurrentDraw(guildId, config, interaction.client);
  const ticket = await getOrCreateTicket(guildId, activeChar._id, userId, draw.drawKey);

  const sortedPurchased = [...ticket.purchasedNumbers].sort();
  const allAvailableNumbers = Array.from(new Set([...draw.boardNumbers, ...ticket.petHintNumbers])).sort();

  const boardDisplay = allAvailableNumbers
    .map((num) => {
      const isBought = sortedPurchased.includes(num);
      const isPetHint = ticket.petHintNumbers.includes(num);
      if (isBought) return `~~\`${num}\`~~✅`;
      if (isPetHint) return `🐾**\`${num}\`**`;
      return `\`${num}\``;
    })
    .join('  ');

  const myNumbersText = sortedPurchased.length
    ? sortedPurchased.map((n) => `🎟️ **\`${n}\`**`).join('  ')
    : '*ยังไม่ได้ซื้อเลขในงวดนี้*';

  const petHintsText = ticket.petHintNumbers.length
    ? `\n🐾 **เลขเด็ดที่สัตว์เลี้ยงใบ้ให้ในใบหวย:** ${ticket.petHintNumbers.map((n) => `**\`${n}\`**`).join(', ')}`
    : '';

  const lastFinishedDraw = await LotteryDraw.findOne({ guildId, winningNumber: { $ne: null } }).sort({ drawnAt: -1, _id: -1 });
  let lastResultText = '⏳ *ยังไม่มีประวัติการออกรางวัลงวดก่อนหน้า*';
  let claimableTicket = null;
  let claimableDraw = null;
  let totalClaimableCount = 0;

  // ค้นหารางวัลที่ยังไม่ได้ขึ้นเงินย้อนหลังทุกงวดของตัวละครนี้
  const unclaimedTickets = await LotteryTicket.find({
    guildId,
    characterId: activeChar._id,
    claimed: { $ne: true },
  });
  if (unclaimedTickets.length > 0) {
    const ticketByDrawKey = new Map(unclaimedTickets.map((t) => [t.drawKey, t]));
    const finishedForTickets = await LotteryDraw.find({
      guildId,
      drawKey: { $in: Array.from(ticketByDrawKey.keys()) },
      winningNumber: { $ne: null },
    }).sort({ drawnAt: -1, _id: -1 });

    for (const fDraw of finishedForTickets) {
      const t = ticketByDrawKey.get(fDraw.drawKey);
      if (t && t.purchasedNumbers.includes(fDraw.winningNumber)) {
        totalClaimableCount += 1;
        if (!claimableDraw) {
          claimableDraw = fDraw;
          claimableTicket = t;
        }
      }
    }
  }

  if (lastFinishedDraw) {
    lastResultText = `🏆 **${lastFinishedDraw.drawLabel}:** เลขที่ออกคือ **\`${lastFinishedDraw.winningNumber}\`**`;
    const prevTicket = await LotteryTicket.findOne({
      guildId,
      characterId: activeChar._id,
      drawKey: lastFinishedDraw.drawKey,
    });
    if (prevTicket && prevTicket.purchasedNumbers.includes(lastFinishedDraw.winningNumber)) {
      if (!prevTicket.claimed) {
        lastResultText += `\n🎉 **ยินดีด้วย! ใบหวยของ ${activeChar.name} ถูกรางวัล! กดปุ่มรับเงินรางวัลด้านล่างได้เลย!**`;
      } else {
        lastResultText += `\n✅ *(ขึ้นเงินรางวัลแล้ว)*`;
      }
    }
  }

  if (claimableDraw && (!lastFinishedDraw || claimableDraw.drawKey !== lastFinishedDraw.drawKey)) {
    lastResultText += `\n🎉 **คุณมีรางวัลย้อนหลังที่ยังไม่ได้ขึ้นเงินจาก ${claimableDraw.drawLabel} (เลข \`${claimableDraw.winningNumber}\`)! กดปุ่มรับเงินรางวัลด้านล่างได้เลย!**`;
  }
  if (totalClaimableCount > 1) {
    lastResultText += `\n*(มีรางวัลรอขึ้นเงินทั้งหมด ${totalClaimableCount} งวด)*`;
  }

  const drawClosedNotice = draw.winningNumber
    ? `\n🔒 **งวดนี้ออกรางวัลไปแล้ว (เลขที่ออก: \`${draw.winningNumber}\`)** — ปิดรับซื้อชั่วคราวจนกว่าจะขึ้นงวดถัดไป`
    : '';

  let content =
    `### 🎟️ แผงลอตเตอรี่โรลเพลย์ — ${draw.drawLabel}\n` +
    `🕰️ **วันเวลาปัจจุบันในโรล:** ${rp.fullText}\n` +
    `🎭 ตัวละคร: **${activeChar.name}** | ยอดเงิน: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n` +
    `📅 **กำหนดออกรางวัล:** ทุก **วันที่ 1** และ **วันที่ 16** ของเดือน *(อิงตามปฏิทินในโรล)*\n` +
    `💰 **ราคาใบละ:** ${currencyIcon} \`${ticketPrice.toLocaleString()}\` ${currencyName} | **รางวัลเลขท้าย 2 ตัว:** ${currencyIcon} **\`${prizeAmount.toLocaleString()}\`** ${currencyName}${drawClosedNotice}\n\n` +
    `📋 **เลขในใบลอตเตอรี่งวดนี้ (${draw.winningNumber ? 'ปิดรับซื้อแล้ว' : 'กดเลือกซื้อได้'}):**\n${boardDisplay}${petHintsText}\n\n` +
    `🧾 **เลขที่คุณซื้อไว้ในงวดนี้ (${sortedPurchased.length} ใบ):**\n${myNumbersText}\n\n` +
    `---\n${lastResultText}`;

  if (bannerMsg) {
    content += `\n\n${bannerMsg}`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xeab308)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  const buyableNumbers = allAvailableNumbers.filter((n) => !sortedPurchased.includes(n));
  if (!draw.winningNumber && buyableNumbers.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('lottery_buy_number')
      .setPlaceholder(`เลือกเลขหวยที่ต้องการซื้อ (ใบละ ${ticketPrice.toLocaleString()} ${currencyName})...`)
      .addOptions(
        buyableNumbers.slice(0, 25).map((num) => {
          const isHint = ticket.petHintNumbers.includes(num);
          return {
            label: `${isHint ? '🐾 เลขเด็ดสัตว์เลี้ยง: ' : '🎟️ เลขสลาก: '}${num}`,
            description: `กดเพื่อซื้อใบลอตเตอรี่หมายเลข ${num} (${ticketPrice.toLocaleString()} ${currencyName})`,
            value: num,
          };
        })
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(select));
  }

  const buttons = [
    new ButtonBuilder()
      .setCustomId('lottery_btn_refresh')
      .setLabel('🔄 รีเฟรชแผงหวย')
      .setStyle(ButtonStyle.Secondary),
  ];

  if (claimableTicket && claimableDraw) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`lottery_btn_claim:${claimableDraw.drawKey}`)
        .setLabel(`💰 ขึ้นเงินรางวัล (${prizeAmount.toLocaleString()})`)
        .setStyle(ButtonStyle.Success)
    );
  }

  container.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
  return container;
}

export async function handleLotteryInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const ticketPrice = config?.lotterySettings?.ticketPrice ?? 50;
  const prizeAmount = config?.lotterySettings?.prizeAmount ?? 2000;

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'lottery_buy_number') {
    const chosenNum = interaction.values[0];
    const draw = await getOrCreateCurrentDraw(guildId, config, interaction.client);

    if (draw.winningNumber) {
      return interaction.reply({
        content: `⚠️ **${draw.drawLabel}** ออกรางวัลไปแล้ว (\`${draw.winningNumber}\`) ไม่สามารถซื้อเพิ่มในงวดนี้ได้ครับ`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const ticket = await getOrCreateTicket(guildId, activeChar._id, userId, draw.drawKey);
    const validNumbers = new Set([...draw.boardNumbers, ...ticket.petHintNumbers]);
    if (!validNumbers.has(chosenNum)) {
      return interaction.reply({ content: `⚠️ หมายเลข \`${chosenNum}\` ไม่มีอยู่ในแผงลอตเตอรี่งวดนี้ครับ`, flags: [MessageFlags.Ephemeral] });
    }

    if (ticket.purchasedNumbers.includes(chosenNum)) {
      return interaction.reply({ content: `⚠️ คุณซื้อหมายเลข \`${chosenNum}\` ในงวดนี้ไปแล้วครับ`, flags: [MessageFlags.Ephemeral] });
    }

    const updatedWallet = await CharacterWallet.findOneAndUpdate(
      { characterId: activeChar._id, guildId, balance: { $gte: ticketPrice } },
      { $inc: { balance: -ticketPrice } },
      { returnDocument: 'after' }
    );
    if (!updatedWallet) {
      return interaction.reply({
        content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ต้องใช้ \`${ticketPrice.toLocaleString()}\` ${currencyName})`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const updatedTicket = await LotteryTicket.findOneAndUpdate(
      { _id: ticket._id, purchasedNumbers: { $ne: chosenNum } },
      { $addToSet: { purchasedNumbers: chosenNum } },
      { returnDocument: 'after' }
    );
    if (!updatedTicket) {
      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: ticketPrice } }
      );
      return interaction.reply({ content: `⚠️ คุณซื้อหมายเลข \`${chosenNum}\` ในงวดนี้ไปแล้วครับ`, flags: [MessageFlags.Ephemeral] });
    }

    await grantLotteryTicketItem(guildId, activeChar._id, userId, draw.drawLabel);

    const container = await buildLotteryPanel(
      interaction,
      `✅ **ซื้อใบลอตเตอรี่สำเร็จ!** หมายเลข **\`${chosenNum}\`** *(ได้รับไอเท็ม 🎟️ ใบลอตเตอรี่ เข้ากระเป๋าแล้ว)*`
    );
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'lottery_btn_refresh') {
      const container = await buildLotteryPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId.startsWith('lottery_btn_claim:')) {
      const drawKey = interaction.customId.replace('lottery_btn_claim:', '');
      const draw = await LotteryDraw.findOne({ guildId, drawKey });

      if (!draw || !draw.winningNumber) {
        return interaction.reply({ content: '⚠️ ไม่พบข้อมูลการออกรางวัลของงวดนี้ครับ', flags: [MessageFlags.Ephemeral] });
      }

      const claimedTicket = await LotteryTicket.findOneAndUpdate(
        {
          guildId,
          characterId: activeChar._id,
          drawKey,
          claimed: { $ne: true },
          purchasedNumbers: draw.winningNumber,
        },
        { $set: { claimed: true } },
        { returnDocument: 'after' }
      );

      if (!claimedTicket) {
        return interaction.reply({ content: '⚠️ ไม่พบสิทธิ์รับรางวัลหรือคุณรับเงินรางวัลนี้ไปแล้วครับ', flags: [MessageFlags.Ephemeral] });
      }

      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: prizeAmount }, $setOnInsert: { userId } },
        { upsert: true }
      );

      const container = await buildLotteryPanel(
        interaction,
        `🎉 **ขึ้นเงินรางวัลสำเร็จ!** **${activeChar.name}** ได้รับเงินรางวัล ${currencyIcon} **\`${prizeAmount.toLocaleString()}\`** ${currencyName}!`
      );
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('หวย')
    .setDescription('เปิดแผงลอตเตอรี่ เลือกซื้อเลขหวย และตรวจผลรางวัลงวดวันที่ 1 และ 16 (ตามเวลาในโรล)'),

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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานได้`,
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

    const container = await buildLotteryPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};