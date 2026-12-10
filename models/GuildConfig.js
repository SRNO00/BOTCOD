import mongoose from 'mongoose';

const gameSettingSchema = new mongoose.Schema(
  {
    minBet: { type: Number, default: 10 },
    winRate: { type: Number, default: 50 },
    payoutMultiplier: { type: Number, default: 2 },
  },
  { _id: false }
);

const taxBracketSchema = new mongoose.Schema(
  {
    min: { type: Number, required: true },
    max: { type: Number, default: null }, // null = ไม่จำกัดเพดาน
    rate: { type: Number, required: true }, // เปอร์เซ็นต์ เช่น 3, 5, 8
  },
  { _id: false }
);

const guildConfigSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  staffRoleId: { type: String, required: true },
  playerRoleId: { type: String, required: true },
  phoneRoleId: { type: String, default: null },
  approvalChannelId: { type: String, required: true },
  phoneLogChannelId: { type: String, default: null },
  currencyName: { type: String, default: 'เหรียญทอง' },
  currencyIcon: { type: String, default: '🪙' },
  rpEraLabel: { type: String, default: 'วันที่ 1 เดือน 1 ปีที่ 1' },
  rpBaseTimestamp: { type: Number, default: () => Date.now() },
  rpRealUpdatedAt: { type: Number, default: () => Date.now() },
  rpTimeSpeed: { type: Number, default: 1 },
  gambleSettings: {
    blackjack: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 48, payoutMultiplier: 2 }) },
    slot: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 35, payoutMultiplier: 3 }) },
    russian: { type: gameSettingSchema, default: () => ({ minBet: 20, winRate: 83, payoutMultiplier: 1.5 }) },
    hilow: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 50, payoutMultiplier: 1.9 }) },
    roulette: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 47, payoutMultiplier: 2 }) },
    race: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 25, payoutMultiplier: 3.5 }) },
    shots: { type: gameSettingSchema, default: () => ({ minBet: 50, winRate: 40, payoutMultiplier: 2 }) },
  },
  lotterySettings: {
    ticketPrice: { type: Number, default: 50 },
    prizeAmount: { type: Number, default: 2000 },
    announceChannelId: { type: String, default: null },
  },
  petSettings: {
    defaultPrice: { type: Number, default: 500 },
    happyChance: { type: Number, default: 40 },
    customPrices: { type: Map, of: Number, default: {} },
    disabledSpecies: { type: [String], default: [] },
    dialoguePool: {
      type: [String],
      default: [
        'เอียงคอมองคุณอย่างสงสัย แล้วเดินไปนอนขดตัว...',
        'ส่งเสียงร้องเบาๆ ก่อนจะหันหลังให้เหมือนง่วงนอน',
        'ดมมือคุณฟุดฟิด แต่ดูเหมือนวันนี้จะยังไม่มีอารมณ์ใบ้เลข',
        'สะบัดหางไปมาแล้วเดินหนีไปเล่นมุมห้อง',
      ],
    },
  },
  // ตั้งค่าระบบเงินเดือนและระบบภาษีอัตโนมัติ
  taxAndPayrollSettings: {
    taxEnabled: { type: Boolean, default: true }, // สตาฟเปิด/ปิดการเก็บภาษีทั้งเซิร์ฟเวอร์ได้
    payrollDay: { type: Number, default: 25 }, // วันที่จ่ายเงินเดือนประจำเดือน (1-28)
    taxLogChannelId: { type: String, default: null }, // ห้องส่งใบแจ้งรายการหักภาษี
    treasuryBalance: { type: Number, default: 0 }, // คลังรัฐบาล (ยอดภาษีสะสม)
    luxuryTaxRate: { type: Number, default: 10 }, // ภาษีสินค้าฟุ่มเฟือย (%) ตอนซื้อสินค้า
    businessTaxRates: {
      small: { type: Number, default: 3 }, // ขนาดเล็ก 3%
      medium: { type: Number, default: 5 }, // ขนาดกลาง 5%
      large: { type: Number, default: 8 }, // ขนาดใหญ่ 8%
    },
    personalTaxBrackets: {
      type: [taxBracketSchema],
      default: () => [
        { min: 0, max: 5000, rate: 0 },
        { min: 5001, max: 10000, rate: 3 },
        { min: 10001, max: 20000, rate: 5 },
        { min: 20001, max: 35000, rate: 8 },
        { min: 35001, max: 50000, rate: 12 },
        { min: 50001, max: null, rate: 15 },
      ],
    },
  },
});

export default mongoose.models.GuildConfig || mongoose.model('GuildConfig', guildConfigSchema);