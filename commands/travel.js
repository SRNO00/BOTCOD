import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { getActiveCharacter } from './char.js';
import { TravelLocation, TravelSettings } from '../models/TravelLocation.js';

function normalizeGroup(group) {
  return String(group || '').trim().toLowerCase();
}

async function buildTravelPanel(interaction) {
  const guildId = interaction.guild.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const locations = await TravelLocation.find({ guildId }).sort({ group: 1, name: 1 });
  const openLocations = locations.filter((l) => l.isOpen);

  // ดึงข้อมูลสมาชิกแบบล่าสุดเพื่อป้องกัน cache เก่า
  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => interaction.member);

  // หาว่าตอนนี้ผู้เล่นมียศสถานที่ไหนอยู่บ้าง
  const currentLocs = locations.filter((l) => member.roles.cache.has(String(l.roleId)));
  const currentText = currentLocs.length
    ? currentLocs.map((l) => `${l.icon} **${l.name}** *(${l.group})*`).join(', ')
    : '*ยังไม่ได้ประจำอยู่ในพื้นที่ใด*';

  const listText = openLocations.length
    ? openLocations
        .map((l) => {
          const isHere = member.roles.cache.has(String(l.roleId));
          const costText = l.cost > 0 ? `${currencyIcon} \`${l.cost.toLocaleString()}\` ${currencyName}` : 'ฟรี';
          const cdText = l.cooldownSec > 0 ? ` | ⏳ คูลดาวน์ \`${l.cooldownSec}\` วิ` : '';
          return `• ${l.icon} **${l.name}** [${l.group}]${isHere ? ' *(อยู่ที่นี่)*' : ''} — ${costText}${cdText}\n  > ${l.description}`;
        })
        .join('\n')
    : '*ยังไม่มีสถานที่เดินทางที่เปิดให้บริการในขณะนี้*';

  const container = new ContainerBuilder()
    .setAccentColor(0x0ea5e9)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🧭 ระบบเดินทาง\n` +
          `📍 **ตำแหน่งปัจจุบันของคุณ:** ${currentText}\n\n` +
          `🗺️ **จุดหมายปลายทางที่เปิดให้เดินทาง:**\n${listText}`
      )
    );

  if (openLocations.length > 0) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId('travel_go_select')
            .setPlaceholder('เลือกจุดหมายที่ต้องการเดินทางไป...')
            .addOptions(
              openLocations.slice(0, 25).map((l) => ({
                label: `${l.icon} ${l.name} (${l.group})`.slice(0, 100),
                description:
                  `${l.cost > 0 ? `ค่าเดินทาง ${l.cost} ${currencyName}` : 'เดินทางฟรี'}`
                    .slice(0, 100),
                value: l._id.toString(),
              }))
            )
        )
      );
  }

  return container;
}

export async function handleTravelInteraction(interaction) {
  if (!interaction.isStringSelectMenu() || interaction.customId !== 'travel_go_select') {
    return false;
  }

  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const destId = interaction.values[0];

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const dest = await TravelLocation.findOne({ _id: destId, guildId });
  if (!dest || !dest.isOpen) {
    await interaction.reply({
      content: '⚠️ สถานที่นี้ถูกปิดให้บริการหรือถูกลบไปแล้ว',
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // ดึงสมาชิกแบบสดจาก API (force: true) ป้องกัน cache ยศเก่าค้าง
  const member = await interaction.guild.members
    .fetch({ user: userId, force: true })
    .catch(() => interaction.member);

  const destRoleId = String(dest.roleId);

  // เช็กว่าอยู่ที่ปลายทางนี้อยู่แล้วหรือไม่
  if (member.roles.cache.has(destRoleId)) {
    await interaction.reply({
      content: `📍 คุณอยู่ที่ **${dest.icon} ${dest.name}** อยู่แล้วครับ`,
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เช็กคูลดาวน์
  let settings = await TravelSettings.findOne({ guildId });
  if (!settings) {
    settings = await TravelSettings.create({ guildId });
  }
  const now = Date.now();
  const nextAllowedAt = settings.cooldowns?.get(userId) || 0;
  if (nextAllowedAt > now) {
    const waitSec = Math.ceil((nextAllowedAt - now) / 1000);
    await interaction.reply({
      content: `⏳ กรุณารออีก **${waitSec} วินาที** จึงจะเดินทางอีกครั้งได้`,
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // เช็กและหักค่าเดินทาง (ถ้ามี)
  if (dest.cost > 0) {
    const activeChar = await getActiveCharacter(guildId, userId);
    if (!activeChar) {
      await interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ จึงไม่สามารถชำระค่าเดินทางได้',
        flags: [MessageFlags.Ephemeral],
      });
      return true;
    }

    const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
    const balance = wallet?.balance || 0;
    if (balance < dest.cost) {
      await interaction.reply({
        content: `💸 เงินไม่พอสำหรับค่าเดินทาง! ต้องการ ${currencyIcon} \`${dest.cost.toLocaleString()}\` ${currencyName} (คุณมี \`${balance.toLocaleString()}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
      return true;
    }

    await CharacterWallet.findOneAndUpdate(
      { characterId: activeChar._id, guildId },
      { $inc: { balance: -dest.cost } }
    );
  }

  // ค้นหายศอื่นในกลุ่มเดียวกัน (เปรียบเทียบแบบ trim และไม่สนตัวพิมพ์เล็ก/ใหญ่)
  const targetGroupNorm = normalizeGroup(dest.group);
  const allLocations = await TravelLocation.find({ guildId });
  const sameGroupLocs = allLocations.filter(
    (l) => normalizeGroup(l.group) === targetGroupNorm && String(l.roleId) !== destRoleId
  );

  // เอา roleId ที่ผู้เล่นถืออยู่จริง (ไม่ซ้ำ) และถอดออกทุกยศในกลุ่มเดียวกัน
  const rolesToRemove = [...new Set(
    sameGroupLocs
      .map((l) => String(l.roleId))
      .filter((rId) => member.roles.cache.has(rId))
  )];

  const removedNames = sameGroupLocs
    .filter((l) => rolesToRemove.includes(String(l.roleId)))
    .map((l) => `${l.icon} ${l.name}`);

  try {
    // ถอดยศเก่าทีละยศเพื่อให้แน่ใจว่าถอดออกครบและเห็น error ชัดเจน
    for (const rId of rolesToRemove) {
      await member.roles.remove(rId, `เดินทางไปยัง ${dest.name}`);
    }
    await member.roles.add(destRoleId, `เดินทางไปยัง ${dest.name}`);
  } catch (err) {
    console.error('[Travel Role Swap Error]', err);
    await interaction.reply({
      content:
        '❌ บอทไม่สามารถเปลี่ยนยศให้ได้ (กรุณาแจ้งสตาฟตรวจสอบว่ายศของบอทอยู่สูงกว่ายศสถานที่และมีสิทธิ์จัดการยศ)',
      flags: [MessageFlags.Ephemeral],
    });
    return true;
  }

  // บันทึกคูลดาวน์
  if (dest.cooldownSec > 0) {
    settings.cooldowns.set(userId, now + dest.cooldownSec * 1000);
    await settings.save();
  }

  // ส่ง Log ไปยังห้องแจ้งเตือน (ถ้าสตาฟตั้งไว้)
  if (settings.logChannelId) {
    const logCh = await interaction.guild.channels.fetch(settings.logChannelId).catch(() => null);
    if (logCh?.isTextBased()) {
      const fromText = removedNames.length ? removedNames.join(', ') : 'ไม่ระบุ';
      await logCh
        .send({
          content: `🧭 <@${userId}> เดินทางจาก **${fromText}** → **${dest.icon} ${dest.name}** *(${dest.group})*`,
        })
        .catch(() => {});
    }
  }

  const paidNote =
    dest.cost > 0 ? `\n💸 **หักค่าเดินทาง:** ${currencyIcon} \`${dest.cost.toLocaleString()}\` ${currencyName}` : '';
  const swapNote =
    removedNames.length > 0 ? `\n🔄 **ออกจากพื้นที่เดิม:** ${removedNames.join(', ')}` : '';

  await interaction.reply({
    content: `✅ เดินทางมาถึง **${dest.icon} ${dest.name}** เรียบร้อยแล้ว!${swapNote}${paidNote}`,
    flags: [MessageFlags.Ephemeral],
  });
  return true;
}

export default {
  data: new SlashCommandBuilder()
    .setName('เดินทาง')
    .setDescription('เดินทางไปยังพื้นที่อื่น'),

  async execute(interaction) {
    const container = await buildTravelPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};
