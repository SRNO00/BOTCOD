import mongoose from 'mongoose';

const guildConfigSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  staffRoleId: { type: String, required: true },
  playerRoleId: { type: String, required: true },
  approvalChannelId: { type: String, required: true },
  currencyName: { type: String, default: 'เหรียญทอง' },
  currencyIcon: { type: String, default: '🪙' },
  // ระบบนาฬิกาเฉพาะของโรล
  rpEraLabel: { type: String, default: 'วันที่ 1 เดือน 1 ปีที่ 1' },
  rpBaseTimestamp: { type: Number, default: () => Date.now() }, // เวลาอ้างอิงในโลกโรล (ms)
  rpRealUpdatedAt: { type: Number, default: () => Date.now() }, // เวลาจริงตอนสตาฟกดตั้งค่า (ms)
  rpTimeSpeed: { type: Number, default: 1 }, // 1 = เท่าเวลาจริง, 0 = หยุดเวลา, 2 = เร็ว 2 เท่า
});

export default mongoose.models.GuildConfig || mongoose.model('GuildConfig', guildConfigSchema);