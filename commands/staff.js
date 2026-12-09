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
import Character from '../models/Character.js';
import CharacterWallet from '../models/CharacterWallet.js';
import ShopItem from '../models/ShopItem.js';
import PlayerInventory from '../models/PlayerInventory.js';
import { getActiveCharacter } from './char.js';

const ITEMS_PER_PAGE = 10;
const staffState = new Map();

function getState(userId) {
  if (!staffState.has(userId)) staffState.set(userId, { page: 0 });
  return staffState.get(userId);
}

export async function buildStaffPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const items = await ShopItem.find({ guildId });
  const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  const startIdx = state.page * ITEMS_PER_PAGE;
  const pageItems = items.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const itemListText = pageItems.length
    ? pageItems
        .map((it, i) => {
          const status = it.inShop ? '🟢 วางขาย' : '🔴 ซ่อน';
          return `**${startIdx + i + 1}.** ${it.icon} **${it.name}** [${status}] — ซื้อ: \`${it.buyPrice.toLocaleString()}\` | ขาย: \`${it.sellPrice.toLocaleString()}\``;
        })
        .join('\n')
    : '*ยังไม่มีไอเท็มในระบบ กดปุ่ม **🆕 สร้างไอเท็มใหม่** เพื่อเริ่มต้น*';

  const selectedItem = items.find((it) => it._id.toString() === state.selectedItemId);
  let detailText = '';
  if (selectedItem) {
    detailText =
      `\n\n📌 **ไอเท็มที่เลือก:** ${selectedItem.icon} **${selectedItem.name}** (${selectedItem.inShop ? 'วางขายหน้าร้าน' : 'ซ่อนจากร้าน'})\n` +
      `> ${selectedItem.description}\n` +
      `> ราคาซื้อ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${selectedItem.sellPrice.toLocaleString()}\` ${currencyName}`;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🛠️ แผงควบคุมสตาฟ (รวมทุกคำสั่ง)\n` +
          `📦 รายการไอเท็มในระบบ (หน้า ${state.page + 1}/${totalPages} | ทั้งหมด ${items.length} ชิ้น)\n\n` +
          `${itemListText}${detailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  // 1. Dropdown เลือกผู้เล่นเป้าหมาย
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId('staff_select_target')
        .setPlaceholder('1️⃣ เลือกผู้เล่นเป้าหมาย (สำหรับเพิ่ม/ลบเงิน หรือเสก/ลบไอเท็ม)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 2. Dropdown เลือกไอเท็มในหน้านี้
  if (pageItems.length > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('staff_select_item')
          .setPlaceholder('2️⃣ เลือกไอเท็มในหน้านี้ (สำหรับแก้ราคา / เปิด-ปิดขาย / เสกให้ผู้เล่น)')
          .addOptions(
            pageItems.map((it) => ({
              label: `${it.icon || '📦'} ${it.name} (ซื้อ: ${it.buyPrice} | ขาย: ${it.sellPrice})`.slice(0, 100),
              description: (it.description || 'ไม่มีคำอธิบาย').slice(0, 100),
              value: it._id.toString(),
              default: it._id.toString() === state.selectedItemId,
            }))
          )
      )
    );
  }

  // 3. แถวเปลี่ยนหน้ารายการไอเท็ม + รีเฟรช
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_page_prev')
        .setLabel('◀️ ไอเท็มก่อนหน้า')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page <= 0),
      new ButtonBuilder()
        .setCustomId('staff_page_next')
        .setLabel('ถัดไป ▶️')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.page >= totalPages - 1),
      new ButtonBuilder()
        .setCustomId('staff_btn_refresh')
        .setLabel('🔄 รีเฟรช')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  // 4. แถวจัดการการเงิน
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_money_view_all')
        .setLabel('📜 ดูเงินทุกตัวละคร')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_money_add')
        .setLabel('➕ เพิ่มเงิน')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_money_remove')
        .setLabel('➖ ลบเงิน')
        .setStyle(ButtonStyle.Danger)
    )
  );

  // 5. แถวจัดการไอเท็มและร้านค้า (เพิ่มปุ่มแก้ไขราคา/ข้อมูลไอเท็มแล้ว)
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_item_create')
        .setLabel('🆕 สร้างไอเท็มใหม่')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_item_edit')
        .setLabel('✏️ แก้ราคา/ข้อมูลไอเท็ม')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_item_toggle')
        .setLabel('👁️ เปิด/ปิดวางขาย')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_item_delete')
        .setLabel('🗑️ ลบไอเท็มถาวร')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedItem)
    )
  );

  // 6. แถวจัดการกระเป๋าผู้เล่นและทะเบียนตัวละคร
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_inv_give')
        .setLabel('🎁 เสกไอเท็มให้ผู้เล่น')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_inv_remove')
        .setLabel('✂️ ลบไอเท็มผู้เล่น')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_inv_view_all')
        .setLabel('🎒 ดูกระเป๋าทุกคน')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('staff_char_view_all')
        .setLabel('🎭 ดูตัวละครทุกคน')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return container;
}

export async function handleStaffInteraction(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const state = getState(userId);
  const config = await GuildConfig.findOne({ guildId });
  const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);

  if (!isStaff) {
    return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้นที่ใช้งานเมนูนี้ได้', flags: [MessageFlags.Ephemeral] });
  }

  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  // เลือกผู้เล่นเป้าหมาย
  if (interaction.isUserSelectMenu() && interaction.customId === 'staff_select_target') {
    state.targetUserId = interaction.values[0];
    return interaction.deferUpdate();
  }

  // เลือกไอเท็ม
  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_select_item') {
    state.selectedItemId = interaction.values[0];
    const container = await buildStaffPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // กดปุ่มต่างๆ
  if (interaction.isButton()) {
    if (interaction.customId === 'staff_page_prev') {
      state.page = Math.max(0, state.page - 1);
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_page_next') {
      state.page += 1;
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'staff_btn_refresh') {
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ดูเงินทุกตัวละคร
    if (interaction.customId === 'staff_money_view_all') {
      const allWallets = await CharacterWallet.find({ guildId })
        .populate('characterId')
        .sort({ balance: -1 });
      const valid = allWallets.filter((w) => w.characterId);
      const listText = valid.length
        ? valid
            .map(
              (w, idx) =>
                `**${idx + 1}.** **${w.characterId.name}** (<@${w.userId}>) — ${currencyIcon} \`${w.balance.toLocaleString()}\` ${currencyName}`
            )
            .join('\n')
        : 'ยังไม่มีข้อมูลกระเป๋าเงินในเซิร์ฟเวอร์นี้';

      return interaction.reply({
        content: `📜 **บัญชีรายชื่อการเงินทุกตัวละคร (${valid.length} ตัว)**\n${listText}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    // เพิ่มเงิน / ลบเงิน
    if (['staff_money_add', 'staff_money_remove'].includes(interaction.customId)) {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const mode = interaction.customId === 'staff_money_add' ? 'add' : 'remove';
      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:money:${mode}:${state.targetUserId}`)
        .setTitle(mode === 'add' ? '➕ เพิ่มเงินเข้ากระเป๋าตัวละคร' : '➖ ลบเงินออกจากกระเป๋าตัวละคร')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('amount_input')
              .setLabel('ระบุจำนวนเงิน (ตัวเลขเท่านั้น)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 500')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    // สร้างไอเท็มใหม่
    if (interaction.customId === 'staff_item_create') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:item:create')
        .setTitle('🆕 สร้างไอเท็มใหม่เข้าระบบ')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม')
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

    // แก้ไขราคา / ข้อมูลไอเท็มที่วางขายไปแล้ว
    if (interaction.customId === 'staff_item_edit') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item:edit:${item._id}`)
        .setTitle('✏️ แก้ไขราคาและข้อมูลไอเท็ม')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม')
              .setStyle(TextInputStyle.Short)
              .setValue(item.name)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_icon')
              .setLabel('อิโมจิไอเท็ม')
              .setStyle(TextInputStyle.Short)
              .setValue(item.icon || '📦')
              .setRequired(false)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_desc')
              .setLabel('คำอธิบาย / คุณสมบัติไอเท็ม')
              .setStyle(TextInputStyle.Paragraph)
              .setValue(item.description)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_buy_price')
              .setLabel('ราคาซื้อในร้านค้า (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.buyPrice))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_sell_price')
              .setLabel('ราคาขายคืนจากกระเป๋า (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.sellPrice))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    // เปิด/ปิดวางขายหน้าร้าน
    if (interaction.customId === 'staff_item_toggle') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (item) {
        item.inShop = !item.inShop;
        await item.save();
      }
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // ลบไอเท็มถาวร
    if (interaction.customId === 'staff_item_delete') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      await ShopItem.findByIdAndDelete(state.selectedItemId);
      state.selectedItemId = null;
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    // เสกไอเท็มให้ผู้เล่น / ลบไอเท็มผู้เล่น
    if (['staff_inv_give', 'staff_inv_remove'].includes(interaction.customId)) {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ก่อน', flags: [MessageFlags.Ephemeral] });
      }
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const mode = interaction.customId === 'staff_inv_give' ? 'give' : 'remove';
      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:inv:${mode}:${state.targetUserId}:${state.selectedItemId}`)
        .setTitle(mode === 'give' ? '🎁 ระบุจำนวนชิ้นที่จะเสก' : '✂️ ระบุจำนวนชิ้นที่จะลบ')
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

    // ดูกระเป๋าทุกคน
    if (interaction.customId === 'staff_inv_view_all') {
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
          ? `🎒 **รายการไอเท็มในกระเป๋าทุกตัวละคร (${lines.length} ตัว)**\n${lines.join('\n')}`
          : 'ยังไม่มีตัวละครใดมีไอเท็มในกระเป๋า',
        flags: [MessageFlags.Ephemeral],
      });
    }

    // ดูตัวละครทุกคน
    if (interaction.customId === 'staff_char_view_all') {
      const allChars = await Character.find({ guildId, status: 'approved' });
      const lines = allChars.map(
        (c, idx) =>
          `**${idx + 1}.** ${c.isActive ? '🟢' : '⚪'} **${c.name}** — ผู้เล่น: <@${c.userId}>`
      );

      return interaction.reply({
        content: lines.length
          ? `🎭 **รายชื่อตัวละครที่อนุมัติแล้วทั้งหมด (${allChars.length} ตัว)**\n${lines.join('\n')}`
          : 'ยังไม่มีตัวละครที่อนุมัติในเซิร์ฟเวอร์นี้',
        flags: [MessageFlags.Ephemeral],
      });
    }
  }

  // รับค่าจาก Modal
  if (interaction.isModalSubmit() && interaction.customId.startsWith('staff_modal:')) {
    const [, category, mode, param1, param2] = interaction.customId.split(':');

    // จัดการเงิน
    if (category === 'money') {
      const targetUserId = param1;
      const amount = parseInt(interaction.fields.getTextInputValue('amount_input'), 10);
      if (isNaN(amount) || amount <= 0) {
        return interaction.reply({ content: '❌ กรุณากรอกจำนวนเงินเป็นตัวเลขมากกว่า 0', flags: [MessageFlags.Ephemeral] });
      }

      const targetChar = await getActiveCharacter(guildId, targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${targetUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      if (mode === 'add') {
        const updatedWallet = await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $inc: { balance: amount }, $setOnInsert: { userId: targetUserId } },
          { upsert: true, new: true }
        );
        return interaction.reply({
          content: `✅ เพิ่มเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} ให้แก่ตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว (ยอดใหม่: \`${updatedWallet.balance.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (mode === 'remove') {
        const targetWallet = await CharacterWallet.findOne({ characterId: targetChar._id, guildId });
        const newBal = Math.max(0, (targetWallet?.balance || 0) - amount);
        await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $set: { balance: newBal }, $setOnInsert: { userId: targetUserId } },
          { upsert: true }
        );
        return interaction.reply({
          content: `✅ หักเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} จากตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว (คงเหลือ: \`${newBal.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }

    // สร้างหรือแก้ไขไอเท็ม
    if (category === 'item') {
      const name = interaction.fields.getTextInputValue('item_name').trim();
      const icon = interaction.fields.getTextInputValue('item_icon').trim() || '📦';
      const description = interaction.fields.getTextInputValue('item_desc').trim();
      const buyPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_buy_price'), 10) || 0);
      const sellPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_sell_price'), 10) || 0);

      if (mode === 'create') {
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
            `> ราคาซื้อ: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${sellPrice.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (mode === 'edit') {
        const itemId = param1;
        const updatedItem = await ShopItem.findByIdAndUpdate(
          itemId,
          { $set: { name, icon, description, buyPrice, sellPrice } },
          { new: true }
        );
        return interaction.reply({
          content:
            `✅ อัปเดตข้อมูลไอเท็มเรียบร้อยแล้ว!\n` +
            `${updatedItem.icon} **${updatedItem.name}**\n` +
            `> ${updatedItem.description}\n` +
            `> ราคาซื้อใหม่: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืนใหม่: \`${sellPrice.toLocaleString()}\` ${currencyName}`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }

    // เสกหรือลบไอเท็มผู้เล่น
    if (category === 'inv') {
      const targetUserId = param1;
      const itemId = param2;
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
      }

      if (mode === 'remove') {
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
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('สตาฟ')
    .setDescription('เปิดแผงควบคุมสำหรับสตาฟ (จัดการเงิน, ไอเท็ม, ร้านค้า และตัวละคร)'),

  async execute(interaction) {
    const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
    if (!config || !config.staffRoleId) {
      return interaction.reply({
        content: '⚠️ เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า กรุณาพิมพ์ `/ตั้งค่า` ก่อน',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const isStaff = interaction.member.roles.cache.has(config.staffRoleId);
    if (!isStaff) {
      return interaction.reply({
        content: '🚫 เฉพาะผู้ที่มี **ยศสตาฟ** เท่านั้นที่ใช้งานคำสั่งนี้ได้',
        flags: [MessageFlags.Ephemeral],
      });
    }

    const container = await buildStaffPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};