import mongoose from 'mongoose';

// ข้อมูลเงินเดือน / ธุรกิจ / บำนาญ แยกตามตัวละครแต่ละตัว
const characterPayrollSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true, unique: true },
  userId: { type: String, required: true },
  accountType: {
    type: String,
    enum: ['personal', 'business', 'pension'],
    default: 'personal', // personal = บุคคลธรรมดา, business = เจ้าของธุรกิจ, pension = บำนาญ/ยศพิเศษ
  },
  businessOrOrgName: { type: String, default: 'บุคคลธรรมดา' }, // ชื่อธุรกิจ หรือ ชื่อหน่วยงาน/บำนาญ
  businessTier: {
    type: String,
    enum: ['none', 'small', 'medium', 'large'],
    default: 'none',
  },
  monthlySalary: { type: Number, default: 0 }, // เงินเดือนหรือเงินบำนาญที่ได้รับต่อเดือน
  monthlyNetProfit: { type: Number, default: 0 }, // กำไรสุทธิสะสมในเดือนนี้ (สำหรับคำนวณภาษีธุรกิจวันที่ 30)
  lastPaidMonthKey: { type: String, default: '' }, // รอบเดือนที่จ่ายเงินเดือนล่าสุด เช่น "2026-12"
  lastPaidDateText: { type: String, default: 'ยังไม่เคยรับเงิน' }, // วันที่รับเงินล่าสุด
  lastBusinessTaxMonthKey: { type: String, default: '' }, // รอบเดือนที่หักภาษีธุรกิจล่าสุด
  taxExempt: { type: Boolean, default: false }, // ยกเว้นภาษีเฉพาะตัวละคร (ถ้าสตาฟกำหนด)
});

// ประวัติใบแจ้งรายการหักภาษี (Government Tax System)
const taxReceiptSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
  userId: { type: String, required: true },
  transactionId: { type: String, required: true }, // เช่น TAX-202612-001
  taxType: { type: String, enum: ['personal', 'business', 'luxury', 'gamble'], required: true },
  cycleLabel: { type: String, required: true }, // เช่น "December 2026"
  grossAmount: { type: Number, required: true }, // รายได้ / กำไร / ราคาสินค้า / รางวัลพนัน
  taxAmount: { type: Number, required: true }, // ยอดภาษีที่หัก
  netAmount: { type: Number, required: true }, // ยอดสุทธิหลังหักภาษี
  itemOrOrgName: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

export const CharacterPayroll =
  mongoose.models.CharacterPayroll || mongoose.model('CharacterPayroll', characterPayrollSchema);
export const TaxReceipt =
  mongoose.models.TaxReceipt || mongoose.model('TaxReceipt', taxReceiptSchema);