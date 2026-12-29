import mongoose from 'mongoose';

const forageItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    emoji: { type: String, default: '🎁' },
    chance: { type: Number, required: true, min: 0.01 }, // % หรือน้ำหนักการออกของ
    minQty: { type: Number, default: 1, min: 1 },
    maxQty: { type: Number, default: 1, min: 1 },
  },
  { _id: false }
);

const forageZoneSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: true },
    itemsPerRound: { type: Number, default: 5, min: 1 }, // ค่าเริ่มต้น 5 ชิ้น/รอบ
    cooldownMinutes: { type: Number, default: 60, min: 0 }, // ค่าเริ่มต้น 60 นาที (1 ชม.)
    items: { type: [forageItemSchema], default: [] },
  },
  { timestamps: true }
);

const forageCooldownSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true },
    channelId: { type: String, required: true },
    userId: { type: String, required: true },
    nextAvailableAt: { type: Date, required: true },
  },
  { timestamps: true }
);

forageCooldownSchema.index({ guildId: 1, channelId: 1, userId: 1 }, { unique: true });

export const ForageZone = mongoose.models.ForageZone || mongoose.model('ForageZone', forageZoneSchema);
export const ForageCooldown =
  mongoose.models.ForageCooldown || mongoose.model('ForageCooldown', forageCooldownSchema);