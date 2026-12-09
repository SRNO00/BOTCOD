import mongoose from 'mongoose';

const gameSettingSchema = new mongoose.Schema(
  {
    minBet: { type: Number, default: 10 },
    winRate: { type: Number, default: 50 },
    payoutMultiplier: { type: Number, default: 2 },
  },
  { _id: false }
);

const guildConfigSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  staffRoleId: { type: String, required: true },
  playerRoleId: { type: String, required: true },
  phoneRoleId: { type: String, default: null }, // ยศสำหรับคนที่มีโทรศัพท์
  approvalChannelId: { type: String, required: true }, // ห้องอนุมัติตัวละคร
  phoneLogChannelId: { type: String, default: null }, // ห้องสำหรับบอทส่งบันทึกข้อความแชทโทรศัพท์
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
  },
});

export default mongoose.models.GuildConfig || mongoose.model('GuildConfig', guildConfigSchema);