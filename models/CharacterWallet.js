import mongoose from 'mongoose';

const characterWalletSchema = new mongoose.Schema({
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
  userId: { type: String, required: true },
  guildId: { type: String, required: true },
  balance: { type: Number, default: 0, min: 0 },
});

characterWalletSchema.index({ characterId: 1, guildId: 1 }, { unique: true });

export default mongoose.model('CharacterWallet', characterWalletSchema);