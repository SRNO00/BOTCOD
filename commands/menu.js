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
import { buildPetPanel } from './pet.js';
import { buildDiceContainer } from './dice.js';

// สร้าง UI แผงรวมปุ่มคำสั่งผู้เล่น (ใช้ได้ทั้งแบบส่วนตัวและปักหมุดสาธารณะ)
export function buildPlayerMenuContainer(guildName = 'Crossroads Of Destiny') {
  const container = new ContainerBuilder().setAccentColor(0x3b82f6);

  const headerText =
    `### 🧭 ศูนย์รวมเมนูผู้เล่น — ${guildName}\n` +
    `กดปุ่มด้านล่างเพื่อเปิดใช้งานระบบต่างๆ ของตัวละครได้ทันที *(ข้อความจะแสดงให้เห็นเฉพาะคุณคนเดียว)*\n\n` +
    `• **🎭 ตัวละคร & โปรไฟล์:** ลงทะเบียน สลับตัวละคร เช็กกระเป๋าเงิน และนาฬิกาโรล\n` +
    `• **🐾 สัตว์เลี้ยงคู่ใจ:** รับเลี้ยง เปลี่ยนชื่อ และลูบหัวน้องรับเลขเด็ดวันละ 1 ครั้ง\n` +
    `• **🎟️ หวย & เงินเดือน:** ซื้อหวย ตรวจรางวัล และกดรับเงินเดือนตามรอบโรล\n` +
    `• **🎲 ทอยเต๋า & ร้านค้า:** ทอยเต๋า 1d20 ด่วน หรือดูคู่มือคำสั่งทั้งหมด`;

  // แถวปุ่มที่ 1: ตัวละคร, โปรไฟล์, สัตว์เลี้ยง
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_char')
      .setLabel('🎭 ตัวละคร')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub_btn_profile')
      .setLabel('🪪 โปรไฟล์ & กระเป๋าเงิน')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub_btn_pet')
      .setLabel('🐾 สัตว์เลี้ยง')
      .setStyle(ButtonStyle.Success)
  );

  // แถวปุ่มที่ 2: หวย, เงินเดือน, ทอยเต๋า 1d20
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_lottery')
      .setLabel('🎟️ ระบบหวย')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_salary')
      .setLabel('💵 รับเงินเดือน')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub_btn_dice')
      .setLabel('🎲 ทอยเต๋า 1d20')
      .setStyle(ButtonStyle.Secondary)
  );

  // แถวปุ่มที่ 3: คู่มือคำสั่งทั้งหมด
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('hub_btn_guide')
      .setLabel('📖 ดูรายการคำสั่ง (/) ทั้งหมดสำหรับผู้เล่น')
      .setStyle(ButtonStyle.Secondary)
  );

  return container
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(headerText))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents(row1)
    .addActionRowComponents(row2)
    .addActionRowComponents(row3);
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

  // 1. ปุ่มคู่มือคำสั่งทั้งหมด (กดได้แม้ยังไม่มีตัวละคร)
  if (btnId === 'hub_btn_guide') {
    const guideContainer = new ContainerBuilder()
      .setAccentColor(0x0ea5e9)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `### 📖 คู่มือคำสั่ง Slash Command (/) สำหรับผู้เล่น\n` +
            `**1. ระบบตัวละครและการเงิน**\n` +
            `• \`/ตัวละคร\` — ลงทะเบียนตัวละครใหม่ แก้ไขข้อมูล หรือสลับตัวละครหลัก\n` +
            `• \`/โปรไฟล์\` — เช็กข้อมูลตัวละคร ยอดเงินคงเหลือ และเวลาในโลกโรลเพลย์\n` +
            `• \`/โอนเงิน\` — โอนเงินให้ตัวละครอื่น\n` +
            `• \`/เงินเดือน\` — ตรวจสอบรอบและกดรับเงินเดือนตามเวลาโรล\n\n` +
            `**2. กิจกรรมและโรลเพลย์**\n` +
            `• \`/สัตว์เลี้ยง\` — รับเลี้ยงสัตว์ ตั้งชื่อ และลูบหัววันละ 1 ครั้งเพื่อลุ้นเลขเด็ด\n` +
            `• \`/หวย\` — ซื้อเลขเด็ด 2 ตัว ตรวจใบหวย และดูผลรางวัลประจำงวด\n` +
            `• \`/ร้านค้า\` — เลือกซื้อไอเทมต่างๆ ภายในเซิร์ฟเวอร์\n` +
            `• \`/ทอยเต๋า\` — ทอยลูกเต๋าโรลเพลย์ (รองรับ \`1d20\`, \`2d6+3\`, \`1d100\` ฯลฯ)\n` +
            `• \`/เมนูผู้เล่น\` — เปิดแผงปุ่มลัดนี้ขึ้นมาใช้งานได้ทุกที่`
        )
      );

    return interaction.reply({
      components: [guideContainer],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  }

  // 2. ปุ่มทอยเต๋า 1d20 ด่วน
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

  // 3. ปุ่มเปิดแผงตัวละคร (เรียก execute ของ commands/char.js โดยตรง)
  if (btnId === 'hub_btn_char') {
    const charCmd = interaction.client.commands?.get('ตัวละคร');
    if (charCmd) return charCmd.execute(interaction);
    return interaction.reply({ content: '💡 กรุณาพิมพ์คำสั่ง `/ตัวละคร` เพื่อจัดการตัวละครของคุณ', flags: [MessageFlags.Ephemeral] });
  }

  // ตรวจสอบว่ามีตัวละครที่อนุมัติแล้วหรือยังสำหรับปุ่มระบบที่เหลือ
  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({
      content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณากดปุ่ม **🎭 ตัวละคร** หรือพิมพ์ `/ตัวละคร` เพื่อลงทะเบียนก่อนครับ',
      flags: [MessageFlags.Ephemeral],
    });
  }

  // 4. ปุ่มเปิดสัตว์เลี้ยง
  if (btnId === 'hub_btn_pet') {
    const petContainer = await buildPetPanel(interaction, activeChar);
    return interaction.reply({
      components: [petContainer],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  }

  // 5. ปุ่มเปิดโปรไฟล์ (เรียก execute ของ commands/profile.js)
  if (btnId === 'hub_btn_profile') {
    const profileCmd = interaction.client.commands?.get('โปรไฟล์');
    if (profileCmd) return profileCmd.execute(interaction);
    return interaction.reply({ content: '💡 กรุณาพิมพ์คำสั่ง `/โปรไฟล์` เพื่อดูข้อมูลตัวละคร', flags: [MessageFlags.Ephemeral] });
  }

  // 6. ปุ่มเปิดระบบหวย (เรียก execute ของ commands/lottery.js)
  if (btnId === 'hub_btn_lottery') {
    const lotteryCmd = interaction.client.commands?.get('หวย');
    if (lotteryCmd) return lotteryCmd.execute(interaction);
    return interaction.reply({ content: '💡 กรุณาพิมพ์คำสั่ง `/หวย` เพื่อเปิดหน้าต่างหวย', flags: [MessageFlags.Ephemeral] });
  }

  // 7. ปุ่มรับเงินเดือน (เรียก execute ของ commands/salary.js)
  if (btnId === 'hub_btn_salary') {
    const salaryCmd = interaction.client.commands?.get('เงินเดือน');
    if (salaryCmd) return salaryCmd.execute(interaction);
    return interaction.reply({ content: '💡 กรุณาพิมพ์คำสั่ง `/เงินเดือน` เพื่อตรวจสอบและรับเงินเดือน', flags: [MessageFlags.Ephemeral] });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('เมนูผู้เล่น')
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