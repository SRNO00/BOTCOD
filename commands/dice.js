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

function rollDie(sides) {
  return crypto.randomInt(1, sides + 1);
}

// แปลงข้อความเช่น "2d20+5", "1d100", "d6-1", "3d8"
function parseDiceNotation(rawInput) {
  const cleaned = String(rawInput || '1d20').replace(/\s+/g, '').toLowerCase();
  const match = cleaned.match(/^(\d{0,2})d(\d{1,4})([+-]\d{1,4})?$/);
  if (!match) return null;

  const count = match[1] ? Number(match[1]) : 1;
  const sides = Number(match[2]);
  const modifier = match[3] ? Number(match[3]) : 0;

  if (count < 1 || count > 25) return null;
  if (sides < 2 || sides > 1000) return null;

  return {
    count,
    sides,
    modifier,
    normalized: `${count}d${sides}${modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : ''}`,
  };
}

export function buildDiceContainer(user, parsed, displayName) {
  const rolls = [];
  for (let i = 0; i < parsed.count; i++) {
    rolls.push(rollDie(parsed.sides));
  }

  const sumRolls = rolls.reduce((a, b) => a + b, 0);
  const total = sumRolls + parsed.modifier;

  const isCritSuccess = parsed.count === 1 && parsed.sides === 20 && rolls[0] === 20;
  const isCritFail = parsed.count === 1 && parsed.sides === 20 && rolls[0] === 1;

  let accentColor = 0x6366f1;
  let badge = '';
  if (isCritSuccess) {
    accentColor = 0x22c55e;
    badge = ' ✨ **(CRITICAL SUCCESS!)**';
  } else if (isCritFail) {
    accentColor = 0xef4444;
    badge = ' 💀 **(CRITICAL FAIL!)**';
  }

  const modText =
    parsed.modifier > 0
      ? ` + \`${parsed.modifier}\``
      : parsed.modifier < 0
      ? ` - \`${Math.abs(parsed.modifier)}\``
      : '';

  const rollDetail =
    parsed.count > 1 || parsed.modifier !== 0
      ? `• **ผลแต่ละลูก:** \`[${rolls.join(', ')}]\`${modText}\n`
      : '';

  const content =
    `### 🎲 ผลการทอยเต๋าของ ${displayName}\n` +
    `• **รูปแบบเต๋า:** \`${parsed.normalized}\`\n` +
    `${rollDetail}` +
    `• **ผลลัพธ์สุทธิ:** **\`${total}\`**${badge}`;

  const safeCustomId = `dice_reroll:${user.id}:${parsed.normalized}`;

  return new ContainerBuilder()
    .setAccentColor(accentColor)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(safeCustomId)
          .setLabel(`🎲 ทอย ${parsed.normalized} อีกครั้ง`)
          .setStyle(ButtonStyle.Secondary)
      )
    );
}

export async function handleDiceInteraction(interaction) {
  if (!interaction.isButton()) return;
  if (!interaction.customId.startsWith('dice_reroll:')) return;

  const [, ownerId, notation] = interaction.customId.split(':');
  if (interaction.user.id !== ownerId) {
    return interaction.reply({
      content: '⚠️ ปุ่มนี้สำหรับเจ้าของคำสั่งทอยเต๋าเท่านั้น (พิมพ์ `/ทอยเต๋า` เพื่อทอยของคุณเอง)',
      flags: [MessageFlags.Ephemeral],
    });
  }

  const parsed = parseDiceNotation(notation);
  if (!parsed) return;

  const displayName = interaction.member?.displayName || interaction.user.username;
  const container = buildDiceContainer(interaction.user, parsed, displayName);

  return interaction.reply({
    components: [container],
    flags: [MessageFlags.IsComponentsV2],
  });
}

export default {
  data: new SlashCommandBuilder()
    .setName('ทอยเต๋า')
    .setDescription('ทอยลูกเต๋าโรลเพลย์ (รองรับ 1d20, 2d6+3, 1d100 ฯลฯ)')
    .addStringOption((opt) =>
      opt
        .setName('รูปแบบ')
        .setDescription('ระบุรูปแบบเต๋า เช่น 1d20, 2d6+3, 1d100 (ค่าเริ่มต้นคือ 1d20)')
        .setRequired(false)
    )
    .addBooleanOption((opt) =>
      opt
        .setName('ซ่อนผล')
        .setDescription('เลือก True หากต้องการให้เห็นผลทอยเฉพาะคุณคนเดียว')
        .setRequired(false)
    ),

  async execute(interaction) {
    const raw = interaction.options.getString('รูปแบบ') || '1d20';
    const isPrivate = interaction.options.getBoolean('ซ่อนผล') ?? false;

    const parsed = parseDiceNotation(raw);
    if (!parsed) {
      return interaction.reply({
        content: '❌ รูปแบบเต๋าไม่ถูกต้อง ตัวอย่างที่รองรับ: `1d20`, `2d6+3`, `1d100`, `d8-1` (สูงสุด 25 ลูก / 1000 หน้า)',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const displayName = interaction.member?.displayName || interaction.user.username;
    const container = buildDiceContainer(interaction.user, parsed, displayName);

    const flags = [MessageFlags.IsComponentsV2];
    if (isPrivate) flags.push(MessageFlags.Ephemeral);

    return interaction.reply({
      components: [container],
      flags,
    });
  },
};