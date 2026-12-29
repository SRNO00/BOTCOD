import {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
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
    // ตั้งค่าให้เห็นผลลัพธ์และข้อความแจ้งเตือนเฉพาะคนที่กดใช้คำสั่งเท่านั้น
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    if (!interaction.guild || !interaction.channel) {
      return interaction.editReply({
        content: '⚠️ คำสั่งนี้ใช้ได้เฉพาะในเซิร์ฟเวอร์เท่านั้น',
      });
    }

    const guildId = interaction.guild.id;
    const currentChannel = interaction.channel;
    const isThread = Boolean(currentChannel.isThread?.());
    // ถ้ากดใช้ในเธรดหรือโพสต์ฟอรัม ให้ใช้ ID ของห้องหลักแทน
    const channelId = isThread && currentChannel.parentId
      ? currentChannel.parentId
      : currentChannel.id;
    const userId = interaction.user.id;

    // 1. ตรวจสอบว่าช่องนี้ (หรือห้องหลักของเธรด) ตั้งค่าระบบหาของไว้ไหม
    const zone = await ForageZone.findOne({ guildId, channelId });
    if (!zone || !zone.enabled) {
      return interaction.editReply({
        content: isThread && channelId !== currentChannel.id
          ? `⚠️ ห้องนี้ยังไม่เปิดให้หาของ *(เช็กจากห้องหลัก <#${channelId}>)*`
          : '⚠️ ห้องนี้ยังไม่เปิดให้หาของ',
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

    // 3. เช็กคูลดาวน์ (นับรวมระหว่างห้องหลักกับทุกเธรดในห้องนั้น)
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

    if (!rollsLog.length) {
      return interaction.editReply({
        content: '⚠️ ไม่สามารถสุ่มไอเทมได้ กรุณาให้สตาฟตรวจสอบค่าเรทไอเทมในห้องนี้',
      });
    }

    // 5. บันทึกคูลดาวน์รอบถัดไป
    const nextTime = new Date(now.getTime() + zone.cooldownMinutes * 60 * 1000);
    await ForageCooldown.findOneAndUpdate(
      { guildId, channelId, userId },
      { nextAvailableAt: nextTime },
      { upsert: true, returnDocument: 'after' }
    );

    const summary = Array.from(results.values())
      .map((item) => `• ${item.emoji} **${item.name}** × **${item.qty}**`)
      .join('\n');

    const nextTs = Math.floor(nextTime.getTime() / 1000);
    const locationText = isThread && channelId !== currentChannel.id
      ? `<#${currentChannel.id}> *(เชื่อมกับห้องหลัก <#${channelId}>)*`
      : `<#${channelId}>`;

    const embed = new EmbedBuilder()
      .setTitle(`🎲 ผลการหาของ — ${activeChar.name}`)
      .setColor(0xf59e0b)
      .setDescription(
        `📍 ช่อง: ${locationText} (สุ่มได้ **${zone.itemsPerRound}** ชิ้น/รอบ)\n\n` +
          `**ลำดับที่ออก:**\n${rollsLog.map((r, idx) => `\`#${idx + 1}\` ${r}`).join('\n')}\n\n` +
          `**สรุปของที่ได้รับ:**\n${summary}\n\n` +
          `⏰ รอบถัดไป: <t:${nextTs}:R>`
      )
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};

export default forageCommand;
