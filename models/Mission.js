import mongoose from 'mongoose';

const missionSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    description: { type: String, default: 'ไม่มีรายละเอียดเพิ่มเติม' },
    requiredItemName: { type: String, required: true },
    requiredQty: { type: Number, required: true, min: 1, default: 1 },
    rewardMoney: { type: Number, required: true, min: 0, default: 0 },
    // จำกัดยศที่สามารถรับ/ทำภารกิจนี้ได้ (ว่าง = ทุกคนทำได้)
    allowedRoleId: { type: String, default: null },
    // สตาฟ/ผู้รับของภารกิจแบบระบุตัวบุคคล (เมื่อผู้เล่นส่งของ ไอเท็มจะเข้ากระเป๋าคนนี้)
    receiverUserId: { type: String, default: null },
    // ยศผู้รับของภารกิจ (เมื่อผู้เล่นส่งของ ไอเท็มจะเข้ากระเป๋าผู้ถือยศนี้)
    receiverRoleId: { type: String, default: null },
    // ยศรางวัลที่จะมอบให้ผู้เล่นเมื่อส่งสำเร็จ (ว่าง = ไม่แจก)
    rewardRoleId: { type: String, default: null },
    // โควต้าคงเหลือทั้งเซิร์ฟเวอร์ (-1 = ไม่จำกัด, 0 = หมดแล้ว)
    stock: { type: Number, default: -1 },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const missionProgressSchema = new mongoose.Schema(
  {
    guildId: { type: String, required: true, index: true },
    characterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Character', required: true },
    userId: { type: String, required: true },
    missionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Mission', required: true },
    status: { type: String, enum: ['accepted', 'completed'], default: 'accepted' },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

missionProgressSchema.index({ characterId: 1, missionId: 1 }, { unique: true });

export const Mission = mongoose.models.Mission || mongoose.model('Mission', missionSchema);
export const MissionProgress =
  mongoose.models.MissionProgress || mongoose.model('MissionProgress', missionProgressSchema);
