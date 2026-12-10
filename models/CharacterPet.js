import mongoose from 'mongoose';

const characterPetSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
  userId: { type: String, required: true },
  speciesKey: { type: String, required: true }, // เช่น "cat", "dog", "capybara"
  petName: { type: String, required: true },
  lastPetDateKey: { type: String, default: '' }, // เก็บวันที่ลูบหัวล่าสุด YYYY-MM-DD (จำกัด 1 ครั้ง/วัน)
  lastInteractionLog: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

export default mongoose.models.CharacterPet || mongoose.model('CharacterPet', characterPetSchema);