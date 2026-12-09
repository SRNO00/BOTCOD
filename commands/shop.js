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

const shopSelectedMap = new Map();

export async function buildShopPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const selectedItemId = shopSelectedMap.get(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  const activeChar = await getActiveCharacter(guildId, userId);
  const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  const balance = wallet?.balance || 0;

  const items = await ShopItem.find(isStaff ? { guildId } : { guildId, inShop: true });

  const listText = items.length
    ? items
        .map((it) => {
          const statusTag = !it.inShop ? ' *(ซ่อนจากหน้าร้าน)*' : '';
          return `• ${it.icon} **${it.name}** — ${currencyIcon} \`${it.buyPrice.toLocaleString()}\` ${currencyName}${statusTag}`;
        })
        .join('\n')
    : '*ยังไม่มีสินค้าวางจำหน่ายในร้านค้าขณะนี้*';

  let detailText = '';
  const selectedItem = items.find((it) => it._id.toString() === selectedItemId);
  if (selectedItem) {
    detailText =
      `\n\n📌 **รายละเอียดสินค้า:** ${selectedItem.icon} **${selectedItem.name}**\n` +
      `> ${selectedItem.description}\n` +
      `> ราคาซื้อ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${selectedItem.sellPrice.toLocaleString()}\` ${currencyName}`;
  } else {
    shopSelectedMap.delete(userId);
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🏪 ร้านค้าประจำเซิร์ฟเวอร์\n` +
          `🎭 ตัวละครที่กำลังซื้อ: **${activeChar.name}**\n` +
          `💰 เงินในกระเป๋าตัวละคร: ${currencyIcon} \`${balance.toLocaleString()}\` ${currencyName}\n\n` +
          `${listText}${detailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  if (items.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('shop_select_item')
      .setPlaceholder('เลือกสินค้าเพื่อดูรายละเอียดและสั่งซื้อ...')
      .addOptions(
        items.slice(0, 25).map((it) => ({
          label: `${it.icon || '📦'} ${it.name} (${it.buyPrice.toLocaleString()} ${currencyName})`.slice(0, 100),
          description: (it.description || 'ไม่มีคำอธิบาย').slice(0, 100),
          value: it._id.toString(),
          default: it._id.toString() === selectedItemId,
        }))
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(selectMenu));
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('shop_btn_refresh')
        .setLabel('🔄 รีเฟรชร้านค้า')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('shop_btn_buy')
        .setLabel('🛒 ซื้อสินค้าที่เลือก')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!selectedItem || !selectedItem.inShop)
    )
  );

  if (isStaff) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# 🛠️ จัดการร้านค้า (สตาฟ)`))
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('shop_staff_toggle')
            .setLabel('👁️ เปิด/ปิดวางขายชิ้นนี้')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(!selectedItem),
          new ButtonBuilder()
            .setCustomId('shop_staff_delete')
            .setLabel('🗑️ ลบไอเท็มออกจากระบบ')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(!selectedItem)
        )
      );
  }

  return container;
}

export async function handleShopInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId);

  if (interaction.isStringSelectMenu() && interaction.customId === 'shop_select_item') {
    shopSelectedMap.set(userId, interaction.values[0]);
    const container = await buildShopPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'shop_btn_refresh') {
      const container = await buildShopPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    const selectedId = shopSelectedMap.get(userId);
    if (!selectedId) {
      return interaction.reply({ content: '⚠️ กรุณาเลือกสินค้าในรายการก่อน', flags: [MessageFlags.Ephemeral] });
    }

    if (interaction.customId === 'shop_btn_buy') {
      const modal = new ModalBuilder()
        .setCustomId(`shop_modal_buy_${selectedId}`)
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

    if (interaction.customId === 'shop_staff_toggle') {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });
      const item = await ShopItem.findById(selectedId);
      if (item) {
        item.inShop = !item.inShop;
        await item.save();
      }
      const container = await buildShopPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'shop_staff_delete') {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });
      await ShopItem.findByIdAndDelete(selectedId);
      shopSelectedMap.delete(userId);
      const container = await buildShopPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('shop_modal_buy_')) {
    if (!activeChar) {
      return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/char` ก่อน', flags: [MessageFlags.Ephemeral] });
    }

    const itemId = interaction.customId.replace('shop_modal_buy_', '');
    const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
    if (isNaN(qty) || qty <= 0) {
      return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
    }

    const item = await ShopItem.findById(itemId);
    if (!item || !item.inShop) {
      return interaction.reply({ content: '❌ สินค้านี้ไม่มีวางจำหน่ายแล้ว', flags: [MessageFlags.Ephemeral] });
    }

    const totalCost = item.buyPrice * qty;
    const wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
    if (!wallet || wallet.balance < totalCost) {
      return interaction.reply({
        content: `❌ ยอดเงินของ **${activeChar.name}** ไม่เพียงพอ (ต้องใช้ \`${totalCost.toLocaleString()}\` ${currencyName} แต่มี \`${(wallet?.balance || 0).toLocaleString()}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    wallet.balance -= totalCost;
    await wallet.save();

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
      content: `🛒 ตัวละคร **${activeChar.name}** ซื้อ ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น สำเร็จ! (จ่ายไป \`${totalCost.toLocaleString()}\` ${currencyName} ${currencyIcon})`,
      flags: [MessageFlags.Ephemeral],
    });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('เปิดร้านค้าประจำเซิร์ฟเวอร์'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId || !config.playerRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังตั้งค่าระบบไม่ครบ กรุณาให้แอดมินพิมพ์ `/setup` ก่อน',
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
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาพิมพ์คำสั่ง **`/char`** เพื่อลงทะเบียนและรอสตาฟอนุมัติก่อนครับ',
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