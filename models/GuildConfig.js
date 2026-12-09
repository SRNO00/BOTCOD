import mongoose from 'mongoose';

const guildConfigSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  staffRoleId: { type: String, default: null },
  currencyName: { type: String, default: 'เหรียญทอง' },
  currencyIcon: { type: String, default: '🪙' },
});

export default mongoose.model('GuildConfig', guildConfigSchema);