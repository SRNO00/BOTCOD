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
import PlayerInventory from '../models/PlayerInventory.js';
import { getActiveCharacter } from './char.js';

const ITEMS_PER_PAGE = 10;
const bagState = new Map();

function getState(userId) {
  if (!bagState.has(userId)) bagState.set(userId, { page: 0 });
  return bagState.get(userId);
}

export async function buildBagPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);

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

  const totalPages = Math.max(1, Math.ceil(validItems.length / ITEMS_PER_PAGE));
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  const startIdx = state.page * ITEMS_PER_PAGE;
  const pageItems = validItems.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const itemListText = pageItems.length
    ? pageItems
        .map((entry, i) => `**${startIdx + i + 1}.** ${entry.itemId.icon} **${entry.itemId.name}** × \`${entry.quantity}\``)
        .join('\n')
    : '*ไม่มีไอเท็มในกระเป๋าของตัวละครนี้*';

  let selectedDetailText = '';
  const selectedEntry = validItems.find((e) => e.itemId._id.toString() === state.selectedItemId);
  if (selectedEntry) {
    const item = selectedEntry.itemId;
    const bonusList = [];
    if (item.hpBonus) bonusList.push(`HP ${item.hpBonus > 0 ? `+${item.hpBonus}` : item.hpBonus}`);
    if (item.mpBonus) bonusList.push(`MP ${item.mpBonus > 0 ? `+${item.mpBonus}` : item.mpBonus}`);
    const bonusLine = bonusList.length ? `\n> ผลเมื่อใช้งาน: **${bonusList.join(' / ')}**` : '';

    selectedDetailText =
      `\n\n📌 **กำลังเลือก:** ${item.icon} **${item.name}** (มี \`${selectedEntry.quantity}\` ชิ้น)\n` +
      `> ${item.description}${bonusLine}\n` +
      `> ราคาขายคืน: ${item.sellPrice > 0 ? `${currencyIcon} \`${item.sellPrice.toLocaleString()}\` ${currencyName}/ชิ้น` : 'ไม่สามารถขายได้'}`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0x10b981)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🎒 กระเป๋าไอเท็มของตัวละคร: ${activeChar.name}\n` +
          `-# ผู้เล่น: ${interaction.member.displayName} | หน้า ${state.page + 1}/${totalPages} (ทั้งหมด ${validItems.length} รายการ)\n\n` +
          `${itemListText}${selectedDetailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  if (pageItems.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('bag_select_item')
      .setPlaceholder('เลือกไอเท็มในหน้านี้เพื่อดูรายละเอียด / ใช้งาน...')
      .addOptions(
        pageItems.map((entry) => ({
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
        .setPlaceholder('เลือกผู้เล่นเป้าหมายที่ต้องการโอนไอเท็มให้...')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('bag_page_prev')
        .setLabel('◀️ ก่อนหน้า')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page <= 0),
      new ButtonBuilder()
        .setCustomId('bag_page_next')
        .setLabel('ถัดไป ▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page >= totalPages - 1),
      new ButtonBuilder()
        .setCustomId('bag_btn_refresh')
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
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

  return container;
}

export async function handleBagInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);
  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const activeChar = await getActiveCharacter(guildId, userId, interaction.member);

  if (interaction.isStringSelectMenu() && interaction.customId === 'bag_select_item') {
    state.selectedItemId = interaction.values[0];
    const container = await buildBagPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  if (interaction.isUserSelectMenu() && interaction.customId === 'bag_select_target') {
    state.targetUserId = interaction.values[0];
    return interaction.deferUpdate();
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'bag_page_prev') {
      state.page = Math.max(0, state.page - 1);
      const container = await buildBagPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'bag_page_next') {
      state.page += 1;
      const container = await buildBagPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'bag_btn_refresh') {
      const container = await buildBagPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (['bag_btn_use', 'bag_btn_transfer', 'bag_btn_sell', 'bag_btn_drop'].includes(interaction.customId)) {
      if (!activeChar) {
        return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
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
        .setCustomId(`bag_modal:${info.key}:${state.selectedItemId}`)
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
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('bag_modal:')) {
    if (!activeChar) {
      return interaction.reply({ content: '⚠️ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
    }

    const [, action, itemId] = interaction.customId.split(':');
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

      const hpGain = (item.hpBonus || 0) * qty;
      const mpGain = (item.mpBonus || 0) * qty;
      let statNote = '';

      if (hpGain !== 0 || mpGain !== 0) {
        activeChar.hp = (activeChar.hp ?? 100) + hpGain;
        activeChar.mp = (activeChar.mp ?? 50) + mpGain;
        await activeChar.save();

        const parts = [];
        if (hpGain !== 0) parts.push(`❤️ HP ${hpGain > 0 ? `+${hpGain}` : hpGain} (รวม \`${activeChar.hp}\`)`);
        if (mpGain !== 0) parts.push(`💧 MP ${mpGain > 0 ? `+${mpGain}` : mpGain} (รวม \`${activeChar.mp}\`)`);
        statNote = `\n📈 **สเตตัสเปลี่ยนแปลง:** ${parts.join(' | ')}`;
      }

      return interaction.reply({
        content: `✨ **${activeChar.name}** (<@${userId}>) ได้ใช้ไอเท็ม ${item.icon} **${item.name}** จำนวน **${qty}** ชิ้น!\n> *${item.description}*${statNote}`,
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

      const targetMember = await interaction.guild.members.fetch(targetUserId).catch(() => null);
      const targetChar = await getActiveCharacter(guildId, targetUserId, targetMember);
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

export default {
  data: new SlashCommandBuilder()
    .setName('กระเป๋า')
    .setDescription('เปิดกระเป๋าไอเท็มของตัวละครปัจจุบัน'),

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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานกระเป๋าได้`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    const activeChar = await getActiveCharacter(interaction.guild.id, interaction.user.id, interaction.member);
    if (!activeChar) {
      return interaction.reply({
        content: '⚠️ คุณยังไม่มีตัวละครที่ผ่านการอนุมัติ กรุณาพิมพ์คำสั่ง **`/ตัวละคร`** เพื่อลงทะเบียนและรอสตาฟอนุมัติก่อน',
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