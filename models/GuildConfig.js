import mongoose from 'mongoose';

const guildConfigSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, unique: true, index: true },
    staffRoleId: { type: String, required: true },
    playerRoleId: { type: String, required: true },
    approvalChannelId: { type: String, required: true },
    currencyName: { type: String, default: 'เหรียญทอง' },
    currencyIcon: { type: String, default: '🪙' },
    rpEraLabel: { type: String, default: 'วันที่ 1 เดือน 1 ปีที่ 1' },
    rpBaseTimestamp: { type: Number, default: () => Date.UTC(2026, 0, 1, 8, 0, 0) },
    rpRealUpdatedAt: { type: Number, default: () => Date.now() },
    rpTimeSpeed: { type: Number, default: 1 },
    gambleSettings: {
      dice: {
        minBet: { type: Number, default: 10 },
        winRate: { type: Number, default: 48 },
        payoutMultiplier: { type: Number, default: 2 },
      },
      coin: {
        minBet: { type: Number, default: 10 },
        winRate: { type: Number, default: 50 },
        payoutMultiplier: { type: Number, default: 2 },
      },
      slots: {
        minBet: { type: Number, default: 20 },
        winRate: { type: Number, default: 35 },
        payoutMultiplier: { type: Number, default: 3 },
      },
      roulette: {
        minBet: { type: Number, default: 50 },
        winRate: { type: Number, default: 25 },
        payoutMultiplier: { type: Number, default: 4 },
      },
    },
    lotterySettings: {
      ticketPrice: { type: Number, default: 50 },
      prizeAmount: { type: Number, default: 2000 },
      announceChannelId: { type: String, default: null },
    },
    petSettings: {
      defaultPrice: { type: Number, default: 500 },
      happyChance: { type: Number, default: 40 },
      customPrices: { type: Map, of: Number, default: {} },
      disabledSpecies: { type: [String], default: [] },
      dialoguePool: {
        type: [String],
        default: [
          'หันมามองตาแป๋วแล้วเดินไปนอนขดตัวเงียบๆ...',
          'กระดิกหางดุ๊กดิ๊ก แต่ดูเหมือนวันนี้จะยังง่วงอยู่',
          'เอาหัวมาถูมือเบาๆ ก่อนจะหาวหวอดใหญ่',
          'ทำหูตั้งเหมือนได้ยินอะไรบางอย่าง แต่ก็เดินหนีไป',
          'ส่งเสียงร้องเบาๆ อย่างอารมณ์ดี',
        ],
      },
    },
    taxAndPayrollSettings: {
      taxEnabled: { type: Boolean, default: true },
      payrollDay: { type: Number, default: 25 },
      luxuryTaxRate: { type: Number, default: 10 },
      businessTaxRates: {
        small: { type: Number, default: 3 },
        medium: { type: Number, default: 5 },
        large: { type: Number, default: 8 },
      },
      personalTaxBrackets: {
        type: [
          {
            min: Number,
            max: Number,
            rate: Number,
          },
        ],
        default: [
          { min: 0, max: 1000, rate: 0 },
          { min: 1001, max: 5000, rate: 5 },
          { min: 5001, max: 15000, rate: 10 },
          { min: 15001, max: null, rate: 15 },
        ],
      },
      taxLogChannelId: { type: String, default: null },
      taxCollectorRoleId: { type: String, default: null },
      treasuryBalance: { type: Number, default: 0 },
      lastProcessedPayrollKey: { type: String, default: '' },
      lastProcessedBizTaxKey: { type: String, default: '' },
    },
    dailyQuestSettings: {
      minigameReward: { type: Number, default: 150 },
      quizPointsReward: { type: Number, default: 1 },
      questions: {
        type: [
          {
            question: { type: String, required: true },
            choices: { type: [String], required: true }, // 4 ตัวเลือก
            answerIndex: { type: Number, required: true }, // 0 - 3
          },
        ],
        default: [
          {
            question: 'เมื่อพบเห็นผู้เล่นใหม่ในเซิร์ฟเวอร์ สิ่งใดควรทำมากที่สุด?',
            choices: ['ต้อนรับและแนะนำกติกาอย่างสุภาพ', 'แกล้งหลอกเอาเงิน', 'เมินเฉยและไล่ออกนอกเมือง', 'ท้าดวลทันที'],
            answerIndex: 0,
          },
          {
            question: 'การโรลเพลย์ที่ดีควรคำนึงถึงสิ่งใดเป็นอันดับแรก?',
            choices: ['เอาชนะทุกสถานการณ์', 'ความสมเหตุสมผลและมารยาทต่อผู้อื่น', 'ฟาร์มเงินให้รวยที่สุด', 'ทำผิดกฎแบบแอบๆ'],
            answerIndex: 1,
          },
        ],
      },
    },
  },
  { timestamps: true }
);

export default mongoose.model('GuildConfig', guildConfigSchema);