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
import { processLuxuryPurchaseTax } from './payroll_tax.js';

const ITEMS_PER_PAGE = 10;
const shopSession = new Map();

function getShopState(userId) {
  if (!shopSession.has(userId)) shopSession.set(userId, { page: 0 });
  return shopSession.get(userId);
}

export async function buildShopPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getShopState(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const taxEnabled = config?.taxAndPayrollSettings?.taxEnabled !== false;
  const luxuryRate = config?.taxAndPayrollSettings?.luxuryTaxRate ?? 10;

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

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
        .map((it, idx) => {
          const stockText = it.stock === -1 ? 'ไม่จำกัด' : `เหลือ ${it.stock} ชิ้น`;
          const luxTag = it.isLuxury && taxEnabled ? ` 💎*(ภาษีฟุ่มเฟือย +${luxuryRate}%)*` : '';
          return `**${startIdx + idx + 1}.** ${it.icon} **${it.name}** — ราคา: ${currencyIcon} \`${it.buyPrice.toLocaleString()}\` ${currencyName} *(${stockText})*${luxTag}`;
        })
        .join('\n')
    : '*ขณะนี้ยังไม่มีสินค้าวางขายในร้านค้า*';

  const selectedItem = items.find((it) => it._id.toString() === state.selectedItemId);
  let detailText = '';
  if (selectedItem) {
    const stockDetail = selectedItem.stock === -1 ? 'ไม่จำกัดจำนวน' : `${selectedItem.stock} ชิ้น`;
    const luxNote =
      selectedItem.isLuxury && taxEnabled
        ? `\n> 💎 **สินค้าฟุ่มเฟือย:** คิดภาษีสินค้าฟุ่มเฟือยเพิ่ม \`${luxuryRate}%\` ตอนชำระเงิน`
        : '';
    detailText =
      `\n\n📌 **สินค้าที่เลือก:** ${selectedItem.icon} **${selectedItem.name}** (คงเหลือ: **${stockDetail}**)\n` +
      `> ${selectedItem.description}\n` +
      `> ราคาชิ้นละ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName}${luxNote}`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0x3b82f6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🏪 ร้านค้าประจำเมือง (หน้า ${state.page + 1}/${totalPages})\n` +
          `🎭 ตัวละคร: **${activeChar.name}** | ยอดเงินคงเหลือ: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n\n` +
          `${listText}${detailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  if (pageItems.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('shop_select_item')
      .setPlaceholder('เลือกสินค้าที่ต้องการดูรายละเอียดหรือซื้อ...')
      .addOptions(
        pageItems.map((it) => {
          const stockOpt = it.stock === -1 ? 'ไม่จำกัด' : `เหลือ ${it.stock}`;
          return {
            label: `${it.icon} ${it.name} — ${it.buyPrice.toLocaleString()} ${currencyName} (${stockOpt})`.slice(0, 100),
            description: it.description.slice(0, 100),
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
        .setCustomId('shop_btn_buy')
        .setLabel('🛒 ซื้อสินค้านี้')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('shop_btn_refresh')
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return container;
}

export async function handleShopInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getShopState(userId);
  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);

  if (!activeChar) {
    return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
  }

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
        return interaction.reply({ content: '⚠️ กรุณาเลือกสินค้าก่อนกดซื้อ', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item || !item.inShop || (item.stock !== -1 && item.stock <= 0)) {
        return interaction.reply({ content: '❌ สินค้านี้หมดสต็อกหรือถูกนำออกจากร้านแล้ว', flags: [MessageFlags.Ephemeral] });
      }

      const maxLabel = item.stock === -1 ? 'ระบุจำนวนชิ้นที่ต้องการซื้อ' : `ระบุจำนวนชิ้น (เหลือ ${item.stock} ชิ้น)`;
      const modal = new ModalBuilder()
        .setCustomId(`shop_modal:buy:${item._id}`)
        .setTitle(`🛒 ซื้อ: ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('buy_qty')
              .setLabel(maxLabel)
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('1')
              .setValue('1')
              .setRequired(true)
          )
        );

      return interaction.showModal(modal);
    }
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('shop_modal:buy:')) {
    const itemId = interaction.customId.replace('shop_modal:buy:', '');
    const qty = parseInt(interaction.fields.getTextInputValue('buy_qty'), 10);
    if (isNaN(qty) || qty <= 0) {
      return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
    }

    const item = await ShopItem.findById(itemId);
    if (!item || !item.inShop || (item.stock !== -1 && item.stock <= 0)) {
      return interaction.reply({ content: '❌ สินค้านี้หมดหรือปิดวางจำหน่ายแล้ว', flags: [MessageFlags.Ephemeral] });
    }

    if (item.stock !== -1 && qty > item.stock) {
      return interaction.reply({
        content: `❌ สินค้า **${item.name}** ในร้านมีเหลือเพียง \`${item.stock}\` ชิ้นเท่านั้น`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const config = await GuildConfig.findOne({ guildId });
    const currencyIcon = config?.currencyIcon || '🪙';
    const currencyName = config?.currencyName || 'เหรียญทอง';
    const taxEnabled = config?.taxAndPayrollSettings?.taxEnabled !== false;
    const luxuryRate = config?.taxAndPayrollSettings?.luxuryTaxRate ?? 10;
    const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

    const baseCost = item.buyPrice * qty;
    const estimatedLuxuryTax =
      item.isLuxury && taxEnabled && !isStaff ? Math.floor((baseCost * luxuryRate) / 100) : 0;
    const grandTotalCost = baseCost + estimatedLuxuryTax;

    const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
    if (!wallet || wallet.balance < grandTotalCost) {
      return interaction.reply({
        content:
          `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ราคาสินค้า \`${baseCost.toLocaleString()}\`` +
          (estimatedLuxuryTax > 0 ? ` + ภาษีสินค้าฟุ่มเฟือย \`${estimatedLuxuryTax.toLocaleString()}\`` : '') +
          ` = ต้องใช้ \`${grandTotalCost.toLocaleString()}\` ${currencyName} แต่มี \`${(wallet?.balance || 0).toLocaleString()}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // 1. คำนวณและส่งภาษีสินค้าฟุ่มเฟือย (ถ้ามี) + หักเงินผู้ซื้อ
    let actualTax = 0;
    if (item.isLuxury && taxEnabled) {
      const taxRes = await processLuxuryPurchaseTax(
        interaction.client,
        guildId,
        activeChar,
        userId,
        `${item.name} x${qty}`,
        baseCost
      );
      actualTax = taxRes.taxAmount;
    }

    wallet.balance -= baseCost + actualTax;
    await wallet.save();

    // 2. หักสต็อกสินค้าในร้าน (ถ้าไม่ได้ตั้งเป็น -1 ไม่จำกัด)
    let soldOutNote = '';
    if (item.stock !== -1) {
      item.stock = Math.max(0, item.stock - qty);
      if (item.stock === 0) {
        item.inShop = false;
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

    const taxMsg =
      actualTax > 0
        ? ` *(รวมภาษีสินค้าฟุ่มเฟือย ${currencyIcon} \`${actualTax.toLocaleString()}\` ${currencyName})*`
        : '';

    return interaction.reply({
      content: `✅ **${activeChar.name}** ซื้อ ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น เรียบร้อยแล้ว (จ่ายสุทธิ ${currencyIcon} \`${(baseCost + actualTax).toLocaleString()}\` ${currencyName}${taxMsg})${soldOutNote}`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('ร้านค้า')
    .setDescription('เปิดร้านค้าประจำเมืองเพื่อเลือกซื้อไอเท็มเข้ากระเป๋า'),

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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานร้านค้าได้`,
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

    const container = await buildShopPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};