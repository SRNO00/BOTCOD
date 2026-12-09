import mongoose from 'mongoose';

const characterSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  userId: { type: String, required: true },
  name: { type: String, required: true },
  bio: { type: String, default: 'ไม่มีข้อมูลตัวละคร' },
  status: { type: String, enum: ['pending', 'approved'], default: 'pending' },
  isActive: { type: Boolean, default: false },
});

export default mongoose.model('Character', characterSchema);