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
import crypto from 'node:crypto';
import GuildConfig from '../models/GuildConfig.js';
import Character from '../models/Character.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { CharacterPayroll, TaxReceipt } from '../models/PayrollAndTax.js';
import { getActiveCharacter } from './char.js';
import { getRoleplayDateTime } from '../utils/rpTime.js';

export const DEFAULT_PERSONAL_BRACKETS = [
  { min: 0, max: 1000, rate: 0 },
  { min: 1001, max: 5000, rate: 5 },
  { min: 5001, max: 15000, rate: 10 },
  { min: 15001, max: null, rate: 15 },
];

export function getPersonalBrackets(taxCfg) {
  const b = taxCfg?.personalTaxBrackets;
  return Array.isArray(b) && b.length > 0 ? b : DEFAULT_PERSONAL_BRACKETS;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function calculateProgressivePersonalTax(income, brackets) {
  if (!income || income <= 0) return 0;
  const sorted = [...brackets].sort((a, b) => a.min - b.min);
  let totalTax = 0;

  for (const b of sorted) {
    const lowerBound = b.min === 0 ? 0 : b.min - 1;
    if (income <= lowerBound) break;
    const upperBound = b.max === null || b.max === undefined ? income : Math.min(income, b.max);
    const taxableInTier = Math.max(0, upperBound - lowerBound);
    totalTax += (taxableInTier * b.rate) / 100;
  }

  return Math.floor(totalTax);
}

async function generateTaxTransactionId(guildId, year, month) {
  const prefix = `TAX-Y${year}M${pad2(month)}`;
  const count = await TaxReceipt.countDocuments({
    guildId,
    transactionId: { $regex: `^${prefix}` },
  });
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${String(count + 1).padStart(3, '0')}-${suffix}`;
}

export function buildTaxNoticeContainer(receipt, charName, userId, currencyIcon, currencyName) {
  const titleMap = {
    personal: 'ใบแจ้งรายการหักภาษีเงินได้ประจำเดือน',
    business: 'ใบแจ้งรายการหักภาษีธุรกิจประจำเดือน (วันที่ 30)',
    luxury: 'ใบแจ้งรายการหักภาษีสินค้าฟุ่มเฟือย',
    gamble: 'ใบแจ้งรายการหักภาษีเงินได้จากการพนัน',
  };

  const grossLabelMap = {
    personal: 'เงินเดือน / รายได้',
    business: 'กำไรสุทธิประจำเดือน',
    luxury: `ราคาสินค้า (${receipt.itemOrOrgName || 'สินค้าฟุ่มเฟือย'})`,
    gamble: `เงินรางวัลพนัน (${receipt.itemOrOrgName || 'คาสิโน'})`,
  };

  const taxLabelMap = {
    personal: 'ภาษีเงินได้',
    business: 'ภาษีธุรกิจ',
    luxury: 'ภาษีสินค้าฟุ่มเฟือย',
    gamble: 'ภาษีพนัน',
  };

  const content =
    `### 🏛️ Government Tax System — ✅ ชำระแล้ว\n` +
    `**${titleMap[receipt.taxType] || 'ใบแจ้งรายการหักภาษี'}**\n` +
    `• **ผู้เสียภาษี:** **${charName}** (<@${userId}>)\n` +
    `• **รอบภาษี (ตามเวลาโรล):** ${receipt.cycleLabel}\n\n` +
    `📋 **รายละเอียดรายการ**\n` +
    `• **${grossLabelMap[receipt.taxType] || 'ยอดเงินตั้งต้น'}:** ${currencyIcon} \`${receipt.grossAmount.toLocaleString()}\` ${currencyName}\n` +
    `• **${taxLabelMap[receipt.taxType] || 'ภาษีที่หัก'}:** ${currencyIcon} \`-${receipt.taxAmount.toLocaleString()}\` ${currencyName}\n` +
    `• **เงินสุทธิ:** ${currencyIcon} **\`${receipt.netAmount.toLocaleString()}\`** ${currencyName}\n\n` +
    `• **สถานะการชำระ:** สำเร็จ\n` +
    `• **Transaction ID:** \`${receipt.transactionId}\`\n` +
    `-# เงินภาษีถูกนำส่งเข้าสู่คลังรัฐบาล / ยศผู้รับภาษีเรียบร้อยแล้ว`;

  return new ContainerBuilder()
    .setAccentColor(0x10b981)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
}

// โอนเงินภาษีที่หักได้ไปยังผู้ที่ถือ "ยศรับเงินภาษี (taxCollectorRoleId)" และเข้าคลังรัฐบาล
async function transferCollectedTaxToRole(client, guildId, config, taxAmount) {
  if (!taxAmount || taxAmount <= 0) return;

  await GuildConfig.findOneAndUpdate(
    { guildId },
    { $inc: { 'taxAndPayrollSettings.treasuryBalance': taxAmount } }
  );

  const collectorRoleId = config?.taxAndPayrollSettings?.taxCollectorRoleId;
  if (!collectorRoleId || !client) return;

  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return;

  let role = guild.roles.cache.get(collectorRoleId);
  if (!role || role.members.size === 0) {
    await guild.members.fetch().catch(() => null);
    role = guild.roles.cache.get(collectorRoleId);
  }
  if (!role || role.members.size === 0) return;

  // แบ่งโอนเงินภาษีเข้ากระเป๋าตัวละครหลักของผู้ถือยศรับเงินภาษี (หากมีหลายคนหารเท่ากัน)
  const collectors = Array.from(role.members.values());
  const sharePerCollector = Math.floor(taxAmount / collectors.length);
  if (sharePerCollector <= 0) return;

  for (const member of collectors) {
    const collectorChar = await getActiveCharacter(guildId, member.id, member).catch(() => null);
    if (collectorChar) {
      await CharacterWallet.findOneAndUpdate(
        { characterId: collectorChar._id, guildId },
        { $inc: { balance: sharePerCollector }, $setOnInsert: { userId: member.id } },
        { upsert: true }
      ).catch(() => {});
    }
  }
}

async function dispatchTaxNotice(client, guildId, config, receipt, charName, userId) {
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const container = buildTaxNoticeContainer(receipt, charName, userId, currencyIcon, currencyName);

  const logChannelId = config?.taxAndPayrollSettings?.taxLogChannelId;
  if (logChannelId && client) {
    const channel = await client.channels.fetch(logChannelId).catch(() => null);
    if (channel && channel.isTextBased()) {
      await channel.send({
        components: [container],
        flags: [MessageFlags.IsComponentsV2],
      }).catch(() => {});
    }
  }
}

// ตรวจสอบว่าผู้ใช้มียศสตาฟหรือไม่ (คนที่มียศสตาฟจะไม่ถูกเก็บภาษีทุกประเภท)
async function hasStaffRole(client, guildId, config, userId) {
  if (!config?.staffRoleId || !client) return false;
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return false;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;
  return member.roles.cache.has(config.staffRoleId);
}

// คำนวณและออกใบเสร็จภาษีสินค้าฟุ่มเฟือยตอนซื้อสินค้า (ยกเว้นสตาฟ + โอนเข้ายศรับภาษี + อิงเวลาโรล)
export async function processLuxuryPurchaseTax(client, guildId, character, userId, itemName, baseTotalPrice) {
  const config = await GuildConfig.findOne({ guildId });
  const taxSettings = config?.taxAndPayrollSettings;
  if (taxSettings?.taxEnabled === false) return { taxAmount: 0, receipt: null };

  // ไม่เก็บภาษีจากคนที่มียศสตาฟ
  if (await hasStaffRole(client, guildId, config, userId)) {
    return { taxAmount: 0, receipt: null };
  }

  const payroll = await CharacterPayroll.findOne({ guildId, characterId: character._id });
  if (payroll?.taxExempt) return { taxAmount: 0, receipt: null };

  const rate = taxSettings?.luxuryTaxRate ?? 10;
  const taxAmount = Math.floor((baseTotalPrice * rate) / 100);
  if (taxAmount <= 0) return { taxAmount: 0, receipt: null };

  const rp = getRoleplayDateTime(config);
  const transactionId = await generateTaxTransactionId(guildId, rp.year, rp.month);

  const receipt = await TaxReceipt.create({
    guildId,
    characterId: character._id,
    userId,
    transactionId,
    taxType: 'luxury',
    cycleLabel: `เดือน ${rp.month} ปีที่ ${rp.year}`,
    grossAmount: baseTotalPrice,
    taxAmount,
    netAmount: baseTotalPrice + taxAmount,
    itemOrOrgName: itemName,
  });

  await transferCollectedTaxToRole(client, guildId, config, taxAmount);
  await dispatchTaxNotice(client, guildId, config, receipt, character.name, userId);
  return { taxAmount, receipt };
}

// คำนวณและออกใบเสร็จภาษีพนันเมื่อชนะเดิมพัน (คิด % จากกำไรสุทธิ ยกเว้นสตาฟ + โอนเข้ายศรับภาษี)
export async function processGambleWinTax(client, guildId, character, userId, gameName, betAmount, grossWinAmount, precomputed = {}) {
  const config = precomputed.config || (await GuildConfig.findOne({ guildId }));
  const taxSettings = config?.taxAndPayrollSettings;
  if (taxSettings?.taxEnabled === false) return { taxAmount: 0, receipt: null };

  // ไม่เก็บภาษีจากคนที่มียศสตาฟ
  const isStaff = typeof precomputed.isStaff === 'boolean'
    ? precomputed.isStaff
    : await hasStaffRole(client, guildId, config, userId);
  if (isStaff) {
    return { taxAmount: 0, receipt: null };
  }

  const taxExempt = typeof precomputed.taxExempt === 'boolean'
    ? precomputed.taxExempt
    : Boolean((await CharacterPayroll.findOne({ guildId, characterId: character._id }))?.taxExempt);
  if (taxExempt) return { taxAmount: 0, receipt: null };

  const profit = Math.max(0, grossWinAmount - betAmount);
  if (profit <= 0) return { taxAmount: 0, receipt: null };

  const rate = config?.gambleSettings?.gambleTaxRate ?? 5;
  const taxAmount = typeof precomputed.taxAmount === 'number'
    ? precomputed.taxAmount
    : Math.floor((profit * rate) / 100);
  if (taxAmount <= 0) return { taxAmount: 0, receipt: null };

  const rp = getRoleplayDateTime(config);
  const transactionId = await generateTaxTransactionId(guildId, rp.year, rp.month);

  const receipt = await TaxReceipt.create({
    guildId,
    characterId: character._id,
    userId,
    transactionId,
    taxType: 'gamble',
    cycleLabel: `เดือน ${rp.month} ปีที่ ${rp.year}`,
    grossAmount: grossWinAmount,
    taxAmount,
    netAmount: grossWinAmount - taxAmount,
    itemOrOrgName: gameName,
  });

  await transferCollectedTaxToRole(client, guildId, config, taxAmount);
  await dispatchTaxNotice(client, guildId, config, receipt, character.name, userId);
  return { taxAmount, receipt };
}

// ============================================================================
// ระบบจ่ายเงินเดือนและหักภาษีอัตโนมัติ (อิงวันเวลาตามในโรลทั้งหมด)
// ============================================================================
export async function runAutomatedPayrollAndTax(client, targetGuildId = null, forceMode = null) {
  const query = targetGuildId ? { guildId: targetGuildId } : {};
  const configs = await GuildConfig.find(query);

  let summary = { paidCount: 0, businessTaxCount: 0 };

  for (const config of configs) {
    const guildId = config.guildId;
    const taxCfg = config.taxAndPayrollSettings || {};
    const taxEnabled = taxCfg.taxEnabled !== false;
    const payrollDay = taxCfg.payrollDay || 25;

    // ดึงวัน/เดือน/ปี ตามเวลาในโรล
    const rp = getRoleplayDateTime(config);
    const cycleLabel = `เดือน ${rp.month} ปีที่ ${rp.year}`;

    const approvedChars = await Character.find({ guildId, status: 'approved' });

    for (const char of approvedChars) {
      let payroll = await CharacterPayroll.findOne({ guildId, characterId: char._id });
      if (!payroll) {
        payroll = await CharacterPayroll.create({
          guildId,
          characterId: char._id,
          userId: char.userId,
          accountType: 'personal',
          businessOrOrgName: 'บุคคลธรรมดา',
          businessTier: 'none',
          monthlySalary: 0,
        });
      }

      const userIsStaff = await hasStaffRole(client, guildId, config, char.userId);

      // 1. จ่ายเงินเดือน / บำนาญ ตามวันเวลาในโรล
      const isPayrollDue = forceMode === 'payroll' || (rp.day >= payrollDay && payroll.lastPaidMonthKey !== rp.monthKey);
      if (isPayrollDue && payroll.monthlySalary > 0 && (forceMode === 'payroll' || payroll.lastPaidMonthKey !== rp.monthKey)) {
        const grossSalary = payroll.monthlySalary;
        let taxAmount = 0;

        // ไม่เก็บภาษีจากคนที่มียศสตาฟ
        if (taxEnabled && !userIsStaff && !payroll.taxExempt) {
          taxAmount = calculateProgressivePersonalTax(grossSalary, getPersonalBrackets(taxCfg));
        }

        const netSalary = Math.max(0, grossSalary - taxAmount);

        await CharacterWallet.findOneAndUpdate(
          { characterId: char._id, guildId },
          { $inc: { balance: netSalary }, $setOnInsert: { userId: char.userId } },
          { upsert: true }
        );

        payroll.lastPaidMonthKey = rp.monthKey;
        payroll.lastPaidDateText = rp.fullText;
        await payroll.save();
        summary.paidCount += 1;

        if (taxAmount > 0) {
          const transactionId = await generateTaxTransactionId(guildId, rp.year, rp.month);
          const receipt = await TaxReceipt.create({
            guildId,
            characterId: char._id,
            userId: char.userId,
            transactionId,
            taxType: 'personal',
            cycleLabel,
            grossAmount: grossSalary,
            taxAmount,
            netAmount: netSalary,
            itemOrOrgName: payroll.businessOrOrgName,
          });

          await transferCollectedTaxToRole(client, guildId, config, taxAmount);
          await dispatchTaxNotice(client, guildId, config, receipt, char.name, char.userId);
        }
      }

      // 2. หักภาษีธุรกิจอัตโนมัติทุกวันที่ 30 ตามวันเวลาในโรล (ยกเว้นคนที่มียศสตาฟ)
      const isBusinessTaxDue = forceMode === 'business_tax' || (rp.day >= 30 && payroll.lastBusinessTaxMonthKey !== rp.monthKey);
      if (
        isBusinessTaxDue &&
        taxEnabled &&
        !userIsStaff &&
        !payroll.taxExempt &&
        payroll.accountType === 'business' &&
        (forceMode === 'business_tax' || payroll.lastBusinessTaxMonthKey !== rp.monthKey)
      ) {
        const profit = Math.max(0, payroll.monthlyNetProfit || 0);
        const tierRates = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };
        const rate = tierRates[payroll.businessTier] ?? 3;
        const taxAmount = Math.floor((profit * rate) / 100);

        payroll.lastBusinessTaxMonthKey = rp.monthKey;
        payroll.monthlyNetProfit = 0;
        await payroll.save();

        if (taxAmount > 0) {
          const wallet = await CharacterWallet.findOne({ characterId: char._id, guildId });
          const currentBal = wallet?.balance || 0;
          const actualDeduct = Math.min(currentBal, taxAmount);

          if (actualDeduct > 0) {
            wallet.balance -= actualDeduct;
            await wallet.save();
          }

          const transactionId = await generateTaxTransactionId(guildId, rp.year, rp.month);
          const receipt = await TaxReceipt.create({
            guildId,
            characterId: char._id,
            userId: char.userId,
            transactionId,
            taxType: 'business',
            cycleLabel,
            grossAmount: profit,
            taxAmount: actualDeduct,
            netAmount: Math.max(0, profit - actualDeduct),
            itemOrOrgName: payroll.businessOrOrgName,
          });

          await transferCollectedTaxToRole(client, guildId, config, actualDeduct);
          await dispatchTaxNotice(client, guildId, config, receipt, char.name, char.userId);
          summary.businessTaxCount += 1;
        }
      }
    }
  }

  return summary;
}

export async function buildPayrollPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const taxCfg = config?.taxAndPayrollSettings || {};
  const rp = getRoleplayDateTime(config);
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  let payroll = await CharacterPayroll.findOne({ guildId, characterId: activeChar._id });
  if (!payroll) {
    payroll = await CharacterPayroll.create({
      guildId,
      characterId: activeChar._id,
      userId,
      accountType: 'personal',
      businessOrOrgName: 'บุคคลธรรมดา',
      businessTier: 'none',
      monthlySalary: 0,
    });
  }

  const typeLabelMap = {
    personal: '👤 บุคคลธรรมดา (เสียภาษีเงินได้ขั้นบันได)',
    business: `🏢 เจ้าของธุรกิจ (ขนาด${payroll.businessTier === 'large' ? 'ใหญ่ 8%' : payroll.businessTier === 'medium' ? 'กลาง 5%' : 'เล็ก 3%'})`,
    pension: '🎖️ ยศพิเศษ / เงินบำนาญ',
  };

  const recentReceipts = await TaxReceipt.find({ guildId, characterId: activeChar._id })
    .sort({ createdAt: -1 })
    .limit(5);

  const receiptLines = recentReceipts.length
    ? recentReceipts
        .map(
          (r) =>
            `• \`${r.transactionId}\` (${r.cycleLabel}) — หักภาษี ${currencyIcon} \`-${r.taxAmount.toLocaleString()}\` ${currencyName}`
        )
        .join('\n')
    : '*ยังไม่มีประวัติการถูกหักภาษี*';

  let taxStatusBanner = taxCfg.taxEnabled !== false
    ? `🟢 **เปิดจัดเก็บภาษีอัตโนมัติ** *(จ่ายเงินเดือนวันที่ ${taxCfg.payrollDay || 25} | ภาษีธุรกิจวันที่ 30 ตามเวลาในโรล)*`
    : '🔴 **ปิดการจัดเก็บภาษีชั่วคราว (สตาฟปิดระบบภาษี)**';

  if (isStaff) {
    taxStatusBanner += `\n🛡️ **สถานะของคุณ:** มียศสตาฟ *(ได้รับการยกเว้นภาษีทุกประเภทอัตโนมัติ)*`;
  }

  const content =
    `### 💼 ข้อมูลเงินเดือนและภาษีประจำตัวละคร\n` +
    `🕰️ **วันเวลาปัจจุบันในโรล:** ${rp.fullText}\n` +
    `🎭 **ผู้รับเงิน / ผู้เสียภาษี:** **${activeChar.name}** *(แยกบัญชีตามตัวละคร)*\n` +
    `🏛️ **สถานะระบบภาษี:** ${taxStatusBanner}\n\n` +
    `📋 **รายละเอียดตำแหน่งและรายได้**\n` +
    `• **ประเภทสถานะ:** ${typeLabelMap[payroll.accountType]}\n` +
    `• **ชื่อธุรกิจ / หน่วยงาน:** **${payroll.businessOrOrgName}**\n` +
    `• **เงินเดือน / บำนาญต่อเดือน:** ${currencyIcon} **\`${payroll.monthlySalary.toLocaleString()}\`** ${currencyName}\n` +
    (payroll.accountType === 'business'
      ? `• **กำไรสุทธิสะสมรอบเดือนนี้:** ${currencyIcon} \`${(payroll.monthlyNetProfit || 0).toLocaleString()}\` ${currencyName}\n`
      : '') +
    `• **วันที่รับเงินล่าสุด (ตามเวลาในโรล):** \`${payroll.lastPaidDateText}\`\n\n` +
    `🧾 **ประวัติใบแจ้งหักภาษีล่าสุด (5 รายการ)**\n${receiptLines}`;

  const container = new ContainerBuilder()
    .setAccentColor(0x0ea5e9)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('payroll_btn_refresh')
          .setLabel('🔄 รีเฟรชข้อมูล')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('payroll_btn_rates')
          .setLabel('📊 ดูตารางอัตราภาษีทั้งหมด')
          .setStyle(ButtonStyle.Primary)
      )
    );

  return container;
}

export async function handlePayrollInteraction(interaction) {
  if (!interaction.isButton()) return;

  if (interaction.customId === 'payroll_btn_refresh') {
    const container = await buildPayrollPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.customId === 'payroll_btn_rates') {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    const taxCfg = config?.taxAndPayrollSettings || {};
    const brackets = getPersonalBrackets(taxCfg);
    const biz = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };
    const gambleTaxRate = config?.gambleSettings?.gambleTaxRate ?? 5;

    const bracketLines = brackets
      .map((b) => `• รายได้ \`${b.min.toLocaleString()}\` – \`${b.max ? b.max.toLocaleString() : 'ขึ้นไป'}\` : **\`${b.rate}%\`**`)
      .join('\n');

    return interaction.reply({
      content:
        `### 📊 ตารางอัตราภาษีของเซิร์ฟเวอร์\n` +
        `**1. ภาษีเงินได้บุคคลธรรมดา (หักวันจ่ายเงินเดือนวันที่ ${taxCfg.payrollDay || 25} ในโรล)**\n${bracketLines}\n\n` +
        `**2. ภาษีธุรกิจ (หักทุกวันที่ 30 ในโรล จากกำไรสุทธิ)**\n` +
        `• ขนาดเล็ก: **\`${biz.small}%\`** | ขนาดกลาง: **\`${biz.medium}%\`** | ขนาดใหญ่: **\`${biz.large}%\`**\n\n` +
        `**3. ภาษีสินค้าฟุ่มเฟือย (หักตอนซื้อสินค้าฟุ่มเฟือยในร้านค้า)**\n` +
        `• อัตราภาษีสินค้าฟุ่มเฟือย: **\`${taxCfg.luxuryTaxRate ?? 10}%\`**\n\n` +
        `**4. ภาษีพนัน (หักจากกำไรสุทธิเมื่อชนะพนัน)**\n` +
        `• อัตราภาษีพนัน: **\`${gambleTaxRate}%\`**`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('เงินเดือน')
    .setDescription('ตรวจสอบชื่อธุรกิจ เงินเดือน วันที่รับเงินล่าสุด และประวัติใบหักภาษีของตัวละคร'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/ตั้งค่า` ก่อน',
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

    const container = await buildPayrollPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};