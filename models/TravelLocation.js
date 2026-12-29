import mongoose from 'mongoose';

const travelLocationSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, index: true },
    name: { type: String, required: true },           // เช่น ทวีปตะวันออก
    icon: { type: String, default: '🧭' },
    description: { type: String, default: 'พื้นที่เดินทาง' },
    group: { type: String, default: 'ทวีป' },          // กลุ่มพื้นที่ (จะสลับเฉพาะยศในกลุ่มเดียวกัน)
    roleId: { type: String, required: true },         // ยศ Discord ที่จะมอบให้เมื่อไปถึง
    cost: { type: Number, default: 0 },               // ค่าเดินทาง (0 = ฟรี)
    cooldownSec: { type: Number, default: 0 },        // คูลดาวน์ก่อนเดินทางครั้งถัดไป (วินาที)
    isOpen: { type: Boolean, default: true },         // เปิด/ปิดให้เดินทาง
  },
  { timestamps: true }
);

const travelSettingsSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, unique: true },
    logChannelId: { type: String, default: null },    // ห้องแจ้งเตือนการเดินทาง
    cooldowns: { type: Map, of: Number, default: {} }, // userId -> timestamp (ms) ที่จะเดินทางได้อีกครั้ง
  },
  { timestamps: true }
);

export const TravelLocation =
  mongoose.models.TravelLocation || mongoose.model('TravelLocation', travelLocationSchema);

export const TravelSettings =
  mongoose.models.TravelSettings || mongoose.model('TravelSettings', travelSettingsSchema);