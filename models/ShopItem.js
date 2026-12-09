import mongoose from 'mongoose';

const shopItemSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  name: { type: String, required: true },
  icon: { type: String, default: '📦' },
  description: { type: String, default: 'ไม่มีคำอธิบายไอเท็ม' },
  buyPrice: { type: Number, default: 0 },
  sellPrice: { type: Number, default: 0 },
  inShop: { type: Boolean, default: true },
  stock: { type: Number, default: -1 },
});

export default mongoose.model('ShopItem', shopItemSchema);