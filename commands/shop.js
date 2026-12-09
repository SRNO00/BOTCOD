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
import ShopItem from '../models/ShopItem.js';
import PlayerInventory from '../models/PlayerInventory.js';
import { getActiveCharacter } from './char.js';

const ITEMS_PER_PAGE = 10;
const shopState = new Map();

function getState(userId) {
  if (!shopState.has(userId)) shopState.set(userId, { page: 0 });
  return shopState.get(userId);
}

export async function buildShopPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

// เปลี่ยนจาก getActiveCharacter(guildId, userId) เป็น:
const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  // แสดงเฉพาะสินค้าที่เปิดขาย และ (ไม่จำกัดจำนวน หรือ มีคงเหลือมากกว่า 0)
  const items = await ShopItem.find({
    guildId,
    inShop: true,
    $or: [{ stock: -1 }, { stock: { $gt: 0 } }],
  });

  const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  const startIdx = state.page * ITEMS_PER_PAGE;
  const pageItems = items.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const listText = pageItems.length
    ? pageItems
        .map((it, i) => {
          const stockText = it.stock === -1 ? 'ไม่จำกัด' : `เหลือ \`${it.stock}\` ชิ้น`;
          return `**${startIdx + i + 1}.** ${it.icon} **${it.name}** — ${currencyIcon} \`${it.buyPrice.toLocaleString()}\` ${currencyName} *(${stockText})*`;
        })
        .join('\n')
    : '*ยังไม่มีสินค้าวางจำหน่ายในร้านค้าขณะนี้*';

  let detailText = '';
  const selectedItem = items.find((it) => it._id.toString() === state.selectedItemId);
  if (selectedItem) {
    const stockDetail = selectedItem.stock === -1 ? 'ไม่จำกัดจำนวน' : `คงเหลือในร้าน \`${selectedItem.stock}\` ชิ้น`;
    detailText =
      `\n\n📌 **รายละเอียดสินค้า:** ${selectedItem.icon} **${selectedItem.name}**\n` +
      `> ${selectedItem.description}\n` +
      `> ราคาซื้อ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${selectedItem.sellPrice.toLocaleString()}\` ${currencyName}\n` +
      `> สถานะสินค้า: ${stockDetail}`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🏪 ร้านค้าประจำเซิร์ฟเวอร์ (หน้า ${state.page + 1}/${totalPages})\n` +
          `🎭 ตัวละครที่กำลังซื้อ: **${activeChar.name}** | เงินคงเหลือ: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n\n` +
          `${listText}${detailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  if (pageItems.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('shop_select_item')
      .setPlaceholder('เลือกสินค้าในหน้านี้เพื่อดูรายละเอียดและสั่งซื้อ...')
      .addOptions(
        pageItems.map((it) => {
          const stockTag = it.stock === -1 ? 'ไม่จำกัด' : `เหลือ ${it.stock}`;
          return {
            label: `${it.icon || '📦'} ${it.name} (${it.buyPrice.toLocaleString()} ${currencyName} | ${stockTag})`.slice(0, 100),
            description: (it.description || 'ไม่มีคำอธิบาย').slice(0, 100),
            value: it._id.toString(),
            default: it._id.toString() === state.selectedItemId,
          };
        })
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(selectMenu));
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('shop_page_prev')
        .setLabel('◀️ ก่อนหน้า')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page <= 0),
      new ButtonBuilder()
        .setCustomId('shop_page_next')
        .setLabel('ถัดไป ▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page >= totalPages - 1),
      new ButtonBuilder()
        .setCustomId('shop_btn_refresh')
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('shop_btn_buy')
        .setLabel('🛒 ซื้อสินค้าที่เลือก')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!selectedItem)
    )
  );

  return container;
}

export async function handleShopInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId);

  if (interaction.isStringSelectMenu() && interaction.customId === 'shop_select_item') {
    state.selectedItemId = interaction.values[0];
    const container = await buildShopPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'shop_page_prev') {
      state.page = Math.max(0, state.page - 1);
      const container = await buildShopPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'shop_page_next') {
      state.page += 1;
      const container = await buildShopPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'shop_btn_refresh') {
      const container = await buildShopPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'shop_btn_buy') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกสินค้าในรายการก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`shop_modal:buy:${state.selectedItemId}`)
        .setTitle('🛒 ระบุจำนวนสินค้าที่ต้องการซื้อ')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('qty_input')
              .setLabel('จำนวนชิ้น (ตัวเลขเท่านั้น)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('shop_modal:')) {
    if (!activeChar) {
      return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
    }

    const [, , itemId] = interaction.customId.split(':');
    const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
    if (isNaN(qty) || qty <= 0) {
      return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
    }

    const item = await ShopItem.findById(itemId);
    if (!item || !item.inShop || (item.stock !== -1 && item.stock <= 0)) {
      return interaction.reply({ content: '❌ สินค้านี้หมดหรือปิดวางจำหน่ายแล้ว', flags: [MessageFlags.Ephemeral] });
    }

    // เช็กจำนวนสินค้าในร้านว่าพอให้ซื้อไหม
    if (item.stock !== -1 && qty > item.stock) {
      return interaction.reply({
        content: `❌ สินค้า **${item.name}** ในร้านมีเหลือเพียง \`${item.stock}\` ชิ้นเท่านั้น`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const totalCost = item.buyPrice * qty;
    const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
    if (!wallet || wallet.balance < totalCost) {
      return interaction.reply({
        content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ต้องใช้ \`${totalCost.toLocaleString()}\` ${currencyName} แต่มี \`${(wallet?.balance || 0).toLocaleString()}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // 1. หักเงินผู้ซื้อ
    wallet.balance -= totalCost;
    await wallet.save();

    // 2. หักสต็อกสินค้าในร้าน (ถ้าไม่ได้ตั้งเป็น -1 ไม่จำกัด)
    let soldOutNote = '';
    if (item.stock !== -1) {
      item.stock = Math.max(0, item.stock - qty);
      if (item.stock === 0) {
        item.inShop = false; // ขายครบจำนวนแล้ว ซ่อนจากหน้าร้านอัตโนมัติ (แต่ยังอยู่ในรายการไอเท็มของสตาฟ)
        soldOutNote = '\n*(สินค้าชิ้นนี้ถูกซื้อจนหมดสต็อกและนำออกจากหน้าร้านแล้ว)*';
      }
      await item.save();
    }

    // 3. เพิ่มไอเท็มเข้ากระเป๋าตัวละคร
    let inv = await PlayerInventory.findOne({ characterId: activeChar._id, guildId });
    if (!inv) {
      inv = await PlayerInventory.create({
        characterId: activeChar._id,
        userId,
        guildId,
        items: [],
      });
    }

    const existingIdx = inv.items.findIndex((e) => e.itemId.toString() === itemId);
    if (existingIdx >= 0) inv.items[existingIdx].quantity += qty;
    else inv.items.push({ itemId, quantity: qty });
    await inv.save();

    return interaction.reply({
      content: `🛒 ตัวละคร **${activeChar.name}** ซื้อ ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น สำเร็จ! (จ่ายไป \`${totalCost.toLocaleString()}\` ${currencyName} ${currencyIcon})${soldOutNote}`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('ร้านค้า')
    .setDescription('เปิดร้านค้าประจำเซิร์ฟเวอร์'),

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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่เข้าร้านค้าได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาพิมพ์คำสั่ง **`/ตัวละคร`** เพื่อลงทะเบียนและรอสตาฟอนุมัติก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildShopPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};