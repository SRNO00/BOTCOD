import crypto from 'node:crypto';
import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import { getActiveCharacter } from './char.js';

function randInt(min, maxInclusive) {
  return crypto.randomInt(min, maxInclusive + 1);
}

// แปลงสูตรลูกเต๋า ไม่จำกัดจำนวนลูกเต๋าและจำนวนหน้าเต๋า (เช่น "2d6+3", "1d20", "50d1000-5")
function parseDiceNotation(rawInput) {
  const cleaned = (rawInput || '1d20').replace(/\s+/g, '').toLowerCase();
  const match = cleaned.match(/^(\d*)d(\d+)([+-]\d+)?$/);
  if (!match) return null;

  const count = match[1] ? parseInt(match[1], 10) : 1;
  const sides = parseInt(match[2], 10);
  const modifier = match[3] ? parseInt(match[3], 10) : 0;

  if (count < 1 || !Number.isSafeInteger(count)) {
    return { error: '❌ จำนวนลูกเต๋าต้องเป็นตัวเลขตั้งแต่ `1` ขึ้นไป' };
  }
  if (sides < 2 || !Number.isSafeInteger(sides)) {
    return { error: '❌ จำนวนหน้าเต๋าต้องเป็นตัวเลขตั้งแต่ `2` ขึ้นไป' };
  }
  if (!Number.isSafeInteger(modifier)) {
    return { error: '❌ ค่าบวก/ลบตัวเลขสูงเกินกว่าที่ระบบคำนวณได้' };
  }

  const modStr = modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : '';
  return {
    count,
    sides,
    modifier,
    formula: `${count}d${sides}${modStr}`,
  };
}

function rollDice(parsed) {
  const rolls = [];
  let sum = 0;
  for (let i = 0; i < parsed.count; i++) {
    const val = randInt(1, parsed.sides);
    rolls.push(val);
    sum += val;
  }
  const total = sum + parsed.modifier;
  return { rolls, sum, total };
}

function buildDiceResultContainer(charName, userId, parsed, result, reason = '') {
  const { modifier, formula } = parsed;
  const { rolls, total } = result;

  // ป้องกันข้อความยาวเกินขีดจำกัด Discord กรณีทอยเต๋าจำนวนมาก
  let rollsDetail = rolls.map((r) => `\`${r}\``).join(' + ');
  if (rollsDetail.length > 1500) {
    const preview = rolls.slice(0, 30).map((r) => `\`${r}\``).join(' + ');
    rollsDetail = `${preview} + ... *(แสดง 30 ลูกแรกจากทั้งหมด ${rolls.length.toLocaleString()} ลูก)*`;
  }

  const modDetail = modifier > 0 ? ` + \`${modifier.toLocaleString()}\`` : modifier < 0 ? ` - \`${Math.abs(modifier).toLocaleString()}\`` : '';
  const reasonLine = reason ? `\n📝 **การกระทำ / เหตุผล:** ${reason}` : '';

  const content =
    `### 🎲 ผลการทอยเต๋า — สูตร \`${formula}\`\n` +
    `🎭 **ตัวละคร:** **${charName}** (<@${userId}>)${reasonLine}\n\n` +
    `🎯 **ผลลัพธ์รวม:** **\`${total.toLocaleString()}\`**\n` +
    `-# รายละเอียดลูกเต๋า: [ ${rollsDetail} ]${modDetail}`;

  const container = new ContainerBuilder()
    .setAccentColor(0x3b82f6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`dice_reroll:${formula}`)
          .setLabel(`🔄 ทอย ${formula} ซ้ำ`.slice(0, 80))
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('dice_reroll:1d6')
          .setLabel('🎲 1d6')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('dice_reroll:1d12')
          .setLabel('🎲 1d12')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('dice_reroll:1d20')
          .setLabel('🎲 1d20')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('dice_reroll:1d100')
          .setLabel('🎲 1d100')
          .setStyle(ButtonStyle.Secondary)
      )
    );

  return container;
}

export async function handleDiceInteraction(interaction) {
  if (!interaction.isButton() || !interaction.customId.startsWith('dice_reroll:')) return;

  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });

  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
  const isPlayer = config?.playerRoleId && interaction.member.roles.cache.has(config.playerRoleId);

  if (!isStaff && !isPlayer) {
    return interaction.reply({
      content: '🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** หรือ **ยศสตาฟ** เท่านั้นที่ทอยเต๋าได้',
      flags: [MessageFlags.Ephemeral],
    });
  }

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({
      content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อนทอยเต๋า',
      flags: [MessageFlags.Ephemeral],
    });
  }

  const formula = interaction.customId.replace('dice_reroll:', '');
  const parsed = parseDiceNotation(formula);
  if (!parsed || parsed.error) {
    return interaction.reply({ content: '❌ สูตรลูกเต๋าไม่ถูกต้อง', flags: [MessageFlags.Ephemeral] });
  }

  const result = rollDice(parsed);
  const container = buildDiceResultContainer(activeChar.name, userId, parsed, result);

  return interaction.reply({
    components: [container],
    flags: [MessageFlags.IsComponentsV2],
  });
}

export default {
  data: new SlashCommandBuilder()
    .setName('ทอยเต๋า')
    .setDescription('ทอยลูกเต๋าสำหรับโรลเพลย์ (ไม่จำกัดจำนวนเต๋าและหน้าเต๋า เช่น 1d20, 2d6+3, 1d1000)')
    .addStringOption((opt) =>
      opt
        .setName('สูตรเต๋า')
        .setDescription('รูปแบบ: [จำนวนลูก]d[จำนวนหน้า][+หรือ-แต้ม] เช่น 1d20, 2d6+3, 1d100 (ค่าเริ่มต้น 1d20)')
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('เหตุผล')
        .setDescription('ระบุการกระทำหรือเหตุผลที่ทอย เช่น โจมตี, หลบหลีก, เช็กสติ')
        .setRequired(false)
    ),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

    if (!isStaff && !isPlayer) {
      return interaction.reply({
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ทอยเต๋าได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id, interaction.member);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาลงทะเบียนด้วย `/ตัวละคร` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const rawFormula = interaction.options.getString('สูตรเต๋า') || '1d20';
    const reason = interaction.options.getString('เหตุผล')?.trim() || '';

    const parsed = parseDiceNotation(rawFormula);
    if (!parsed) {
      return interaction.reply({
        content: '❌ รูปแบบสูตรเต๋าไม่ถูกต้อง กรุณากรอกเช่น `1d20`, `2d6+3`, `1d100` หรือ `3d8-1`',
        flags: [MessageFlags.Ephemeral],
      });
    }
    if (parsed.error) {
      return interaction.reply({
        content: parsed.error,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const result = rollDice(parsed);
    const container = buildDiceResultContainer(activeChar.name, interaction.user.id, parsed, result, reason);

    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2],
    });
  },
};