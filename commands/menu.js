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
import charCommand, { getActiveCharacter } from './char.js';
import profileCommand from './profile.js';
import walletCommand, { buildMoneyPanel } from './wallet.js';
import bagCommand from './bag.js';
import shopCommand from './shop.js';
import gambleCommand from './gamble.js';
import phoneCommand from './phone.js';
import diceCommand, { buildDiceContainer } from './dice.js';
import lotteryCommand from './lottery.js';
import petCommand, { buildPetPanel } from './pet.js';
import payrollCommand from './payroll_tax.js';
import dailyCommand from './daily.js';
import { forageCommand } from './forage.js';
import { missionCommand } from './mission.js';
import timerCommand from './timer.js';
import travelCommand from './travel.js';

const MENU_COMMAND_NAME = 'เมนูผู้เล่น';

// ดึงชื่อ/คำอธิบาย/คำสั่งย่อยของ Slash Command แบบอัตโนมัติ (กันพิมพ์ชื่อคำสั่งผิด)
function getCommandMeta(cmd, fallbackName = '') {
  try {
    if (cmd?.data?.toJSON) {
      const json = cmd.data.toJSON();
      return {
        name: json.name || fallbackName,
        description: json.description || '',
        options: Array.isArray(json.options) ? json.options : [],
      };
    }
  } catch {
    // ข้ามหากแปลง JSON ไม่สำเร็จ
  }
  return {
    name: cmd?.data?.name || fallbackName,
    description: cmd?.data?.description || '',
    options: [],
  };
}

function formatCommandLine(cmd, fallbackName, fallbackDesc = '') {
  const meta = getCommandMeta(cmd, fallbackName);
  const desc = meta.description || fallbackDesc;
  const subcmds = meta.options.filter((opt) => opt.type === 1);
  const subNote = subcmds.length
    ? ` *(ย่อย: ${subcmds.map((s) => `\`${s.name}\``).join(', ')})*`
    : '';
  return `• \`/${meta.name}\`${desc ? ` — ${desc}` : ''}${subNote}`;
}

function buildCommandHelpContent(cmd, fallbackName, icon, title) {
  const meta = getCommandMeta(cmd, fallbackName);
  const subcmds = meta.options.filter((opt) => opt.type === 1);
  const groups = meta.options.filter((opt) => opt.type === 2);
  const params = meta.options.filter((opt) => opt.type !== 1 && opt.type !== 2);

  let body = `### ${icon} ${title} (\`/${meta.name}\`)\n`;
  if (meta.description) body += `${meta.description}\n\n`;

  if (subcmds.length || groups.length) {
    body += '**คำสั่งย่อยที่ใช้ได้:**\n';
    const lines = [];
    for (const s of subcmds) {
      const sOpts = (s.options || [])
        .map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`))
        .join(' ');
      lines.push(`• \`/${meta.name} ${s.name}${sOpts ? ` ${sOpts}` : ''}\` — ${s.description || ''}`);
    }
    for (const g of groups) {
      for (const s of g.options || []) {
        const sOpts = (s.options || [])
          .map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`))
          .join(' ');
        lines.push(`• \`/${meta.name} ${g.name} ${s.name}${sOpts ? ` ${sOpts}` : ''}\` — ${s.description || ''}`);
      }
    }
    body += lines.join('\n');
  } else if (params.length) {
    const usageOpts = params
      .map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`))
      .join(' ');
    body += `**วิธีใช้งาน:** พิมพ์ \`/${meta.name} ${usageOpts}\`\n\n`;
    body += params
      .map((o) => `• \`${o.name}\` (${o.required ? 'จำเป็น' : 'ไม่บังคับ'}) — ${o.description || ''}`)
      .join('\n');
  } else {
    body += `พิมพ์คำสั่ง \`/${meta.name}\` ในห้องแชทเพื่อเริ่มใช้งานได้เลยครับ`;
  }

  return body.slice(0, 3900);
}

// รันคำสั่งจากปุ่มอย่างปลอดภัย (กันกรณีคำสั่งนั้นต้องรับ option จาก Slash Command)
async function runCommandSafely(interaction, cmd, fallbackName) {
  const cmdName = getCommandMeta(cmd, fallbackName).name;
  if (!cmd || typeof cmd.execute !== 'function') {
    return interaction.reply({
      content: `💡 กรุณาพิมพ์คำสั่ง \`/${cmdName}\` เพื่อใช้งานระบบนี้ครับ`,
      flags: [MessageFlags.Ephemeral],
    });
  }
  try {
    return await cmd.execute(interaction);
  } catch (err) {
    console.error(`[Menu Button -> /${cmdName}]`, err);
    const payload = {
      content: `💡 ปุ่มลัดเปิด \`/${cmdName}\` ไม่สำเร็จ กรุณาพิมพ์คำสั่ง \`/${cmdName}\` โดยตรงแทนครับ`,
      flags: [MessageFlags.Ephemeral],
    };
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload).catch(() => {});
    }
    return interaction.reply(payload).catch(() => {});
  }
}

// สร้าง UI แผงรวมปุ่มคำสั่งผู้เล่น (ใช้ได้ทั้งแบบส่วนตัวและปักหมุดสาธารณะ)
export function buildPlayerMenuContainer(guildName = 'Crossroads Of Destiny') {
  const container = new ContainerBuilder().setAccentColor(0x3b82f6);

  const headerText =
    `### 🏛️ ศูนย์รวมเมนูผู้เล่น — ${guildName}\n` +
    `กดปุ่มด้านล่างเพื่อเปิดใช้งานระบบต่างๆ ได้ทันที *(ข้อความจะแสดงให้เห็นเฉพาะคุณคนเดียว)*\n\n` +
    `• **ตัวละคร & การเงิน:** จัดการตัวละคร โปรไฟล์ กระเป๋าเงิน/โอนเงิน และกระเป๋าไอเทม\n` +
    `• **โลกโรลเพลย์ & ภารกิจ:** เดินทางย้ายพื้นที่ หาของประจำห้อง *(อิงห้องที่กดปุ่ม)* กระดานภารกิจ และภารกิจรายวัน\n` +
    `• **ร้านค้า & กิจกรรม:** ร้านค้า สัตว์เลี้ยง เงินเดือน และโทรศัพท์\n` +
    `• **เสี่ยงดวง & เครื่องมือ:** หวย เกมพนัน ทอยเต๋า 1d20 วิธีใช้จับเวลา และรายการคำสั่ง \`/\` ทั้งหมด`;

  // แถวที่ 1: ตัวละคร & การเงิน (4 ปุ่ม)
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_char')
      .setLabel('🎭 ตัวละคร')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub_btn_profile')
      .setLabel('🪪 โปรไฟล์')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub_btn_wallet')
      .setLabel('💰 เงิน/โอนเงิน')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub_btn_bag')
      .setLabel('🎒 กระเป๋า')
      .setStyle(ButtonStyle.Primary)
  );

  // แถวที่ 2: โลกโรลเพลย์ & ภารกิจ (4 ปุ่ม)
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_travel')
      .setLabel('🧭 เดินทาง')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('hub_btn_forage')
      .setLabel('🌿 หาของ')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('hub_btn_mission')
      .setLabel('📜 กระดานภารกิจ')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('hub_btn_daily')
      .setLabel('📅 ภารกิจรายวัน')
      .setStyle(ButtonStyle.Success)
  );

  // แถวที่ 3: ร้านค้า & กิจกรรมประจำวัน (4 ปุ่ม)
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_shop')
      .setLabel('🛒 ร้านค้า')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_pet')
      .setLabel('🐾 สัตว์เลี้ยง')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_salary')
      .setLabel('💵 เงินเดือน')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_phone')
      .setLabel('📱 โทรศัพท์')
      .setStyle(ButtonStyle.Secondary)
  );

  // แถวที่ 4: เสี่ยงดวง & เครื่องมือช่วยโรลเพลย์ (4 ปุ่ม)
  const row4 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_lottery')
      .setLabel('🎟️ ระบบหวย')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_gamble')
      .setLabel('🎰 เกมพนัน')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_dice')
      .setLabel('🎲 ทอยเต๋า 1d20')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_timer')
      .setLabel('⏱️ จับเวลา')
      .setStyle(ButtonStyle.Secondary)
  );

  // แถวที่ 5: คู่มือคำสั่งทั้งหมด (1 ปุ่ม)
  const row5 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_guide')
      .setLabel('📖 คู่มือคำสั่ง (/) ทั้งหมด')
      .setStyle(ButtonStyle.Secondary)
  );

  return container
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(headerText))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(row1)
    .addActionRowComponents(row2)
    .addActionRowComponents(row3)
    .addActionRowComponents(row4)
    .addActionRowComponents(row5);
}

// จัดการเมื่อผู้เล่นกดปุ่มในแผงเมนูผู้เล่น
export async function handlePlayerMenuInteraction(interaction) {
  if (!interaction.isButton()) return;
  if (!interaction.customId.startsWith('hub_btn_')) return;

  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });

  if (!config || !config.staffRoleId || !config.playerRoleId) {
    return interaction.reply({
      content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาแจ้งสตาฟให้พิมพ์ `/ตั้งค่า` ก่อน',
      flags: [MessageFlags.Ephemeral],
    });
  }

  const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
  const isPlayer = interaction.member.roles.cache.has(config.playerRoleId);

  if (!isStaff && !isPlayer) {
    return interaction.reply({
      content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานได้`,
      flags: [MessageFlags.Ephemeral],
    });
  }

  const btnId = interaction.customId;

  // --- กลุ่มปุ่มที่ไม่จำเป็นต้องมีตัวละครอนุมัติก่อน ---

  // 1. คู่มือคำสั่ง Slash Command (/) ทั้งหมด (ดึงชื่อจริงจากโค้ดทุกคำสั่งอัตโนมัติ)
  if (btnId === 'hub_btn_guide') {
    const guideText = (
      `### 📖 คู่มือคำสั่ง Slash Command (/) ทั้งหมดสำหรับผู้เล่น\n\n` +
      `**1. ตัวละคร & การเงิน**\n` +
      `${formatCommandLine(charCommand, 'ตัวละคร', 'ลงทะเบียน แก้ไข หรือสลับตัวละครหลัก')}\n` +
      `${formatCommandLine(profileCommand, 'โปรไฟล์', 'เช็กข้อมูลตัวละคร ยอดเงิน และเวลาโรลเพลย์')}\n` +
      `${formatCommandLine(walletCommand, 'โอนเงิน', 'ดูยอดเงินและโอนเงินให้ตัวละครอื่น')}\n` +
      `${formatCommandLine(bagCommand, 'กระเป๋า', 'เปิดดูและใช้งานไอเทมในกระเป๋า')}\n` +
      `${formatCommandLine(payrollCommand, 'เงินเดือน', 'ตรวจสอบรอบและรับเงินเดือนตามเวลาโรล')}\n\n` +
      `**2. โลกโรลเพลย์ & ภารกิจ**\n` +
      `${formatCommandLine(travelCommand, 'เดินทาง', 'เดินทางไปยังพื้นที่อื่น')}\n` +
      `${formatCommandLine(forageCommand, 'หาของ', 'สุ่มค้นหาของในห้องหรือเธรดที่ตั้งค่าไว้')}\n` +
      `${formatCommandLine(missionCommand, 'ภารกิจ', 'เปิดกระดานภารกิจและส่งของรับรางวัล')}\n` +
      `${formatCommandLine(dailyCommand, 'ภารกิจรายวัน', 'ทำภารกิจรายวันและสะสมแต้มเด็กดี')}\n\n` +
      `**3. ร้านค้า & กิจกรรม**\n` +
      `${formatCommandLine(shopCommand, 'ร้านค้า', 'เลือกซื้อและขายไอเทมภายในเซิร์ฟเวอร์')}\n` +
      `${formatCommandLine(petCommand, 'สัตว์เลี้ยง', 'รับเลี้ยง ตั้งชื่อ และลูบหัวรับเลขเด็ด')}\n` +
      `${formatCommandLine(phoneCommand, 'โทรศัพท์', 'เปิดเมนูโทรศัพท์ในโลกโรลเพลย์')}\n` +
      `${formatCommandLine(lotteryCommand, 'หวย', 'ซื้อเลขเด็ด 2 ตัว ตรวจใบหวย และดูผลรางวัล')}\n` +
      `${formatCommandLine(gambleCommand, 'พนัน', 'เปิดเมนูเกมพนัน')}\n\n` +
      `**4. เครื่องมือช่วยโรลเพลย์**\n` +
      `${formatCommandLine(diceCommand, 'ทอยเต๋า', 'ทอยลูกเต๋า (รองรับ 1d20, 2d6+3, 1d100 ฯลฯ)')}\n` +
      `${formatCommandLine(timerCommand, 'จับเวลา', 'ตั้งตัวจับเวลา')}\n` +
      `• \`/${MENU_COMMAND_NAME}\` — เปิดแผงปุ่มลัดนี้ขึ้นมาใช้งานได้ทุกที่`
    ).slice(0, 3900);

    const guideContainer = new ContainerBuilder()
      .setAccentColor(0x0ea5e9)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(guideText));

    return interaction.reply({
      components: [guideContainer],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  }

  // 2. วิธีใช้คำสั่งจับเวลา
  if (btnId === 'hub_btn_timer') {
    const timerContainer = new ContainerBuilder()
      .setAccentColor(0xf59e0b)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          buildCommandHelpContent(timerCommand, 'จับเวลา', '⏱️', 'วิธีใช้ระบบจับเวลา')
        )
      );
    return interaction.reply({
      components: [timerContainer],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  }

  // 3. ปุ่มทอยเต๋า 1d20 ด่วน
  if (btnId === 'hub_btn_dice') {
    const displayName = interaction.member?.displayName || interaction.user.username;
    const diceContainer = buildDiceContainer(
      interaction.user,
      { count: 1, sides: 20, modifier: 0, normalized: '1d20' },
      displayName
    );
    return interaction.reply({
      components: [diceContainer],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  }

  // 4. ปุ่มเปิดแผงตัวละคร
  if (btnId === 'hub_btn_char') {
    return runCommandSafely(interaction, charCommand, 'ตัวละคร');
  }

  // 5. ปุ่มเดินทาง (ใช้ดูจุดหมายและเดินทางฟรีได้แม้ยังไม่มีตัวละคร)
  if (btnId === 'hub_btn_travel') {
    return runCommandSafely(interaction, travelCommand, 'เดินทาง');
  }

  // --- ตรวจสอบตัวละครที่อนุมัติแล้วสำหรับปุ่มระบบที่เหลือ ---
  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({
      content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณากดปุ่ม **🎭 ตัวละคร** หรือพิมพ์ `/ตัวละคร` เพื่อลงทะเบียนก่อนครับ',
      flags: [MessageFlags.Ephemeral],
    });
  }

  // 6. โปรไฟล์
  if (btnId === 'hub_btn_profile') {
    return runCommandSafely(interaction, profileCommand, 'โปรไฟล์');
  }

  // 7. เงิน / โอนเงิน
  if (btnId === 'hub_btn_wallet') {
    try {
      const moneyContainer = await buildMoneyPanel(interaction);
      return await interaction.reply({
        components: [moneyContainer],
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
    } catch (err) {
      console.error('[Menu Button -> buildMoneyPanel]', err);
      return runCommandSafely(interaction, walletCommand, 'โอนเงิน');
    }
  }

  // 8. กระเป๋าไอเทม
  if (btnId === 'hub_btn_bag') {
    return runCommandSafely(interaction, bagCommand, 'กระเป๋า');
  }

  // 9. หาของ (ค้นหาในห้องหรือเธรดที่กดปุ่มนี้)
  if (btnId === 'hub_btn_forage') {
    return runCommandSafely(interaction, forageCommand, 'หาของ');
  }

  // 10. กระดานภารกิจ
  if (btnId === 'hub_btn_mission') {
    return runCommandSafely(interaction, missionCommand, 'ภารกิจ');
  }

  // 11. ภารกิจรายวัน & แต้มเด็กดี
  if (btnId === 'hub_btn_daily') {
    return runCommandSafely(interaction, dailyCommand, 'ภารกิจรายวัน');
  }

  // 12. ร้านค้า
  if (btnId === 'hub_btn_shop') {
    return runCommandSafely(interaction, shopCommand, 'ร้านค้า');
  }

  // 13. สัตว์เลี้ยง
  if (btnId === 'hub_btn_pet') {
    const petContainer = await buildPetPanel(interaction, activeChar);
    return interaction.reply({
      components: [petContainer],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  }

  // 14. เงินเดือน
  if (btnId === 'hub_btn_salary') {
    return runCommandSafely(interaction, payrollCommand, 'เงินเดือน');
  }

  // 15. โทรศัพท์
  if (btnId === 'hub_btn_phone') {
    return runCommandSafely(interaction, phoneCommand, 'โทรศัพท์');
  }

  // 16. ระบบหวย
  if (btnId === 'hub_btn_lottery') {
    return runCommandSafely(interaction, lotteryCommand, 'หวย');
  }

  // 17. เกมพนัน
  if (btnId === 'hub_btn_gamble') {
    return runCommandSafely(interaction, gambleCommand, 'พนัน');
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName(MENU_COMMAND_NAME)
    .setDescription('เปิดแผงปุ่มลัดรวมคำสั่งทั้งหมดสำหรับผู้เล่น')
    .addBooleanOption((opt) =>
      opt
        .setName('ปักหมุดสาธารณะ')
        .setDescription('(เฉพาะสตาฟ) ส่งแผงปุ่มนี้แบบสาธารณะลงในห้องเพื่อให้ผู้เล่นทุกคนกดใช้งานได้ตลอด')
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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const pinPublic = interaction.options.getBoolean('ปักหมุดสาธารณะ') ?? false;
    const container = buildPlayerMenuContainer(interaction.guild.name);

    // ถ้าสตาฟเลือก ปักหมุดสาธารณะ: True ให้ส่งข้อความลงห้องแบบทุกคนเห็นและกดปุ่มได้ตลอด
    if (pinPublic) {
      if (!isStaff) {
        return interaction.reply({
          content: '🚫 เฉพาะ **สตาฟ** เท่านั้นที่สามารถส่งแผงปุ่มแบบปักหมุดสาธารณะได้',
          flags: [MessageFlags.Ephemeral],
        });
      }

      await interaction.channel.send({
        components: [container],
        flags: [MessageFlags.IsComponentsV2],
      });

      return interaction.reply({
        content: '📌 ส่งแผง **ศูนย์รวมเมนูผู้เล่น** ลงในห้องนี้เรียบร้อยแล้ว!',
        flags: [MessageFlags.Ephemeral],
      });
    }

    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};
