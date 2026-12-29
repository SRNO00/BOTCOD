import {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { ForageZone, ForageCooldown } from '../models/ForageZone.js';
import { getActiveCharacter } from './char.js';

// ฟังก์ชันสุ่มไอเทมตามน้ำหนัก % (รองรับทั้งผลรวม = 100% และไม่เท่ากับ 100%)
function rollItem(items) {
  const totalWeight = items.reduce((sum, item) => sum + item.chance, 0);
  if (totalWeight <= 0) return null;

  let rand = Math.random() * totalWeight;
  for (const item of items) {
    rand -= item.chance;
    if (rand <= 0) return item;
  }
  return items[items.length - 1];
}

function randomInt(min, max) {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

export const forageCommand = {
  data: new SlashCommandBuilder()
    .setName('หาของ')
    .setDescription('สุ่มค้นหาของในห้องนี้ตามอัตราการออกที่สตาฟกำหนด'),

  async execute(interaction) {
    await interaction.deferReply();

    const guildId = interaction.guild.id;
    const channelId = interaction.channel.id;
    const userId = interaction.user.id;

    // 1. ตรวจสอบว่าช่องนี้ตั้งค่าระบบหาของไว้ไหม
    const zone = await ForageZone.findOne({ guildId, channelId });
    if (!zone || !zone.enabled) {
      return interaction.editReply({
        content: '⚠️ ห้องนี้ยังไม่เปิดให้หาของ',
      });
    }

    if (!zone.items.length) {
      return interaction.editReply({
        content: '⚠️ ห้องนี้ยังไม่มีรายการไอเทมให้สุ่ม กรุณาแจ้งสตาฟ',
      });
    }

    // 2. เช็กตัวละครที่ใช้งานอยู่
    const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
    if (!activeChar) {
      return interaction.editReply({
        content: '❌ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อนหาของ',
      });
    }

    // 3. เช็กคูลดาวน์
    const now = new Date();
    const cooldown = await ForageCooldown.findOne({ guildId, channelId, userId });
    if (cooldown && cooldown.nextAvailableAt > now) {
      const ts = Math.floor(cooldown.nextAvailableAt.getTime() / 1000);
      return interaction.editReply({
        content: `⏳ **${activeChar.name}** เพิ่งหาของในห้องนี้ไป สามารถหาได้อีกครั้ง <t:${ts}:R> (<t:${ts}:T>)`,
      });
    }

    // 4. สุ่มของตามจำนวนชิ้นต่อรอบ
    const results = new Map();
    const rollsLog = [];

    for (let i = 0; i < zone.itemsPerRound; i++) {
      const picked = rollItem(zone.items);
      if (!picked) continue;

      const qty = randomInt(picked.minQty, picked.maxQty);
      rollsLog.push(`${picked.emoji} **${picked.name}** x${qty}`);

      const prev = results.get(picked.name);
      if (prev) {
        prev.qty += qty;
      } else {
        results.set(picked.name, { name: picked.name, emoji: picked.emoji, qty });
      }
    }

    // 5. บันทึกคูลดาวน์รอบถัดไป
    const nextTime = new Date(now.getTime() + zone.cooldownMinutes * 60 * 1000);
    await ForageCooldown.findOneAndUpdate(
      { guildId, channelId, userId },
      { nextAvailableAt: nextTime },
      { upsert: true, returnDocument: 'after' }
    );

    // 6. TODO: นำ results ไปบันทึกเข้ากระเป๋า (bag.js) ของตัวละครได้เลย
    // ตัวอย่าง:
    // for (const item of results.values()) {
    //   await addItemToCharacterBag(activeChar._id, guildId, item.name, item.qty);
    // }

    const summary = Array.from(results.values())
      .map((item) => `• ${item.emoji} **${item.name}** × **${item.qty}**`)
      .join('\n');

    const nextTs = Math.floor(nextTime.getTime() / 1000);

    const embed = new EmbedBuilder()
      .setTitle(`🎲 ผลการหาของ — ${activeChar.name}`)
      .setColor(0xf59e0b)
      .setDescription(
        `📍 ช่อง: <#${channelId}> (สุ่มได้ **${zone.itemsPerRound}** ชิ้น/รอบ)\n\n` +
          `**ลำดับที่ออก:**\n${rollsLog.map((r, idx) => `\`#${idx + 1}\` ${r}`).join('\n')}\n\n` +
          `**สรุปของที่ได้รับ:**\n${summary}\n\n` +
          `⏰ รอบถัดไป: <t:${nextTs}:R>`
      )
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};

export const forageAdminCommand = {
  data: new SlashCommandBuilder()
    .setName('คุมหาของ')
    .setDescription('จัดการระบบหาของในแต่ละช่อง (สำหรับสตาฟ)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('ตั้งค่าช่อง')
        .setDescription('กำหนดจำนวนชิ้นต่อรอบ คูลดาวน์ และการเปิด/ปิดของช่อง')
        .addChannelOption((opt) =>
          opt.setName('ช่อง').setDescription('เลือกช่อง (ไม่เลือก = ช่องปัจจุบัน)').setRequired(false)
        )
        .addIntegerOption((opt) =>
          opt.setName('จำนวนชิ้น').setDescription('จำนวนชิ้นที่หาได้ต่อรอบ (ค่าเริ่มต้น 5)').setMinValue(1).setRequired(false)
        )
        .addIntegerOption((opt) =>
          opt.setName('คูลดาวน์_นาที').setDescription('คูลดาวน์เป็นนาที (60 = 1 ชม.)').setMinValue(0).setRequired(false)
        )
        .addBooleanOption((opt) =>
          opt.setName('เปิดใช้งาน').setDescription('เปิดหรือปิดการหาของในช่องนี้').setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('เพิ่มของ')
        .setDescription('เพิ่มหรือแก้ไขไอเทมและ % การออกในช่อง')
        .addStringOption((opt) => opt.setName('ชื่อของ').setDescription('ชื่อไอเทม (ถ้ามีอยู่แล้วจะอัปเดตค่า)').setRequired(true))
        .addNumberOption((opt) =>
          opt.setName('เปอร์เซ็นต์').setDescription('อัตราการออก เช่น 10 หรือ 0.5').setMinValue(0.01).setRequired(true)
        )
        .addChannelOption((opt) =>
          opt.setName('ช่อง').setDescription('เลือกช่อง (ไม่เลือก = ช่องปัจจุบัน)').setRequired(false)
        )
        .addStringOption((opt) => opt.setName('อิโมจิ').setDescription('อิโมจิหน้าชื่อของ').setRequired(false))
        .addIntegerOption((opt) => opt.setName('ต่ำสุด').setDescription('จำนวนต่ำสุดต่อครั้ง').setMinValue(1).setRequired(false))
        .addIntegerOption((opt) => opt.setName('สูงสุด').setDescription('จำนวนสูงสุดต่อครั้ง').setMinValue(1).setRequired(false))
    )
    .addSubcommand((sub) =>
      sub
        .setName('ลบของ')
        .setDescription('ลบไอเทมออกจากช่อง')
        .addStringOption((opt) => opt.setName('ชื่อของ').setDescription('ชื่อไอเทมที่ต้องการลบ').setRequired(true))
        .addChannelOption((opt) =>
          opt.setName('ช่อง').setDescription('เลือกช่อง (ไม่เลือก = ช่องปัจจุบัน)').setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('ดูรายการ')
        .setDescription('ดูการตั้งค่าและ % ของทั้งหมดในช่อง')
        .addChannelOption((opt) =>
          opt.setName('ช่อง').setDescription('เลือกช่อง (ไม่เลือก = ช่องปัจจุบัน)').setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('ล้างคูลดาวน์')
        .setDescription('รีเซ็ตคูลดาวน์หาของให้ผู้เล่น')
        .addUserOption((opt) => opt.setName('ผู้เล่น').setDescription('ผู้เล่นที่ต้องการล้างคูลดาวน์').setRequired(true))
        .addChannelOption((opt) =>
          opt.setName('ช่อง').setDescription('เลือกช่อง (ไม่เลือก = ช่องปัจจุบัน)').setRequired(false)
        )
    ),

  async execute(interaction) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;
    const targetChannel = interaction.options.getChannel('ช่อง') || interaction.channel;
    const channelId = targetChannel.id;

    if (sub === 'ตั้งค่าช่อง') {
      const itemsPerRound = interaction.options.getInteger('จำนวนชิ้น');
      const cooldownMinutes = interaction.options.getInteger('คูลดาวน์_นาที');
      const enabled = interaction.options.getBoolean('เปิดใช้งาน');

      const update = {};
      if (itemsPerRound !== null) update.itemsPerRound = itemsPerRound;
      if (cooldownMinutes !== null) update.cooldownMinutes = cooldownMinutes;
      if (enabled !== null) update.enabled = enabled;

      const zone = await ForageZone.findOneAndUpdate(
        { guildId, channelId },
        { $set: update, $setOnInsert: { guildId, channelId } },
        { upsert: true, returnDocument: 'after' }
      );

      return interaction.editReply({
        content:
          `✅ อัปเดตการตั้งค่าห้อง <#${channelId}> แล้ว\n` +
          `• สถานะ: **${zone.enabled ? 'เปิดใช้งาน' : 'ปิด'}**\n` +
          `• จำนวนต่อรอบ: **${zone.itemsPerRound} ชิ้น**\n` +
          `• คูลดาวน์: **${zone.cooldownMinutes} นาที**`,
      });
    }

    if (sub === 'เพิ่มของ') {
      const name = interaction.options.getString('ชื่อของ', true).trim();
      const chance = interaction.options.getNumber('เปอร์เซ็นต์', true);
      const emoji = interaction.options.getString('อิโมจิ') || '🎁';
      const minQty = interaction.options.getInteger('ต่ำสุด') || 1;
      const maxQty = interaction.options.getInteger('สูงสุด') || minQty;

      let zone = await ForageZone.findOne({ guildId, channelId });
      if (!zone) {
        zone = new ForageZone({ guildId, channelId, items: [] });
      }

      const existing = zone.items.find((i) => i.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        existing.name = name;
        existing.chance = chance;
        existing.emoji = emoji;
        existing.minQty = minQty;
        existing.maxQty = Math.max(minQty, maxQty);
      } else {
        zone.items.push({ name, chance, emoji, minQty, maxQty: Math.max(minQty, maxQty) });
      }

      await zone.save();
      const total = zone.items.reduce((s, i) => s + i.chance, 0);

      return interaction.editReply({
        content:
          `✅ ${existing ? 'อัปเดต' : 'เพิ่ม'}ไอเทม ${emoji} **${name}** (${chance}%) ในห้อง <#${channelId}> เรียบร้อย\n` +
          `📊 ผลรวม % ปัจจุบัน: **${total.toFixed(2)}%**`,
      });
    }

    if (sub === 'ลบของ') {
      const name = interaction.options.getString('ชื่อของ', true).trim();
      const zone = await ForageZone.findOne({ guildId, channelId });
      if (!zone) {
        return interaction.editReply({ content: '⚠️ ยังไม่มีการตั้งค่าในห้องนี้' });
      }

      const before = zone.items.length;
      zone.items = zone.items.filter((i) => i.name.toLowerCase() !== name.toLowerCase());
      if (zone.items.length === before) {
        return interaction.editReply({ content: `❌ ไม่พบไอเทม **${name}** ในห้อง <#${channelId}>` });
      }

      await zone.save();
      return interaction.editReply({ content: `🗑️ ลบไอเทม **${name}** ออกจากห้อง <#${channelId}> แล้ว` });
    }

    if (sub === 'ดูรายการ') {
      const zone = await ForageZone.findOne({ guildId, channelId });
      if (!zone) {
        return interaction.editReply({ content: `ℹ️ ห้อง <#${channelId}> ยังไม่ได้ตั้งค่าระบบหาของครับ` });
      }

      const totalWeight = zone.items.reduce((s, i) => s + i.chance, 0);
      const list = zone.items.length
        ? zone.items
            .sort((a, b) => b.chance - a.chance)
            .map((i) => {
              const actual = totalWeight > 0 ? ((i.chance / totalWeight) * 100).toFixed(2) : '0.00';
              const qtyText = i.minQty === i.maxQty ? `×${i.minQty}` : `×${i.minQty}-${i.maxQty}`;
              return `• ${i.emoji} **${i.name}** (${qtyText}) — ค่า: \`${i.chance}\` *(โอกาสจริง ${actual}%)*`;
            })
            .join('\n')
        : '*ยังไม่มีไอเทม*';

      const embed = new EmbedBuilder()
        .setTitle(`⚙️ ตั้งค่าระบบหาของ — #${targetChannel.name}`)
        .setColor(0x3b82f6)
        .setDescription(
          `• สถานะ: **${zone.enabled ? 'เปิด' : 'ปิด'}**\n` +
            `• จำนวนต่อรอบ: **${zone.itemsPerRound} ชิ้น**\n` +
            `• คูลดาวน์: **${zone.cooldownMinutes} นาที**\n` +
            `• ผลรวมค่าเรททั้งหมด: **${totalWeight.toFixed(2)}**\n\n` +
            `**รายการของ:**\n${list}`
        );

      return interaction.editReply({ embeds: [embed] });
    }

    if (sub === 'ล้างคูลดาวน์') {
      const user = interaction.options.getUser('ผู้เล่น', true);
      await ForageCooldown.deleteOne({ guildId, channelId, userId: user.id });
      return interaction.editReply({
        content: `✅ ล้างคูลดาวน์หาของของ <@${user.id}> ในห้อง <#${channelId}> เรียบร้อยแล้ว`,
      });
    }
  },
};