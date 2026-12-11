import mongoose from 'mongoose';

const dailyQuestSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, index: true },
    characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
    userId: { type: String, required: true, index: true },
    goodKidPoints: { type: Number, default: 0 },
    lastCompletedDate: { type: String, default: '' }, // รูปแบบ YYYY-MM-DD (เวลาไทย)
    lastCompletedType: { type: String, enum: ['minigame', 'quiz', ''], default: '' },
  },
  { timestamps: true }
);

dailyQuestSchema.index({ guildId: 1, characterId: 1 }, { unique: true });

export default mongoose.model('DailyQuest', dailyQuestSchema);