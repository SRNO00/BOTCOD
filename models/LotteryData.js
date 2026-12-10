import mongoose from 'mongoose';

// เก็บข้อมูลแต่ละงวด (ออกทุกวันที่ 1 และ 16 ของเดือน)
const lotteryDrawSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  drawKey: { type: String, required: true }, // เช่น "2026-12-16"
  drawLabel: { type: String, required: true }, // เช่น "งวดวันที่ 16/12/2026"
  boardNumbers: { type: [String], default: [] }, // เลขแผงลอตเตอรี่ประจำงวด 10 เลข
  winningNumber: { type: String, default: null }, // เลขที่ออก (null = ยังไม่ออก)
  drawnAt: { type: Date, default: null },
});
lotteryDrawSchema.index({ guildId: 1, drawKey: 1 }, { unique: true });

// เก็บใบลอตเตอรี่และเลขใบ้จากสัตว์เลี้ยงของแต่ละตัวละครในแต่ละงวด
const lotteryTicketSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
  userId: { type: String, required: true },
  drawKey: { type: String, required: true },
  purchasedNumbers: { type: [String], default: [] }, // เลขที่ซื้อแล้วในใบหวย
  petHintNumbers: { type: [String], default: [] }, // เลขที่สัตว์เลี้ยงใบ้ให้ (จะขึ้นโชว์ในใบหวยเสมอ)
  claimed: { type: Boolean, default: false },
});
lotteryTicketSchema.index({ guildId: 1, characterId: 1, drawKey: 1 }, { unique: true });

export const LotteryDraw =
  mongoose.models.LotteryDraw || mongoose.model('LotteryDraw', lotteryDrawSchema);
export const LotteryTicket =
  mongoose.models.LotteryTicket || mongoose.model('LotteryTicket', lotteryTicketSchema);