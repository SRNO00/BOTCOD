import mongoose from 'mongoose';

const characterPetSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true, unique: true },
  userId: { type: String, required: true },
  speciesKey: { type: String, required: true },
  petName: { type: String, required: true },
  lastPetDateKey: { type: String, default: '' },
  lastInteractionLog: { type: String, default: '' },
});

export default mongoose.models.CharacterPet || mongoose.model('CharacterPet', characterPetSchema);