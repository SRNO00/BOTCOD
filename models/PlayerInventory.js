import mongoose from 'mongoose';

const playerInventorySchema = new mongoose.Schema({
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
  userId: { type: String, required: true },
  guildId: { type: String, required: true },
  items: [
    {
      itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'ShopItem', required: true },
      quantity: { type: Number, default: 1, min: 1 },
    },
  ],
});

playerInventorySchema.index({ characterId: 1, guildId: 1 }, { unique: true });

export default mongoose.model('PlayerInventory', playerInventorySchema);