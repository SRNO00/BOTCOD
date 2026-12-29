import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import { Mission, MissionProgress } from '../models/Mission.js';
import GuildConfig from '../models/GuildConfig.js';
import ShopItem from '../models/ShopItem.js';
import PlayerInventory from '../models/PlayerInventory.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { getActiveCharacter } from './char.js';

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const MEMBER_FETCH_COOLDOWN_MS = 5 * 60 * 1000;
const MEMBER_FETCH_ERROR_BACKOFF_MS = 15 * 1000;
const lastGuildFetchAt = new Map();
const inflightGuildFetch = new Map();

async function ensureGuildMembersCached(guild) {
  const lastAt = lastGuildFetchAt.get(guild.id) || 0;
  if (Date.now() - lastAt < MEMBER_FETCH_COOLDOWN_MS && guild.members.cache.size > 0) {
    return guild.members.cache;
  }

  let pending = inflightGuildFetch.get(guild.id);
  if (!pending) {
    pending = guild.members
      .fetch()
      .then(() => {
        lastGuildFetchAt.set(guild.id, Date.now());
      })
      .catch((err) => {
        console.warn(
          `[mission] guild.members.fetch() ข้ามชั่วคราว ใช้ cache แทน (${guild.id}):`,
          err?.message || err
        );
        lastGuildFetchAt.set(
          guild.id,
          Date.now() - MEMBER_FETCH_COOLDOWN_MS + MEMBER_FETCH_ERROR_BACKOFF_MS
        );
      })
      .finally(() => {
        inflightGuildFetch.delete(guild.id);
      });
    inflightGuildFetch.set(guild.id, pending);
  }

  await pending;
  return guild.members.cache;
}

function getCompletedCount(prog) {
  if (!prog) return 0;
  const count = Number(prog.completedCount);
  if (Number.isFinite(count) && count > 0) {
    return Math.floor(count);
  }
  // รองรับข้อมูลเก่าที่เคยส่งมอบสำเร็จก่อนเพิ่มฟิลด์ completedCount
  return prog.status === 'completed' ? 1 : 0;
}

async function addItemToInventory(guildId, characterId, userId, itemId, qty) {
  let inv = await PlayerInventory.findOne({ characterId, guildId });
  if (!inv) {
    inv = await PlayerInventory.create({
      characterId,
      userId,
      guildId,
      items: [],
    });
  }

  const idx = inv.items.findIndex((e) => e.itemId.toString() === itemId.toString());
  if (idx >= 0) {
    inv.items[idx].quantity += qty;
  } else {
    inv.items.push({ itemId, quantity: qty });
  }
  await inv.save();
}

async function buildPlayerMissionPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) return null;

  const allMissions = await Mission.find({ guildId, enabled: true }).sort({ createdAt: 1 });
  const myProgress = await MissionProgress.find({ guildId, characterId: activeChar._id }).lean();
  const progressMap = new Map(myProgress.map((p) => [p.missionId.toString(), p]));

  const visibleMissions = allMissions.filter((m) => {
    if (m.allowedRoleId && !interaction.member.roles.cache.has(m.allowedRoleId)) {
      return false;
    }
    const prog = progressMap.get(m._id.toString());
    const isAccepted = prog?.status === 'accepted';
    const doneCount = getCompletedCount(prog);

    if (m.stock === 0 && !isAccepted) return false;
    if (m.stock > 0 && doneCount >= m.stock && !isAccepted) return false;
    return true;
  });

  const acceptedList = [];
  const availableList = [];

  for (const m of visibleMissions) {
    const prog = progressMap.get(m._id.toString());
    const doneCount = getCompletedCount(prog);
    const remaining = m.stock === -1 ? -1 : Math.max(0, m.stock - doneCount);
    const stockText =
      m.stock === -1
        ? doneCount > 0
          ? `ไม่จำกัด (ทำแล้ว ${doneCount} รอบ)`
          : 'ไม่จำกัด'
        : `เหลือ ${remaining}/${m.stock} รอบ`;
    const receiverTag = m.receiverUserId
      ? ` | 📨 ส่งมอบให้: <@${m.receiverUserId}>`
      : m.receiverRoleId
        ? ` | 📨 ส่งมอบให้ยศ: <@&${m.receiverRoleId}>`
        : '';
    const line =
      `**${m.title}** (${stockText})\n` +
      `> ต้องใช้: **${m.requiredItemName}** × \`${m.requiredQty}\` | รางวัล: ${currencyIcon} \`${m.rewardMoney.toLocaleString()}\` ${currencyName}${receiverTag}`;

    if (prog?.status === 'accepted') {
      acceptedList.push({ m, line, doneCount, remaining });
    } else {
      availableList.push({ m, line, doneCount, remaining });
    }
  }

  let body = `### 📜 กระดานภารกิจ — ${activeChar.name}\n*(แสดงเฉพาะภารกิจและโควต้าของตัวละครนี้)*\n\n`;

  if (acceptedList.length) {
    body += `🟡 **ภารกิจที่กำลังดำเนินการ (${acceptedList.length})**\n${acceptedList.map((x) => x.line).join('\n')}\n\n`;
  }

  if (availableList.length) {
    body += `🟢 **ภารกิจที่เปิดให้รับ (${availableList.length})**\n${availableList.map((x) => x.line).join('\n')}`;
  } else if (!acceptedList.length) {
    body += `📭 *ตอนนี้ไม่มีภารกิจให้รับแล้ว กรุณารอสตาฟเพิ่มภารกิจใหม่ครับ*`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0x8b5cf6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  if (availableList.length > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('mission_accept')
          .setPlaceholder('📥 เลือกภารกิจที่ต้องการรับ...')
          .addOptions(
            availableList.slice(0, 25).map(({ m, remaining }) => ({
              label: m.title.slice(0, 100),
              description: (
                m.stock === -1
                  ? `หา ${m.requiredItemName} x${m.requiredQty} -> ${m.rewardMoney} ${currencyName}`
                  : `เหลือ ${remaining}/${m.stock} รอบ | หา ${m.requiredItemName} x${m.requiredQty} -> ${m.rewardMoney}`
              ).slice(0, 100),
              value: m._id.toString(),
            }))
          )
      )
    );
  }

  if (acceptedList.length > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('mission_turnin')
          .setPlaceholder('📤 เลือกภารกิจที่ต้องการส่งมอบของ...')
          .addOptions(
            acceptedList.slice(0, 25).map(({ m }) => ({
              label: `ส่ง: ${m.title}`.slice(0, 100),
              description: `หัก ${m.requiredItemName} x${m.requiredQty} เพื่อรับรางวัล`.slice(0, 100),
              value: m._id.toString(),
            }))
          )
      )
    );
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('mission_refresh')
        .setLabel('🔄 รีเฟรชกระดานภารกิจ')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return container;
}

export const missionCommand = {
  data: new SlashCommandBuilder()
    .setName('ภารกิจ')
    .setDescription('เปิดกระดานภารกิจส่วนตัวเพื่อรับและส่งมอบของรับรางวัล'),

  async execute(interaction) {
    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id, interaction.member);
    if (!activeChar) {
      return interaction.reply({
        content: '❌ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อนเปิดกระดานภารกิจ',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildPlayerMissionPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};

export async function handleMissionInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  if (interaction.isButton() && interaction.customId === 'mission_refresh') {
    const container = await buildPlayerMissionPanel(interaction);
    if (!container) {
      return interaction.reply({ content: '❌ ไม่พบตัวละครที่ใช้งานอยู่', flags: [MessageFlags.Ephemeral] });
    }
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({ content: '❌ กรุณาลงทะเบียนตัวละครก่อน', flags: [MessageFlags.Ephemeral] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'mission_accept') {
    const missionId = interaction.values[0];
    const mission = await Mission.findById(missionId);
    if (!mission || !mission.enabled) {
      return interaction.reply({ content: '⚠️ ภารกิจนี้ถูกปิดหรือถูกลบไปแล้ว', flags: [MessageFlags.Ephemeral] });
    }
    if (mission.allowedRoleId && !interaction.member.roles.cache.has(mission.allowedRoleId)) {
      return interaction.reply({ content: '🚫 คุณไม่มียศที่กำหนดให้รับภารกิจนี้', flags: [MessageFlags.Ephemeral] });
    }
    if (mission.stock === 0) {
      return interaction.reply({ content: '📭 ภารกิจนี้ปิดรับแล้ว กรุณารอสตาฟเปิดเพิ่มให้', flags: [MessageFlags.Ephemeral] });
    }

    const exists = await MissionProgress.findOne({
      guildId,
      characterId: activeChar._id,
      missionId: mission._id,
    }).lean();
    const doneCount = getCompletedCount(exists);

    if (exists?.status === 'accepted') {
      return interaction.reply({
        content: '🟡 คุณรับภารกิจนี้ไว้อยู่แล้ว',
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (mission.stock > 0 && doneCount >= mission.stock) {
      return interaction.reply({
        content: `✅ คุณทำภารกิจนี้ครบโควต้าแล้ว (${doneCount}/${mission.stock} รอบ)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (exists) {
      const reopened = await MissionProgress.findOneAndUpdate(
        { _id: exists._id, status: { $ne: 'accepted' } },
        { $set: { status: 'accepted', completedCount: doneCount } },
        { returnDocument: 'after', strict: false }
      ).lean();
      if (!reopened) {
        return interaction.reply({
          content: '🟡 คุณรับภารกิจนี้ไว้อยู่แล้ว',
          flags: [MessageFlags.Ephemeral],
        });
      }
    } else {
      try {
        const created = await MissionProgress.create({
          guildId,
          characterId: activeChar._id,
          userId,
          missionId: mission._id,
          status: 'accepted',
          completedCount: 0,
        });
        await MissionProgress.updateOne(
          { _id: created._id },
          { $set: { completedCount: 0 } },
          { strict: false }
        );
      } catch (err) {
        if (err?.code === 11000) {
          return interaction.reply({
            content: '🟡 คุณรับภารกิจนี้ไว้อยู่แล้ว',
            flags: [MessageFlags.Ephemeral],
          });
        }
        throw err;
      }
    }

    const container = await buildPlayerMissionPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'mission_turnin') {
    const missionId = interaction.values[0];
    const mission = await Mission.findById(missionId);
    if (!mission) {
      return interaction.reply({ content: '⚠️ ไม่พบภารกิจนี้แล้ว', flags: [MessageFlags.Ephemeral] });
    }

    const prog = await MissionProgress.findOne({
      guildId,
      characterId: activeChar._id,
      missionId: mission._id,
      status: 'accepted',
    }).lean();
    if (!prog) {
      return interaction.reply({ content: '⚠️ คุณยังไม่ได้รับภารกิจนี้', flags: [MessageFlags.Ephemeral] });
    }

    const shopItem = await ShopItem.findOne({
      guildId,
      name: { $regex: new RegExp(`^${escapeRegex(mission.requiredItemName)}$`, 'i') },
    });
    if (!shopItem) {
      return interaction.reply({
        content: `❌ ไม่พบไอเท็ม **${mission.requiredItemName}** ในกระเป๋าของคุณ (ยังไม่มีในระบบ)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const inv = await PlayerInventory.findOne({ characterId: activeChar._id, guildId });
    const entry = inv?.items.find((e) => e.itemId.toString() === shopItem._id.toString());
    if (!entry || entry.quantity < mission.requiredQty) {
      return interaction.reply({
        content: `❌ ไอเท็มไม่พอ! ต้องใช้ **${mission.requiredItemName}** × \`${mission.requiredQty}\` (คุณมี \`${entry?.quantity || 0}\` ชิ้น)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const doneCount = getCompletedCount(prog);
    if (mission.stock === 0) {
      return interaction.reply({ content: '📭 ภารกิจนี้ถูกปิดรับโควต้าแล้ว', flags: [MessageFlags.Ephemeral] });
    }
    if (mission.stock > 0 && doneCount >= mission.stock) {
      return interaction.reply({
        content: `✅ คุณทำภารกิจนี้ครบโควต้าแล้ว (${doneCount}/${mission.stock} รอบ)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // ล็อกการส่งมอบและเพิ่มรอบสำเร็จของตัวละครนี้แบบ Atomic (ไม่หัก mission.stock รวม)
    const newDoneCount = doneCount + 1;
    const claimed = await MissionProgress.findOneAndUpdate(
      { _id: prog._id, status: 'accepted' },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          completedCount: newDoneCount,
        },
      },
      { returnDocument: 'after', strict: false }
    ).lean();
    if (!claimed) {
      return interaction.reply({
        content: '⚠️ ภารกิจนี้ถูกส่งมอบไปแล้วหรือกำลังดำเนินการอยู่',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // 1. หักของออกจากกระเป๋าผู้เล่น
    entry.quantity -= mission.requiredQty;
    if (entry.quantity <= 0) {
      inv.items = inv.items.filter((e) => e.itemId.toString() !== shopItem._id.toString());
    }
    await inv.save();

    // 2. โอนของภารกิจเข้ากระเป๋าสตาฟ/ผู้รับของที่ตั้งไว้
    let deliveredMsg = '';
    if (mission.receiverUserId) {
      const receiverMember = await interaction.guild.members.fetch(mission.receiverUserId).catch(() => null);
      const receiverChar = await getActiveCharacter(guildId, mission.receiverUserId, receiverMember);
      if (receiverChar) {
        await addItemToInventory(guildId, receiverChar._id, mission.receiverUserId, shopItem._id, mission.requiredQty);
        deliveredMsg = `\n📦 ส่งมอบของเข้ากระเป๋าของ **${receiverChar.name}** (<@${mission.receiverUserId}>) เรียบร้อยแล้ว`;
      } else {
        deliveredMsg = `\n⚠️ ไม่สามารถส่งของเข้ากระเป๋า <@${mission.receiverUserId}> ได้ (ยังไม่มีตัวละครที่อนุมัติ)`;
      }
    } else if (mission.receiverRoleId) {
      const members = await ensureGuildMembersCached(interaction.guild);
      const holders = members.filter(
        (m) => !m.user.bot && m.roles.cache.has(mission.receiverRoleId)
      );
      let deliveredCount = 0;
      for (const holder of holders.values()) {
        const receiverChar = await getActiveCharacter(guildId, holder.id, holder);
        if (!receiverChar) continue;
        await addItemToInventory(guildId, receiverChar._id, holder.id, shopItem._id, mission.requiredQty);
        deliveredCount++;
      }
      deliveredMsg = `\n📦 ส่งมอบของเข้ากระเป๋าผู้ถือยศ <@&${mission.receiverRoleId}> เรียบร้อยแล้ว (**${deliveredCount}** ตัวละคร)`;
    }

    // 3. โอนเงินรางวัลอัตโนมัติให้ผู้เล่น
    if (mission.rewardMoney > 0) {
      await CharacterWallet.findOneAndUpdate(
        { characterId: activeChar._id, guildId },
        { $inc: { balance: mission.rewardMoney }, $setOnInsert: { userId } },
        { upsert: true }
      );
    }

    // 4. แจกยศรางวัลให้ผู้เล่น (ถ้าตั้งไว้)
    let roleMsg = '';
    if (mission.rewardRoleId) {
      await interaction.member.roles.add(mission.rewardRoleId).catch(() => {});
      roleMsg = `\n🏅 ได้รับยศรางวัล: <@&${mission.rewardRoleId}>`;
    }

    const remainMsg =
      mission.stock === -1
        ? `\n• โควต้าของคุณ: **ไม่จำกัด** (ทำสำเร็จแล้ว \`${newDoneCount}\` รอบ)`
        : `\n• โควต้าของคุณ: เหลือ **\`${Math.max(0, mission.stock - newDoneCount)}/${mission.stock}\`** รอบ`;

    const container = await buildPlayerMissionPanel(interaction);
    await interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });

    return interaction.followUp({
      content:
        `🎉 **${activeChar.name}** ส่งมอบภารกิจ **${mission.title}** สำเร็จ!\n` +
        `• ส่งของ: **${mission.requiredItemName}** × \`${mission.requiredQty}\`\n` +
        `• ได้รับเงิน: ${currencyIcon} **\`+${mission.rewardMoney.toLocaleString()}\`** ${currencyName}${remainMsg}${deliveredMsg}${roleMsg}`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}
