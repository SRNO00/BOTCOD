import mongoose from 'mongoose';

const shopItemSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  name: { type: String, required: true },
  icon: { type: String, default: '📦' },
  description: { type: String, default: '' },
  buyPrice: { type: Number, default: 0 },
  sellPrice: { type: Number, default: 0 },
  stock: { type: Number, default: -1 },
  inShop: { type: Boolean, default: true },
  hpBonus: { type: Number, default: 0 }, // ค่า HP ที่เพิ่มเมื่อกดใช้
  mpBonus: { type: Number, default: 0 }, // ค่า MP ที่เพิ่มเมื่อกดใช้
});

export default mongoose.models.ShopItem || mongoose.model('ShopItem', shopItemSchema);