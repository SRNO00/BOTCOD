import mongoose from 'mongoose';

const gameSettingSchema = new mongoose.Schema(
  {
    minBet: { type: Number, default: 10 },
    winRate: { type: Number, default: 50 }, // โอกาสชนะ (%) สำหรับเกมสุ่มผล
    payoutMultiplier: { type: Number, default: 2 }, // ตัวคูณเงินรางวัลเมื่อชนะ (เช่น 2 = ได้ 2 เท่า)
  },
  { _id: false }
);

const guildConfigSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  staffRoleId: { type: String, required: true },
  playerRoleId: { type: String, required: true },
  approvalChannelId: { type: String, required: true },
  currencyName: { type: String, default: 'เหรียญทอง' },
  currencyIcon: { type: String, default: '🪙' },
  rpEraLabel: { type: String, default: 'วันที่ 1 เดือน 1 ปีที่ 1' },
  rpBaseTimestamp: { type: Number, default: () => Date.now() },
  rpRealUpdatedAt: { type: Number, default: () => Date.now() },
  rpTimeSpeed: { type: Number, default: 1 },
  // การตั้งค่าเกมพนันทั้ง 6 เกม
  gambleSettings: {
    blackjack: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 48, payoutMultiplier: 2 }) },
    slot: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 35, payoutMultiplier: 3 }) },
    russian: { type: gameSettingSchema, default: () => ({ minBet: 20, winRate: 83, payoutMultiplier: 1.5 }) },
    hilow: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 50, payoutMultiplier: 1.9 }) },
    roulette: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 47, payoutMultiplier: 2 }) },
    race: { type: gameSettingSchema, default: () => ({ minBet: 10, winRate: 25, payoutMultiplier: 3.5 }) },
  },
});

export default mongoose.models.GuildConfig || mongoose.model('GuildConfig', guildConfigSchema);