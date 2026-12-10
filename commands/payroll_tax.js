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
import Character from '../models/Character.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { CharacterPayroll, TaxReceipt } from '../models/PayrollAndTax.js';
import { getActiveCharacter } from './char.js';

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getThaiDateParts() {
  const th = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const year = th.getUTCFullYear();
  const month = th.getUTCMonth() + 1;
  const day = th.getUTCDate();
  const hour = th.getUTCHours();
  const minute = th.getUTCMinutes();
  const monthKey = `${year}-${pad2(month)}`;
  const cycleLabel = `${MONTH_NAMES_EN[month - 1]} ${year}`;
  const fullDateText = `${pad2(day)}/${pad2(month)}/${year} เวลา ${pad2(hour)}:${pad2(minute)} น.`;
  return { year, month, day, hour, minute, monthKey, cycleLabel, fullDateText };
}

// คำนวณภาษีเงินได้บุคคลธรรมดาแบบขั้นบันได (ตรงตามตารางในภาพ: 25,000 -> ภาษี 1,050)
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

// สร้างรหัสใบเสร็จภาษี เช่น TAX-202612-001
async function generateTaxTransactionId(guildId, year, month) {
  const prefix = `TAX-${year}${pad2(month)}`;
  const count = await TaxReceipt.countDocuments({
    guildId,
    transactionId: { $regex: `^${prefix}` },
  });
  return `${prefix}-${String(count + 1).padStart(3, '0')}`;
}

// สร้างการ์ดใบแจ้งรายการหักภาษี (Government Tax System)
export function buildTaxNoticeContainer(receipt, charName, userId, currencyIcon, currencyName) {
  const titleMap = {
    personal: 'ใบแจ้งรายการหักภาษีเงินได้ประจำเดือน',
    business: 'ใบแจ้งรายการหักภาษีธุรกิจประจำเดือน (วันที่ 30)',
    luxury: 'ใบแจ้งรายการหักภาษีสินค้าฟุ่มเฟือย',
  };

  const grossLabelMap = {
    personal: 'เงินเดือน / รายได้',
    business: 'กำไรสุทธิประจำเดือน',
    luxury: `ราคาสินค้า (${receipt.itemOrOrgName || 'สินค้าฟุ่มเฟือย'})`,
  };

  const taxLabelMap = {
    personal: 'ภาษีเงินได้',
    business: 'ภาษีธุรกิจ',
    luxury: 'ภาษีสินค้าฟุ่มเฟือย',
  };

  const content =
    `### 🏛️ Government Tax System — ✅ ชำระแล้ว\n` +
    `**${titleMap[receipt.taxType]}**\n` +
    `• **ผู้เสียภาษี:** **${charName}** (<@${userId}>)\n` +
    `• **รอบภาษี:** ${receipt.cycleLabel}\n\n` +
    `📋 **รายละเอียดรายการ**\n` +
    `• **${grossLabelMap[receipt.taxType]}:** ${currencyIcon} \`${receipt.grossAmount.toLocaleString()}\` ${currencyName}\n` +
    `• **${taxLabelMap[receipt.taxType]}:** ${currencyIcon} \`-${receipt.taxAmount.toLocaleString()}\` ${currencyName}\n` +
    `• **เงินสุทธิ:** ${currencyIcon} **\`${receipt.netAmount.toLocaleString()}\`** ${currencyName}\n\n` +
    `• **สถานะการชำระ:** สำเร็จ\n` +
    `• **Transaction ID:** \`${receipt.transactionId}\`\n` +
    `-# เงินภาษีถูกนำส่งเข้าสู่คลังรัฐบาลแล้ว`;

  return new ContainerBuilder()
    .setAccentColor(0x10b981)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
}

// ส่งใบแจ้งภาษีไปยังห้อง Log ภาษี และ DM ผู้เล่น (ถ้าเปิดรับ DM)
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

// ฟังก์ชันคำนวณและหักภาษีสินค้าฟุ่มเฟือยตอนซื้อสินค้า (เรียกใช้ใน shop.js)
export async function processLuxuryPurchaseTax(client, guildId, character, userId, itemName, baseTotalPrice) {
  const config = await GuildConfig.findOne({ guildId });
  const taxSettings = config?.taxAndPayrollSettings;
  if (!taxSettings?.taxEnabled) return { taxAmount: 0, receipt: null };

  const payroll = await CharacterPayroll.findOne({ guildId, characterId: character._id });
  if (payroll?.taxExempt) return { taxAmount: 0, receipt: null };

  const rate = taxSettings.luxuryTaxRate ?? 10;
  const taxAmount = Math.floor((baseTotalPrice * rate) / 100);
  if (taxAmount <= 0) return { taxAmount: 0, receipt: null };

  const { year, month, cycleLabel } = getThaiDateParts();
  const transactionId = await generateTaxTransactionId(guildId, year, month);

  const receipt = await TaxReceipt.create({
    guildId,
    characterId: character._id,
    userId,
    transactionId,
    taxType: 'luxury',
    cycleLabel,
    grossAmount: baseTotalPrice,
    taxAmount,
    netAmount: baseTotalPrice + taxAmount,
    itemOrOrgName: itemName,
  });

  await GuildConfig.findOneAndUpdate(
    { guildId },
    { $inc: { 'taxAndPayrollSettings.treasuryBalance': taxAmount } }
  );

  await dispatchTaxNotice(client, guildId, config, receipt, character.name, userId);
  return { taxAmount, receipt };
}

// ============================================================================
// ระบบรันจ่ายเงินเดือนอัตโนมัติ + หักภาษีเงินได้ + หักภาษีธุรกิจวันที่ 30
// ============================================================================
export async function runAutomatedPayrollAndTax(client, targetGuildId = null, forceMode = null) {
  const query = targetGuildId ? { guildId: targetGuildId } : {};
  const configs = await GuildConfig.find(query);
  const { year, month, day, monthKey, cycleLabel, fullDateText } = getThaiDateParts();

  let summary = { paidCount: 0, businessTaxCount: 0 };

  for (const config of configs) {
    const guildId = config.guildId;
    const taxCfg = config.taxAndPayrollSettings || {};
    const taxEnabled = taxCfg.taxEnabled !== false;
    const payrollDay = taxCfg.payrollDay || 25;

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

      // 1. จ่ายเงินเดือน / บำนาญ + หักภาษีเงินได้บุคคลธรรมดาในวันจ่ายเงินเดือน
      const isPayrollDue = forceMode === 'payroll' || (day >= payrollDay && payroll.lastPaidMonthKey !== monthKey);
      if (isPayrollDue && payroll.monthlySalary > 0 && payroll.lastPaidMonthKey !== monthKey) {
        const grossSalary = payroll.monthlySalary;
        let taxAmount = 0;

        // คิดภาษีเงินได้สำหรับบุคคลธรรมดา (หรือผู้ที่ไม่อยู่ในหมวดยกเว้นภาษี)
        if (taxEnabled && !payroll.taxExempt && payroll.accountType !== 'business') {
          taxAmount = calculateProgressivePersonalTax(grossSalary, taxCfg.personalTaxBrackets || []);
        }

        const netSalary = Math.max(0, grossSalary - taxAmount);

        await CharacterWallet.findOneAndUpdate(
          { characterId: char._id, guildId },
          { $inc: { balance: netSalary }, $setOnInsert: { userId: char.userId } },
          { upsert: true }
        );

        payroll.lastPaidMonthKey = monthKey;
        payroll.lastPaidDateText = fullDateText;
        await payroll.save();
        summary.paidCount += 1;

        if (taxAmount > 0) {
          const transactionId = await generateTaxTransactionId(guildId, year, month);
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

          await GuildConfig.findOneAndUpdate(
            { guildId },
            { $inc: { 'taxAndPayrollSettings.treasuryBalance': taxAmount } }
          );

          await dispatchTaxNotice(client, guildId, config, receipt, char.name, char.userId);
        }
      }

      // 2. หักภาษีธุรกิจอัตโนมัติทุกวันที่ 30 (คิดจากกำไรสุทธิ ไม่ใช่รายรับทั้งหมด)
      const isBusinessTaxDue = forceMode === 'business_tax' || (day >= 30 && payroll.lastBusinessTaxMonthKey !== monthKey);
      if (
        isBusinessTaxDue &&
        taxEnabled &&
        !payroll.taxExempt &&
        payroll.accountType === 'business' &&
        payroll.lastBusinessTaxMonthKey !== monthKey
      ) {
        const profit = Math.max(0, payroll.monthlyNetProfit || 0);
        const tierRates = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };
        const rate = tierRates[payroll.businessTier] ?? 3;
        const taxAmount = Math.floor((profit * rate) / 100);

        payroll.lastBusinessTaxMonthKey = monthKey;
        payroll.monthlyNetProfit = 0; // รีเซ็ตกำไรสุทธิรอบเดือนหลังคำนวณภาษี
        await payroll.save();

        if (taxAmount > 0) {
          const wallet = await CharacterWallet.findOne({ characterId: char._id, guildId });
          const currentBal = wallet?.balance || 0;
          const actualDeduct = Math.min(currentBal, taxAmount);

          if (actualDeduct > 0) {
            wallet.balance -= actualDeduct;
            await wallet.save();
          }

          const transactionId = await generateTaxTransactionId(guildId, year, month);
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

          await GuildConfig.findOneAndUpdate(
            { guildId },
            { $inc: { 'taxAndPayrollSettings.treasuryBalance': actualDeduct } }
          );

          await dispatchTaxNotice(client, guildId, config, receipt, char.name, char.userId);
          summary.businessTaxCount += 1;
        }
      }
    }
  }

  return summary;
}

// ============================================================================
// แผงตรวจสอบข้อมูลเงินเดือนและภาษีของตัวละคร (/เงินเดือน)
// ============================================================================
export async function buildPayrollPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const taxCfg = config?.taxAndPayrollSettings || {};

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

  const taxStatusBanner = taxCfg.taxEnabled !== false
    ? `🟢 **เปิดจัดเก็บภาษีอัตโนมัติ** *(จ่ายเงินเดือนทุกวันที่ ${taxCfg.payrollDay || 25} | ภาษีธุรกิจทุกวันที่ 30)*`
    : '🔴 **ปิดการจัดเก็บภาษีชั่วคราว (สตาฟปิดระบบภาษี)**';

  const content =
    `### 💼 ข้อมูลเงินเดือนและภาษีประจำตัวละคร\n` +
    `🎭 **ผู้รับเงิน / ผู้เสียภาษี:** **${activeChar.name}** *(แยกบัญชีตามตัวละคร)*\n` +
    `🏛️ **สถานะระบบภาษี:** ${taxStatusBanner}\n\n` +
    `📋 **รายละเอียดตำแหน่งและรายได้**\n` +
    `• **ประเภทสถานะ:** ${typeLabelMap[payroll.accountType]}\n` +
    `• **ชื่อธุรกิจ / หน่วยงาน:** **${payroll.businessOrOrgName}**\n` +
    `• **เงินเดือน / บำนาญต่อเดือน:** ${currencyIcon} **\`${payroll.monthlySalary.toLocaleString()}\`** ${currencyName}\n` +
    (payroll.accountType === 'business'
      ? `• **กำไรสุทธิสะสมรอบเดือนนี้:** ${currencyIcon} \`${(payroll.monthlyNetProfit || 0).toLocaleString()}\` ${currencyName}\n`
      : '') +
    `• **วันที่รับเงินล่าสุด:** \`${payroll.lastPaidDateText}\`\n\n` +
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
    const brackets = taxCfg.personalTaxBrackets || [];
    const biz = taxCfg.businessTaxRates || { small: 3, medium: 5, large: 8 };

    const bracketLines = brackets
      .map((b) => `• รายได้ \`${b.min.toLocaleString()}\` – \`${b.max ? b.max.toLocaleString() : 'ขึ้นไป'}\` : **\`${b.rate}%\`**`)
      .join('\n');

    return interaction.reply({
      content:
        `### 📊 ตารางอัตราภาษีของเซิร์ฟเวอร์\n` +
        `**1. ภาษีเงินได้บุคคลธรรมดา (หักวันจ่ายเงินเดือนวันที่ ${taxCfg.payrollDay || 25})**\n${bracketLines}\n\n` +
        `**2. ภาษีธุรกิจ (หักทุกวันที่ 30 จากกำไรสุทธิ)**\n` +
        `• ขนาดเล็ก: **\`${biz.small}%\`** | ขนาดกลาง: **\`${biz.medium}%\`** | ขนาดใหญ่: **\`${biz.large}%\`**\n\n` +
        `**3. ภาษีสินค้าฟุ่มเฟือย (หักตอนซื้อสินค้าฟุ่มเฟือยในร้านค้า)**\n` +
        `• อัตราภาษีสินค้าฟุ่มเฟือย: **\`${taxCfg.luxuryTaxRate ?? 10}%\`**`,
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