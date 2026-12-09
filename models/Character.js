import mongoose from 'mongoose';

const characterSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  userId: { type: String, required: true },
  name: { type: String, required: true },
  race: { type: String, default: 'ไม่ระบุ' },
  age: { type: String, default: 'ไม่ระบุ' },
  job: { type: String, default: 'ไม่ระบุ' },
  faction: { type: String, default: 'ไม่ระบุ' },
  hp: { type: Number, default: 100 },
  mp: { type: Number, default: 50 },
  note: { type: String, default: 'ไม่มีหมายเหตุ' },
  status: { type: String, enum: ['pending', 'approved'], default: 'pending' },
  isActive: { type: Boolean, default: false },
  requestChannelId: { type: String, default: null }, // ห้องที่ผู้เล่นกดใช้คำสั่งลงทะเบียน/ขอแก้ไข
  pendingUpdate: {
    name: String,
    race: String,
    age: String,
    job: String,
    faction: String,
    requestChannelId: String,
  },
});

export default mongoose.models.Character || mongoose.model('Character', characterSchema);