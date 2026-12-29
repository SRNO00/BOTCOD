import {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
} from 'discord.js';
import { ForageZone, ForageCooldown } from '../models/ForageZone.js';
import ShopItem from '../models/ShopItem.js';
import PlayerInventory from '../models/PlayerInventory.js';
import { getActiveCharacter } from './char.js';

const LEADING_EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\uFE0F|\u200D(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}))*/u;

function formatForageItem(emoji, name) {
  const cleanName = (name || '').trim();
  const cleanEmoji = (emoji || '').trim();
  if (!cleanEmoji || cleanName.startsWith(cleanEmoji)) return cleanName;
  if (LEADING_EMOJI_RE.test(cleanName) && (cleanEmoji === '📦' || cleanEmoji === '🎁')) {
    return cleanName;
  }
  return `${cleanEmoji} ${cleanName}`;
}

function buildShopItemMaps(shopItems) {
  const byId = new Map();
  const byName = new Map();
  for (const s of shopItems) {
    byId.set(s._id.toString(), s);
    byName.set((s.name || '').trim().toLowerCase(), s);
  }
  return { byId, byName };
}

function findLinkedShopItem(entry, shopById, shopByName) {
  if (entry?.itemId) {
    const byId = shopById.get(entry.itemId.toString());
    if (byId) return byId;
  }
  const nameKey = (entry?.name || '').trim().toLowerCase();
  return nameKey ? shopByName.get(nameKey) || null : null;
}

// ฟังก์ชันสุ่มไอเทมตามน้ำหนัก % (รองรับทั้งผลรวม = 100% และไม่เท่ากับ 100%)
function rollItem(items) {
  const totalWeight = items.reduce((sum, item) => sum + Math.max(0, Number(item.chance) || 0), 0);
  if (totalWeight <= 0) return null;

  let rand = Math.random() * totalWeight;
  for (const item of items) {
    const weight = Math.max(0, Number(item.chance) || 0);
    if (weight <= 0) continue;
    rand -= weight;
    if (rand <= 0) return item;
  }
  return [...items].reverse().find((item) => (Number(item.chance) || 0) > 0) || null;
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

    // 4. โหลดคลังไอเทมของสตาฟเพื่อจับคู่และเพิ่มเข้ากระเป๋าผู้เล่นอัตโนมัติ
    const shopItems = await ShopItem.find({ guildId });
    const { byId: shopById, byName: shopByName } = buildShopItemMaps(shopItems);

    // 5. สุ่มของตามจำนวนชิ้นต่อรอบ
    const results = new Map();
    const rollsLog = [];
    let unlinkedRolledCount = 0;

    for (let i = 0; i < zone.itemsPerRound; i++) {
      const picked = rollItem(zone.items);
      if (!picked) continue;

      const qty = randomInt(picked.minQty, picked.maxQty);
      const linked = findLinkedShopItem(picked, shopById, shopByName);
      const displayName = linked ? linked.name : picked.name;
      const displayEmoji =
        picked.emoji && picked.emoji !== '🎁' && picked.emoji !== '📦'
          ? picked.emoji
          : linked?.icon || picked.emoji || '🎁';
      const label = formatForageItem(displayEmoji, displayName);

      if (!linked) unlinkedRolledCount++;
      rollsLog.push(`**${label}** x${qty}${linked ? '' : ' ⚠️'}`);

      const key = linked ? `id:${linked._id.toString()}` : `name:${(displayName || '').trim().toLowerCase()}`;
      const prev = results.get(key);
      if (prev) {
        prev.qty += qty;
      } else {
        results.set(key, { label, qty, shopItem: linked });
      }
    }

    if (!rollsLog.length) {
      return interaction.editReply({
        content: '⚠️ ไม่สามารถสุ่มไอเทมได้ กรุณาให้สตาฟตรวจสอบค่าเรทไอเทมในห้องนี้',
      });
    }

    // 6. เพิ่มไอเทมที่เชื่อมกับคลังสตาฟเข้ากระเป๋าของตัวละครหลัก
    const linkedEntries = Array.from(results.values()).filter((r) => r.shopItem);
    let totalAddedToBag = 0;

    if (linkedEntries.length > 0) {
      let targetInv = await PlayerInventory.findOne({ characterId: activeChar._id, guildId });
      if (!targetInv) {
        targetInv = await PlayerInventory.create({
          characterId: activeChar._id,
          userId,
          guildId,
          items: [],
        });
      }

      for (const entry of linkedEntries) {
        const shopIdStr = entry.shopItem._id.toString();
        const existingIdx = targetInv.items.findIndex(
          (e) => e.itemId && e.itemId.toString() === shopIdStr
        );
        if (existingIdx >= 0) {
          targetInv.items[existingIdx].quantity += entry.qty;
        } else {
          targetInv.items.push({ itemId: entry.shopItem._id, quantity: entry.qty });
        }
        totalAddedToBag += entry.qty;
      }
      await targetInv.save();
    }

    // 7. บันทึกคูลดาวน์รอบถัดไป
    const nextTime = new Date(now.getTime() + zone.cooldownMinutes * 60 * 1000);
    await ForageCooldown.findOneAndUpdate(
      { guildId, channelId, userId },
      { nextAvailableAt: nextTime },
      { upsert: true, returnDocument: 'after' }
    );

    const summary = Array.from(results.values())
      .map((item) => {
        const bagNote = item.shopItem ? ' *(เข้ากระเป๋าแล้ว)*' : ' *(ไม่พบในคลังสตาฟ — ยังไม่เข้ากระเป๋า)*';
        return `• **${item.label}** × **${item.qty}**${bagNote}`;
      })
      .join('\n');

    const nextTs = Math.floor(nextTime.getTime() / 1000);
    const locationText = isThread && channelId !== currentChannel.id
      ? `<#${currentChannel.id}> *(เชื่อมกับห้องหลัก <#${channelId}>)*`
      : `<#${channelId}>`;

    const bagFooter = totalAddedToBag > 0
      ? `\n🎒 เพิ่มเข้ากระเป๋าของ **${activeChar.name}** แล้วทั้งหมด **${totalAddedToBag}** ชิ้น`
      : '';
    const warnFooter = unlinkedRolledCount > 0
      ? `\n⚠️ มีของบางชิ้นยังไม่เชื่อมกับคลังสตาฟ กรุณาแจ้งสตาฟเลือกจากคลังใหม่`
      : '';

    let rollLinesText = rollsLog.map((r, idx) => `\`#${idx + 1}\` ${r}`).join('\n');
    if (rollLinesText.length > 1800) {
      rollLinesText = rollsLog.slice(0, 20).map((r, idx) => `\`#${idx + 1}\` ${r}`).join('\n') + `\n*... และอีก ${rollsLog.length - 20} ครั้ง*`;
    }

    const description = (
      `📍 ช่อง: ${locationText} (สุ่มได้ **${zone.itemsPerRound}** ชิ้น/รอบ)\n\n` +
      `**ลำดับที่ออก:**\n${rollLinesText}\n\n` +
      `**สรุปของที่ได้รับ:**\n${summary}` +
      `${bagFooter}${warnFooter}\n\n` +
      `⏰ รอบถัดไป: <t:${nextTs}:R>`
    ).slice(0, 4090);

    const embed = new EmbedBuilder()
      .setTitle(`🎲 ผลการหาของ — ${activeChar.name}`)
      .setColor(0xf59e0b)
      .setDescription(description)
      .setTimestamp();

    return interaction.editReply({ embeds: [embed] });
  },
};

export default forageCommand;
