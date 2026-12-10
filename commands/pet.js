import crypto from 'node:crypto';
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
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import CharacterWallet from '../models/CharacterWallet.js';
import CharacterPet from '../models/CharacterPet.js';
import { LotteryTicket } from '../models/LotteryData.js';
import { getActiveCharacter } from './char.js';
import { getOrCreateCurrentDraw, getThaiNow } from './lottery.js';

function randInt(min, maxInclusive) {
  return crypto.randomInt(min, maxInclusive + 1);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function getTodayDateKey() {
  const th = getThaiNow();
  return `${th.getUTCFullYear()}-${pad2(th.getUTCMonth() + 1)}-${pad2(th.getUTCDate())}`;
}

// รายชื่อสัตว์เลี้ยงทั้งหมด 29 ชนิดตามรายการ
export const PET_SPECIES = [
  { key: 'cat', icon: '🐈', name: 'แมว' },
  { key: 'dog', icon: '🐶', name: 'สุนัข' },
  { key: 'rabbit', icon: '🐰', name: 'กระต่าย' },
  { key: 'hamster', icon: '🐹', name: 'แฮมสเตอร์' },
  { key: 'mouse', icon: '🐭', name: 'หนู' },
  { key: 'squirrel', icon: '🐿️', name: 'กระรอก' },
  { key: 'hedgehog', icon: '🦔', name: 'เม่นแคระ' },
  { key: 'chick', icon: '🐥', name: 'ลูกเจี๊ยบ' },
  { key: 'parrot', icon: '🦜', name: 'นกแก้ว' },
  { key: 'dove', icon: '🕊️', name: 'นกพิราบ' },
  { key: 'duck', icon: '🦆', name: 'เป็ด' },
  { key: 'cod', icon: '🐟', name: 'ปลา COD' },
  { key: 'puffer', icon: '🐡', name: 'ปลาปักเป้า' },
  { key: 'shrimp', icon: '🦐', name: 'กุ้ง' },
  { key: 'crab', icon: '🦀', name: 'ปู' },
  { key: 'turtle', icon: '🐢', name: 'เต่า' },
  { key: 'jellyfish', icon: '🪼', name: 'แมงกะพรุน' },
  { key: 'lizard', icon: '🦎', name: 'กิ้งก่า' },
  { key: 'frog', icon: '🐸', name: 'กบ' },
  { key: 'snake', icon: '🐍', name: 'งู' },
  { key: 'snail', icon: '🐌', name: 'หอยทาก' },
  { key: 'butterfly', icon: '🦋', name: 'ผีเสื้อ' },
  { key: 'otter', icon: '🦦', name: 'นาก' },
  { key: 'sloth', icon: '🦥', name: 'สลอธ' },
  { key: 'raccoon', icon: '🦝', name: 'แร็กคูน' },
  { key: 'skunk', icon: '🦨', name: 'สกังก์' },
  { key: 'badger', icon: '🦡', name: 'แบดเจอร์' },
  { key: 'beaver', icon: '🦫', name: 'บีเวอร์' },
  { key: 'alpaca', icon: '🦙', name: 'อัลปากา' },
];

const petPageMap = new Map();

export function getPetPrice(config, speciesKey) {
  const defaultPrice = config?.petSettings?.defaultPrice ?? 500;
  const custom = config?.petSettings?.customPrices;
  if (!custom) return defaultPrice;
  const val = typeof custom.get === 'function' ? custom.get(speciesKey) : custom[speciesKey];
  return typeof val === 'number' ? val : defaultPrice;
}

export async function buildPetPanel(interaction, bannerMsg = '') {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  const pet = await CharacterPet.findOne({ guildId, characterId: activeChar._id });
  const todayKey = getTodayDateKey();

  const container = new ContainerBuilder().setAccentColor(0xec4899);

  // กรณีตัวละครมีสัตว์เลี้ยงแล้ว
  if (pet) {
    const sp = PET_SPECIES.find((s) => s.key === pet.speciesKey) || { icon: '🐾', name: pet.speciesKey };
    const alreadyPettedToday = pet.lastPetDateKey === todayKey;

    let statusText =
      `### ${sp.icon} สัตว์เลี้ยงคู่ใจของ ${activeChar.name}\n` +
      `• **ชื่อสัตว์เลี้ยง:** **${pet.petName}** *(${sp.icon} ${sp.name})*\n` +
      `• **โควต้าลูบหัววันนี้:** ${alreadyPettedToday ? '🔴 **ใช้สิทธิ์ครบแล้ว (1/1 ครั้ง)** — กลับมาใหม่พรุ่งนี้' : '🟢 **พร้อมให้ลูบหัว (0/1 ครั้ง)**'}\n`;

    if (pet.lastInteractionLog) {
      statusText += `\n💬 **ปฏิกิริยาล่าสุดของ ${pet.petName}:**\n> ${pet.lastInteractionLog}`;
    }
    if (bannerMsg) {
      statusText += `\n\n${bannerMsg}`;
    }

    container
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(statusText))
      .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('pet_btn_headpat')
            .setLabel(alreadyPettedToday ? '⏳ ลูบหัวไปแล้ววันนี้' : `✋ ลูบหัว ${pet.petName}`)
            .setStyle(ButtonStyle.Primary)
            .setDisabled(alreadyPettedToday),
          new ButtonBuilder()
            .setCustomId('pet_btn_rename')
            .setLabel('✏️ เปลี่ยนชื่อสัตว์เลี้ยง')
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('pet_btn_release')
            .setLabel('🌿 ปล่อยสัตว์เลี้ยง')
            .setStyle(ButtonStyle.Danger)
        )
      );

    return container;
  }

  // กรณีตัวละครยังไม่มีสัตว์เลี้ยง -> แสดงร้านขายสัตว์เลี้ยงทั้ง 29 ชนิด (แบ่ง 2 หน้า เพราะ Select Menu รับได้สูงสุด 25 ตัวเลือก)
  const disabledSet = new Set(config?.petSettings?.disabledSpecies || []);
  const availableSpecies = PET_SPECIES.filter((s) => !disabledSet.has(s.key));

  const page = petPageMap.get(userId) || 0;
  const pageSize = 15;
  const totalPages = Math.max(1, Math.ceil(availableSpecies.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  petPageMap.set(userId, safePage);

  const pageItems = availableSpecies.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const listLines = pageItems.length
    ? pageItems
        .map((s) => `• ${s.icon} **${s.name}** — ราคา: ${currencyIcon} \`${getPetPrice(config, s.key).toLocaleString()}\` ${currencyName}`)
        .join('\n')
    : '*ขณะนี้สตาฟปิดการขายสัตว์เลี้ยงทุกชนิดชั่วคราว*';

  let shopText =
    `### 🐾 ร้านรับเลี้ยงสัตว์คู่ใจ (หน้า ${safePage + 1}/${totalPages})\n` +
    `🎭 ตัวละคร: **${activeChar.name}** | ยอดเงินคงเหลือ: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n` +
    `> *ลูบหัวน้องได้วันละ 1 ครั้ง หากน้องอารมณ์ดีจะใบ้เลขเด็ดส่งตรงเข้าใบหวย (`/หวย`) ของคุณทันที!*\n\n` +
    `${listLines}`;

  if (bannerMsg) {
    shopText += `\n\n${bannerMsg}`;
  }

  container
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(shopText))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));

  if (pageItems.length > 0) {
    const select = new StringSelectMenuBuilder()
      .setCustomId('pet_buy_select')
      .setPlaceholder('เลือกสายพันธุ์สัตว์เลี้ยงที่ต้องการรับเลี้ยง...')
      .addOptions(
        pageItems.map((s) => {
          const price = getPetPrice(config, s.key);
          return {
            label: `${s.icon} ${s.name} — ${price.toLocaleString()} ${currencyName}`,
            description: `กดเพื่อซื้อและตั้งชื่อ ${s.name}`,
            value: s.key,
          };
        })
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(select));
  }

  if (totalPages > 1) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('pet_shop_prev')
          .setLabel('◀️ หน้าก่อน')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage <= 0),
        new ButtonBuilder()
          .setCustomId('pet_shop_next')
          .setLabel('หน้าถัดไป ▶️')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage >= totalPages - 1)
      )
    );
  }

  return container;
}

export async function handlePetInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  if (!activeChar) {
    return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
  }

  // เลือกซื้อสัตว์เลี้ยง -> เปิด Modal ตั้งชื่อ
  if (interaction.isStringSelectMenu() && interaction.customId === 'pet_buy_select') {
    const speciesKey = interaction.values[0];
    const sp = PET_SPECIES.find((s) => s.key === speciesKey);
    if (!sp) return;

    const modal = new ModalBuilder()
      .setCustomId(`pet_modal_buy:${speciesKey}`)
      .setTitle(`🐾 ตั้งชื่อให้ ${sp.name}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('pet_name_input')
            .setLabel('ตั้งชื่อสัตว์เลี้ยงของคุณ')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(`เช่น น้อง${sp.name}`)
            .setValue(sp.name)
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  // ยืนยันซื้อสัตว์เลี้ยงจาก Modal
  if (interaction.isModalSubmit() && interaction.customId.startsWith('pet_modal_buy:')) {
    const speciesKey = interaction.customId.replace('pet_modal_buy:', '');
    const sp = PET_SPECIES.find((s) => s.key === speciesKey);
    const petName = interaction.fields.getTextInputValue('pet_name_input').trim().slice(0, 40) || sp.name;

    const existing = await CharacterPet.findOne({ guildId, characterId: activeChar._id });
    if (existing) {
      return interaction.reply({ content: '⚠️ ตัวละครนี้มีสัตว์เลี้ยงอยู่แล้ว', flags: [MessageFlags.Ephemeral] });
    }

    const price = getPetPrice(config, speciesKey);
    const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
    if (!wallet || wallet.balance < price) {
      return interaction.reply({
        content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ต้องใช้ \`${price.toLocaleString()}\` ${currencyName})`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    wallet.balance -= price;
    await wallet.save();

    await CharacterPet.create({
      guildId,
      characterId: activeChar._id,
      userId,
      speciesKey,
      petName,
    });

    const container = await buildPetPanel(
      interaction,
      `🎉 **รับเลี้ยง ${sp.icon} ${petName} (${sp.name}) เรียบร้อยแล้ว!** (จ่ายไป ${currencyIcon} \`${price.toLocaleString()}\` ${currencyName})`
    );
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // ยืนยันเปลี่ยนชื่อสัตว์เลี้ยง
  if (interaction.isModalSubmit() && interaction.customId === 'pet_modal_rename') {
    const newName = interaction.fields.getTextInputValue('new_pet_name').trim().slice(0, 40);
    if (!newName) {
      return interaction.reply({ content: '❌ กรุณาระบุชื่อใหม่ให้ถูกต้อง', flags: [MessageFlags.Ephemeral] });
    }

    const pet = await CharacterPet.findOneAndUpdate(
      { guildId, characterId: activeChar._id },
      { $set: { petName: newName } },
      { new: true }
    );
    if (!pet) {
      return interaction.reply({ content: '⚠️ ไม่พบข้อมูลสัตว์เลี้ยงของคุณ', flags: [MessageFlags.Ephemeral] });
    }

    const container = await buildPetPanel(interaction, `✏️ เปลี่ยนชื่อสัตว์เลี้ยงเป็น **${pet.petName}** เรียบร้อยแล้ว!`);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'pet_shop_prev') {
      petPageMap.set(userId, Math.max(0, (petPageMap.get(userId) || 0) - 1));
      const container = await buildPetPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'pet_shop_next') {
      petPageMap.set(userId, (petPageMap.get(userId) || 0) + 1);
      const container = await buildPetPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'pet_btn_rename') {
      const pet = await CharacterPet.findOne({ guildId, characterId: activeChar._id });
      if (!pet) return;

      const modal = new ModalBuilder()
        .setCustomId('pet_modal_rename')
        .setTitle('✏️ เปลี่ยนชื่อสัตว์เลี้ยง')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('new_pet_name')
              .setLabel('ชื่อใหม่ของสัตว์เลี้ยง')
              .setStyle(TextInputStyle.Short)
              .setValue(pet.petName)
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'pet_btn_release') {
      await CharacterPet.deleteOne({ guildId, characterId: activeChar._id });
      const container = await buildPetPanel(interaction, '🌿 ปล่อยสัตว์เลี้ยงกลับสู่ธรรมชาติเรียบร้อยแล้ว');
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // กดลูบหัวสัตว์เลี้ยง (จำกัด 1 ครั้งต่อวัน ใช้โควต้าร่วมกันระหว่างใบ้เลขและพูดข้อความ)
    if (interaction.customId === 'pet_btn_headpat') {
      const pet = await CharacterPet.findOne({ guildId, characterId: activeChar._id });
      if (!pet) {
        return interaction.reply({ content: '⚠️ คุณยังไม่มีสัตว์เลี้ยง', flags: [MessageFlags.Ephemeral] });
      }

      const todayKey = getTodayDateKey();
      if (pet.lastPetDateKey === todayKey) {
        return interaction.reply({
          content: `⏳ วันนี้คุณลูบหัว **${pet.petName}** ไปแล้ว (จำกัด 1 ครั้งต่อวัน) กลับมาใหม่พรุ่งนี้นะ!`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const happyChance = config?.petSettings?.happyChance ?? 40;
      const isHappy = randInt(1, 100) <= happyChance;
      const sp = PET_SPECIES.find((s) => s.key === pet.speciesKey) || { icon: '🐾', name: '' };

      pet.lastPetDateKey = todayKey;

      if (isHappy) {
        // น้องพอใจ -> สุ่มเลขเด็ด 2 ตัว และส่งเข้าใบหวยงวดปัจจุบันของตัวละครทันที
        const hintNumber = pad2(randInt(0, 99));
        const draw = await getOrCreateCurrentDraw(guildId);

        let ticket = await LotteryTicket.findOne({ guildId, characterId: activeChar._id, drawKey: draw.drawKey });
        if (!ticket) {
          ticket = await LotteryTicket.create({
            guildId,
            characterId: activeChar._id,
            userId,
            drawKey: draw.drawKey,
            purchasedNumbers: [],
            petHintNumbers: [hintNumber],
          });
        } else if (!ticket.petHintNumbers.includes(hintNumber)) {
          ticket.petHintNumbers.push(hintNumber);
          ticket.petHintNumbers.sort();
          await ticket.save();
        }

        const logMsg = `💖 **${pet.petName}** (${sp.icon}) รู้สึกพอใจมาก! น้องเขี่ยเลขเด็ด **\`${hintNumber}\`** ให้คุณ *(เลขนี้ไปปรากฏในใบหวยงวด ${draw.drawLabel} ของคุณแล้ว!)*`;
        pet.lastInteractionLog = logMsg;
        await pet.save();

        const container = await buildPetPanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      } else {
        // น้องเฉยๆ หรืออารมณ์ไม่ดี -> สุ่มข้อความจากคลังที่สตาฟพิมพ์ไว้
        const pool = config?.petSettings?.dialoguePool?.length
          ? config.petSettings.dialoguePool
          : ['เอียงคอมองคุณนิ่งๆ แล้วเดินหนีไปนอน...'];
        const chosenSpeech = pool[randInt(0, pool.length - 1)];

        const logMsg = `💭 **${pet.petName}** (${sp.icon}) ดูเฉยๆ กับการลูบหัว: *"${chosenSpeech}"*`;
        pet.lastInteractionLog = logMsg;
        await pet.save();

        const container = await buildPetPanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('สัตว์เลี้ยง')
    .setDescription('ซื้อสัตว์เลี้ยง เปลี่ยนชื่อ และลูบหัวน้องเพื่อลุ้นเลขเด็ดเข้าใบหวย'),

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

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id, interaction.member);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาลงทะเบียนด้วย `/ตัวละคร` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildPetPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};