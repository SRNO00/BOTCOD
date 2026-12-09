import mongoose from 'mongoose';

const shopItemSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  name: { type: String, required: true },
  icon: { type: String, default: '📦' },
  description: { type: String, default: '' },
  buyPrice: { type: Number, default: 0 },
  sellPrice: { type: Number, default: 0 },
  stock: { type: Number, default: -1 }, // -1 = ไม่จำกัดจำนวน
  inShop: { type: Boolean, default: true },
});

export default mongoose.models.ShopItem || mongoose.model('ShopItem', shopItemSchema);