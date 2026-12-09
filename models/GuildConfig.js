import mongoose from 'mongoose';

const guildConfigSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  staffRoleId: { type: String, required: true },
  playerRoleId: { type: String, required: true },
  approvalChannelId: { type: String, required: true },
  currencyName: { type: String, default: 'เหรียญทอง' },
  currencyIcon: { type: String, default: '🪙' },
});

export default mongoose.model('GuildConfig', guildConfigSchema);