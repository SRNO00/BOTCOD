import mongoose from 'mongoose';

const shopItemSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  name: { type: String, required: true },
  icon: { type: String, default: '📦' },
  description: { type: String, default: 'ไม่มีคำอธิบาย' },
  buyPrice: { type: Number, default: 0 },
  sellPrice: { type: Number, default: 0 },
  stock: { type: Number, default: -1 },
  inShop: { type: Boolean, default: false },
  hpBonus: { type: Number, default: 0 },
  mpBonus: { type: Number, default: 0 },
  isLuxury: { type: Boolean, default: false }, // true = สินค้าฟุ่มเฟือย (คิดภาษีตอนซื้อ)
});

export default mongoose.models.ShopItem || mongoose.model('ShopItem', shopItemSchema);