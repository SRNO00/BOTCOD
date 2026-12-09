import mongoose from 'mongoose';

const characterWalletSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  guildId: { type: String, required: true },
  balance: { type: Number, default: 0, min: 0 },
});

// ล็อกให้ 1 คน มี 1 กระเป๋า ต่อ 1 ดิสคอร์ด (ไปดิสอื่นเงินจะแยกกัน)
characterWalletSchema.index({ userId: 1, guildId: 1 }, { unique: true });

export default mongoose.model('CharacterWallet', characterWalletSchema);