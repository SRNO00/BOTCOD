import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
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

const bagState = new Map();

function getState(userId) {
  if (!bagState.has(userId)) bagState.set(userId, {});
  return bagState.get(userId);
}

export async function buildBagPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  const activeChar = await getActiveCharacter(guildId, userId);

  let inv = await PlayerInventory.findOne({ characterId: activeChar._id, guildId }).populate('items.itemId');
  if (!inv) {
    inv = await PlayerInventory.create({
      characterId: activeChar._id,
      userId,
      guildId,
      items: [],
    });
  }

  const validItems = inv.items.filter((entry) => entry.itemId && entry.quantity > 0);
  if (validItems.length !== inv.items.length) {
    inv.items = validItems.map((e) => ({ itemId: e.itemId._id, quantity: e.quantity }));
    await inv.save();
  }

  const itemListText = validItems.length
    ? validItems
        .map((entry) => `• ${entry.itemId.icon} **${entry.itemId.name}** × \`${entry.quantity}\``)
        .join('\n')
    : '*ไม่มีไอเท็มในกระเป๋าของตัวละครนี้*';

  let selectedDetailText = '';
  const selectedEntry = validItems.find((e) => e.itemId._id.toString() === state.selectedItemId);
  if (selectedEntry) {
    const item = selectedEntry.itemId;
    selectedDetailText =
      `\n\n📌 **กำลังเลือก:** ${item.icon} **${item.name}** (มี \`${selectedEntry.quantity}\` ชิ้น)\n` +
      `> ${item.description}\n` +
      `> ราคาขายคืน: ${item.sellPrice > 0 ? `${currencyIcon} \`${item.sellPrice.toLocaleString()}\` ${currencyName}/ชิ้น` : 'ไม่สามารถขายได้'}`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(isStaff ? 0xf59e0b : 0x10b981)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🎒 กระเป๋าไอเท็มของตัวละคร: ${activeChar.name}\n` +
          `-# ผู้เล่น: ${interaction.member.displayName}\n\n` +
          `${itemListText}${selectedDetailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  if (validItems.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('bag_select_item')
      .setPlaceholder('เลือกไอเท็มในกระเป๋าเพื่อดูรายละเอียด / ใช้งาน...')
      .addOptions(
        validItems.slice(0, 25).map((entry) => ({
          label: `${entry.itemId.icon || '📦'} ${entry.itemId.name} (x${entry.quantity})`.slice(0, 100),
          description: (entry.itemId.description || 'ไม่มีคำอธิบาย').slice(0, 100),
          value: entry.itemId._id.toString(),
          default: entry.itemId._id.toString() === state.selectedItemId,
        }))
      );

    container.addActionRowComponents(new ActionRowBuilder().addComponents(selectMenu));
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId('bag_select_target')
        .setPlaceholder('เลือกผู้เล่นเป้าหมาย (จะส่งเข้าตัวละครที่อีกฝ่ายกำลังเล่นอยู่)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('bag_btn_refresh')
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('bag_btn_use')
        .setLabel('✨ ใช้ไอเท็ม')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedEntry),
      new ButtonBuilder()
        .setCustomId('bag_btn_transfer')
        .setLabel('🤝 โอนไอเท็ม')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!selectedEntry),
      new ButtonBuilder()
        .setCustomId('bag_btn_sell')
        .setLabel('💰 ขายไอเท็ม')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!selectedEntry || selectedEntry.itemId.sellPrice <= 0),
      new ButtonBuilder()
        .setCustomId('bag_btn_drop')
        .setLabel('🗑️ ทิ้งไอเท็ม')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedEntry)
    )
  );

  if (isStaff) {
    container
      .addSeparatorComponents(
        new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
      )
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# 🛠️ แผงจัดการไอเท็มสำหรับสตาฟ`))
      .addActionRowComponents(
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('bag_staff_create')
            .setLabel('🆕 สร้างไอเท็มใหม่')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId('bag_staff_give')
            .setLabel('🎁 เสกไอเท็มให้ผู้เล่น')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('bag_staff_remove')
            .setLabel('✂️ ลบไอเท็มผู้เล่น')
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId('bag_staff_view_all')
            .setLabel('📜 ดูกระเป๋าทุกตัวละคร')
            .setStyle(ButtonStyle.Secondary)
        )
      );
  }

  return container;
}

export async function handleBagInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);
  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId);

  if (interaction.isStringSelectMenu() && interaction.customId === 'bag_select_item') {
    state.selectedItemId = interaction.values[0];
    const container = await buildBagPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isUserSelectMenu() && interaction.customId === 'bag_select_target') {
    state.targetUserId = interaction.values[0];
    return interaction.deferUpdate();
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('bag_staff_pick_')) {
    if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });
    const [, , , mode, targetUserId] = interaction.customId.split('_');
    const itemId = interaction.values[0];

    const modal = new ModalBuilder()
      .setCustomId(`bag_modal_staff_${mode}_${targetUserId}_${itemId}`)
      .setTitle(mode === 'give' ? '🎁 ระบุจำนวนไอเท็มที่จะเสก' : '✂️ ระบุจำนวนไอเท็มที่จะลบ')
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

  if (interaction.isButton()) {
    if (interaction.customId === 'bag_btn_refresh') {
      const container = await buildBagPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (['bag_btn_use', 'bag_btn_transfer', 'bag_btn_sell', 'bag_btn_drop'].includes(interaction.customId)) {
      if (!activeChar) {
        return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/char` และรอสตาฟอนุมัติก่อน', flags: [MessageFlags.Ephemeral] });
      }
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในกระเป๋าก่อน', flags: [MessageFlags.Ephemeral] });
      }
      if (interaction.customId === 'bag_btn_transfer' && !state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องด้านบนก่อนกดโอน', flags: [MessageFlags.Ephemeral] });
      }

      const actionMap = {
        bag_btn_use: { key: 'use', title: '✨ ใช้ไอเท็ม' },
        bag_btn_transfer: { key: 'transfer', title: '🤝 โอนไอเท็มให้ตัวละครอื่น' },
        bag_btn_sell: { key: 'sell', title: '💰 ขายไอเท็มคืนร้านค้า' },
        bag_btn_drop: { key: 'drop', title: '🗑️ ทิ้งไอเท็ม' },
      };
      const info = actionMap[interaction.customId];

      const modal = new ModalBuilder()
        .setCustomId(`bag_modal_${info.key}_${state.selectedItemId}`)
        .setTitle(info.title)
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('qty_input')
              .setLabel('ระบุจำนวนชิ้น (ตัวเลขเท่านั้น)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'bag_staff_create') {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });

      const modal = new ModalBuilder()
        .setCustomId('bag_modal_create_item')
        .setTitle('🆕 สร้างไอเท็มใหม่เข้าระบบ')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม (เช่น ยาฟื้นฟู, ดาบเหล็ก)')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_icon')
              .setLabel('อิโมจิไอเท็ม (เว้นว่างได้ ค่าเริ่มต้น 📦)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('🧪')
              .setRequired(false)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_desc')
              .setLabel('คำอธิบาย / คุณสมบัติไอเท็ม')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_buy_price')
              .setLabel('ราคาซื้อในร้านค้า (ใส่ 0 หากไม่วางขาย)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('100')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_sell_price')
              .setLabel('ราคาขายคืนจากกระเป๋า (ใส่ 0 หากขายไม่ได้)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('50')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (['bag_staff_give', 'bag_staff_remove'].includes(interaction.customId)) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({
          content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const mode = interaction.customId === 'bag_staff_give' ? 'give' : 'remove';
      const allItems = await ShopItem.find({ guildId });
      if (!allItems.length) {
        return interaction.reply({ content: '⚠️ ยังไม่มีไอเท็มในระบบ กรุณากดปุ่ม **🆕 สร้างไอเท็มใหม่** ก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const select = new StringSelectMenuBuilder()
        .setCustomId(`bag_staff_pick_${mode}_${state.targetUserId}`)
        .setPlaceholder('เลือกไอเท็มที่ต้องการดำเนินการ...')
        .addOptions(
          allItems.slice(0, 25).map((item) => ({
            label: `${item.icon || '📦'} ${item.name}`.slice(0, 100),
            description: `ซื้อ: ${item.buyPrice} | ขาย: ${item.sellPrice}`,
            value: item._id.toString(),
          }))
        );

      return interaction.reply({
        content: `เลือกไอเท็มที่ต้องการ${mode === 'give' ? 'เสกให้' : 'ลบออกจาก'}ตัวละคร **${targetChar.name}** (<@${state.targetUserId}>):`,
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'bag_staff_view_all') {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });

      const allInvs = await PlayerInventory.find({ guildId })
        .populate('items.itemId')
        .populate('characterId');

      const lines = [];
      for (const inv of allInvs) {
        if (!inv.characterId) continue;
        const valid = inv.items.filter((e) => e.itemId && e.quantity > 0);
        if (valid.length > 0) {
          const summary = valid.map((e) => `${e.itemId.icon}${e.itemId.name}×${e.quantity}`).join(', ');
          lines.push(`• **${inv.characterId.name}** (<@${inv.userId}>): ${summary}`);
        }
      }

      return interaction.reply({
        content: lines.length
          ? `📜 **รายการไอเท็มในกระเป๋าทุกตัวละคร (${lines.length} ตัว)**\n${lines.join('\n')}`
          : 'ยังไม่มีตัวละครใดมีไอเท็มในกระเป๋า',
        flags: [MessageFlags.Ephemeral],
      });
    }
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId === 'bag_modal_create_item') {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });

      const name = interaction.fields.getTextInputValue('item_name').trim();
      const icon = interaction.fields.getTextInputValue('item_icon').trim() || '📦';
      const description = interaction.fields.getTextInputValue('item_desc').trim();
      const buyPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_buy_price'), 10) || 0);
      const sellPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_sell_price'), 10) || 0);

      const newItem = await ShopItem.create({
        guildId,
        name,
        icon,
        description,
        buyPrice,
        sellPrice,
        inShop: buyPrice > 0,
      });

      return interaction.reply({
        content:
          `✅ สร้างไอเท็มใหม่เรียบร้อยแล้ว!\n` +
          `${newItem.icon} **${newItem.name}**\n` +
          `> ${newItem.description}\n` +
          `> ราคาขายหน้าร้าน: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคารับซื้อคืน: \`${sellPrice.toLocaleString()}\` ${currencyName}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId.startsWith('bag_modal_staff_')) {
      if (!isStaff) return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });

      const [, , , mode, targetUserId, itemId] = interaction.customId.split('_');
      const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
      if (isNaN(qty) || qty <= 0) {
        return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      }

      const targetChar = await getActiveCharacter(guildId, targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const item = await ShopItem.findById(itemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้ในระบบ', flags: [MessageFlags.Ephemeral] });

      let targetInv = await PlayerInventory.findOne({ characterId: targetChar._id, guildId });
      if (!targetInv) {
        targetInv = await PlayerInventory.create({
          characterId: targetChar._id,
          userId: targetUserId,
          guildId,
          items: [],
        });
      }

      const existingIdx = targetInv.items.findIndex((e) => e.itemId.toString() === itemId);

      if (mode === 'give') {
        if (existingIdx >= 0) targetInv.items[existingIdx].quantity += qty;
        else targetInv.items.push({ itemId, quantity: qty });
        await targetInv.save();

        return interaction.reply({
          content: `🎁 เสก ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น ให้แก่ตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว`,
          flags: [MessageFlags.Ephemeral],
        });
      } else {
        if (existingIdx < 0) {
          return interaction.reply({ content: `⚠️ ตัวละคร **${targetChar.name}** ไม่มีไอเท็มนี้ในกระเป๋า`, flags: [MessageFlags.Ephemeral] });
        }
        targetInv.items[existingIdx].quantity -= qty;
        if (targetInv.items[existingIdx].quantity <= 0) {
          targetInv.items.splice(existingIdx, 1);
        }
        await targetInv.save();

        return interaction.reply({
          content: `✂️ ลบ ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น ออกจากกระเป๋าของ **${targetChar.name}** เรียบร้อยแล้ว`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }

    if (interaction.customId.startsWith('bag_modal_')) {
      if (!activeChar) {
        return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/char` ก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const [, , action, itemId] = interaction.customId.split('_');
      const qty = parseInt(interaction.fields.getTextInputValue('qty_input'), 10);
      if (isNaN(qty) || qty <= 0) {
        return interaction.reply({ content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      }

      const inv = await PlayerInventory.findOne({ characterId: activeChar._id, guildId }).populate('items.itemId');
      const entryIdx = inv?.items.findIndex((e) => e.itemId && e.itemId._id.toString() === itemId) ?? -1;

      if (entryIdx < 0 || inv.items[entryIdx].quantity < qty) {
        return interaction.reply({ content: '❌ จำนวนไอเท็มในกระเป๋าไม่เพียงพอ', flags: [MessageFlags.Ephemeral] });
      }

      const item = inv.items[entryIdx].itemId;

      if (action === 'use') {
        inv.items[entryIdx].quantity -= qty;
        if (inv.items[entryIdx].quantity <= 0) inv.items.splice(entryIdx, 1);
        await inv.save();

        return interaction.reply({
          content: `✨ **${activeChar.name}** (<@${userId}>) ได้ใช้ไอเท็ม ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น!\n> *${item.description}*`,
        });
      }

      if (action === 'drop') {
        inv.items[entryIdx].quantity -= qty;
        if (inv.items[entryIdx].quantity <= 0) inv.items.splice(entryIdx, 1);
        await inv.save();

        return interaction.reply({
          content: `🗑️ **${activeChar.name}** ทิ้ง ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น เรียบร้อยแล้ว`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (action === 'sell') {
        if (item.sellPrice <= 0) {
          return interaction.reply({ content: '❌ ไอเท็มชิ้นนี้ไม่สามารถขายได้', flags: [MessageFlags.Ephemeral] });
        }

        const totalEarned = item.sellPrice * qty;
        inv.items[entryIdx].quantity -= qty;
        if (inv.items[entryIdx].quantity <= 0) inv.items.splice(entryIdx, 1);
        await inv.save();

        await CharacterWallet.findOneAndUpdate(
          { characterId: activeChar._id, guildId },
          { $inc: { balance: totalEarned }, $setOnInsert: { userId } },
          { upsert: true }
        );

        return interaction.reply({
          content: `💰 **${activeChar.name}** ขาย ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น ได้รับเงิน **${totalEarned.toLocaleString()}** ${currencyName} ${currencyIcon}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (action === 'transfer') {
        const targetUserId = state.targetUserId;
        if (!targetUserId) {
          return interaction.reply({ content: '❌ กรุณาเลือกผู้รับโอน', flags: [MessageFlags.Ephemeral] });
        }

        const targetChar = await getActiveCharacter(guildId, targetUserId);
        if (!targetChar) {
          return interaction.reply({ content: `❌ <@${targetUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`, flags: [MessageFlags.Ephemeral] });
        }
        if (targetChar._id.toString() === activeChar._id.toString()) {
          return interaction.reply({ content: '❌ ไม่สามารถโอนไอเท็มให้ตัวละครเดียวกันได้', flags: [MessageFlags.Ephemeral] });
        }

        inv.items[entryIdx].quantity -= qty;
        if (inv.items[entryIdx].quantity <= 0) inv.items.splice(entryIdx, 1);
        await inv.save();

        let targetInv = await PlayerInventory.findOne({ characterId: targetChar._id, guildId });
        if (!targetInv) {
          targetInv = await PlayerInventory.create({
            characterId: targetChar._id,
            userId: targetUserId,
            guildId,
            items: [],
          });
        }

        const targetIdx = targetInv.items.findIndex((e) => e.itemId.toString() === itemId);
        if (targetIdx >= 0) targetInv.items[targetIdx].quantity += qty;
        else targetInv.items.push({ itemId, quantity: qty });
        await targetInv.save();

        return interaction.reply({
          content: `🤝 **${activeChar.name}** (<@${userId}>) ได้ส่งมอบ ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น ให้แก่ **${targetChar.name}** (<@${targetUserId}>)`,
        });
      }
    }
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('bag')
    .setDescription('เปิดกระเป๋าไอเท็มของตัวละครปัจจุบัน'),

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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานกระเป๋าได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาพิมพ์คำสั่ง **`/char`** เพื่อลงทะเบียนและรอสตาฟอนุมัติก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildBagPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};