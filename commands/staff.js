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
import { buildProfilePanel, formatRoleplayClock } from './profile.js';
import { GAME_META, getGameConfig } from './gamble.js';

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
  const clockText = formatRoleplayClock(config);

  const items = await ShopItem.find({ guildId });
  const totalPages = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  const startIdx = state.page * ITEMS_PER_PAGE;
  const pageItems = items.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  const itemListText = pageItems.length
    ? pageItems
        .map((it, i) => {
          const stockLabel = it.stock === -1 ? 'ไม่จำกัด' : `${it.stock} ชิ้น`;
          const status = it.inShop ? `🟢 ขาย (${stockLabel})` : '🔴 ปิด/หมด';
          const statTag = (it.hpBonus || it.mpBonus) ? ` [HP:${it.hpBonus || 0} MP:${it.mpBonus || 0}]` : '';
          return `**${startIdx + i + 1}.** ${it.icon} **${it.name}** [${status}] — ซื้อ: \`${it.buyPrice.toLocaleString()}\` | ขาย: \`${it.sellPrice.toLocaleString()}\`${statTag}`;
        })
        .join('\n')
    : '*ยังไม่มีไอเท็มในระบบ กดปุ่ม **🆕 สร้างไอเท็มใหม่** เพื่อเริ่มต้น*';

  const selectedItem = items.find((it) => it._id.toString() === state.selectedItemId);
  let detailText = '';
  if (selectedItem) {
    const stockDetail = selectedItem.stock === -1 ? 'ไม่จำกัดจำนวน' : `${selectedItem.stock} ชิ้น`;
    detailText =
      `\n\n📌 **ไอเท็มที่เลือก:** ${selectedItem.icon} **${selectedItem.name}** (${selectedItem.inShop ? `🟢 วางขายหน้าร้าน: ${stockDetail}` : '🔴 ซ่อนจากหน้าร้าน'})\n` +
      `> ${selectedItem.description}\n` +
      `> ราคาซื้อ: ${currencyIcon} \`${selectedItem.buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${selectedItem.sellPrice.toLocaleString()}\` ${currencyName} | โบนัสใช้แล้ว: HP \`${selectedItem.hpBonus || 0}\`, MP \`${selectedItem.mpBonus || 0}\``;
  } else {
    state.selectedItemId = null;
  }

  const container = new ContainerBuilder()
    .setAccentColor(0xf59e0b)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### 🛠️ แผงควบคุมสตาฟ (รวมทุกคำสั่ง)\n` +
          `${clockText}\n\n` +
          `📦 รายการไอเท็มทั้งหมด (หน้า ${state.page + 1}/${totalPages} | ทั้งหมด ${items.length} ชิ้น)\n` +
          `${itemListText}${detailText}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  // 1. เลือกผู้เล่นเป้าหมาย
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId('staff_select_target')
        .setPlaceholder('1️⃣ เลือกผู้เล่นเป้าหมาย (ดู/แก้/ลบตัวละคร, สเตตัส, หมายเหตุ, เงิน, เสกของ)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 2. เลือกไอเท็มในหน้านี้
  if (pageItems.length > 0) {
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('staff_select_item')
          .setPlaceholder('2️⃣ เลือกไอเท็มในหน้านี้ (แก้ราคา / ตั้งเพิ่ม HP-MP / เปิดขาย / เสกของ)')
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

  // 3. แถวเปลี่ยนหน้า + รีเฟรช + ตั้งนาฬิกาโรล + ตั้งค่าเกมพนัน
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_page_prev')
        .setLabel('◀️ ก่อนหน้า')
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
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('staff_clock_set')
        .setLabel('⏰ ตั้งนาฬิกาโรล')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_gamble_menu')
        .setLabel('🎲 ตั้งค่าเกมพนัน')
        .setStyle(ButtonStyle.Danger)
    )
  );

  // 4. แถวจัดการโปรไฟล์และลบตัวละครผู้เล่น
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_prof_view')
        .setLabel('🪪 ดูโปรไฟล์ผู้เล่น')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_prof_info')
        .setLabel('✏️ แก้ข้อมูลโปรไฟล์')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('staff_prof_stat')
        .setLabel('📊 แก้สเตตัส HP/MP')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_prof_note')
        .setLabel('📝 แก้หมายเหตุ')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('staff_btn_delete_char')
        .setLabel('🗑️ ลบตัวละครผู้เล่น')
        .setStyle(ButtonStyle.Danger)
    )
  );

  // 5. แถวจัดการไอเท็มและร้านค้า
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_item_create')
        .setLabel('🆕 สร้างไอเท็มใหม่')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_item_edit')
        .setLabel('✏️ แก้ข้อมูล/ราคา')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_item_stat')
        .setLabel('🧪 ตั้งเพิ่ม HP/MP')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_item_toggle')
        .setLabel(selectedItem?.inShop ? '🔴 ปิดวางขาย' : '🟢 เปิดขาย/สต็อก')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_item_delete')
        .setLabel('🗑️ ลบถาวร')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedItem)
    )
  );

  // 6. แถวจัดการเงินและเสก/ลบไอเท็มผู้เล่น
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_money_add')
        .setLabel('➕ เพิ่มเงิน')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId('staff_money_remove')
        .setLabel('➖ ลบเงิน')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId('staff_inv_give')
        .setLabel('🎁 เสกไอเท็ม')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!selectedItem),
      new ButtonBuilder()
        .setCustomId('staff_inv_remove')
        .setLabel('✂️ ลบไอเท็มผู้เล่น')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(!selectedItem)
    )
  );

  // 7. แถวดูบัญชีภาพรวมทั้งเซิร์ฟเวอร์
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('staff_money_view_all')
        .setLabel('📜 ดูเงินทุกคน')
        .setStyle(ButtonStyle.Secondary),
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

  if (interaction.isUserSelectMenu() && interaction.customId === 'staff_select_target') {
    state.targetUserId = interaction.values[0];
    return interaction.deferUpdate();
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_select_item') {
    state.selectedItemId = interaction.values[0];
    const container = await buildStaffPanel(interaction);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // ขั้นที่ 1 ของการลบ: สตาฟเลือกชื่อตัวละคร -> แสดงหน้าจอยืนยันชั้นที่ 2
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('staff_select_delete_char:')) {
    const targetUserId = interaction.customId.replace('staff_select_delete_char:', '');
    const targetCharId = interaction.values[0];

    const char = await Character.findById(targetCharId);
    if (!char) {
      return interaction.update({
        content: '⚠️ ไม่พบข้อมูลตัวละครนี้ หรือถูกลบไปแล้วครับ',
        components: [],
      });
    }

    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`staff_confirm_delete_char:${targetUserId}:${char._id}`)
        .setLabel('⚠️ ยืนยันการลบทิ้งถาวร')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId('staff_cancel_delete_char')
        .setLabel('❌ ยกเลิก')
        .setStyle(ButtonStyle.Secondary)
    );

    return interaction.update({
      content:
        `🚨 **ยืนยันการลบตัวละคร (ชั้นที่ 2)**\n` +
        `คุณแน่ใจหรือไม่ว่าต้องการลบตัวละคร **"${char.name}"** ของ <@${targetUserId}> ทิ้งถาวร?\n` +
        `> • **เผ่าพันธุ์:** ${char.race || '-'} | **อาชีพ:** ${char.job || '-'} | **ฝ่าย:** ${char.faction || '-'}\n` +
        `> ⚠️ *เมื่อกดยืนยันแล้ว ข้อมูลตัวละคร ยอดเงิน และไอเท็มในกระเป๋าของตัวละครนี้จะหายไปทั้งหมดและไม่สามารถกู้คืนได้!*`,
      components: [confirmRow],
    });
  }

  // เลือกเกมพนันที่จะปรับเรท/เงินขั้นต่ำ
  if (interaction.isStringSelectMenu() && interaction.customId === 'staff_gamble_select') {
    const gameKey = interaction.values[0];
    const meta = GAME_META[gameKey];
    const gCfg = getGameConfig(config, gameKey);

    const modal = new ModalBuilder()
      .setCustomId(`staff_modal:gamble:${gameKey}`)
      .setTitle(`🎲 ตั้งค่า: ${meta.name}`.slice(0, 45))
      .addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('min_bet')
            .setLabel(`เงินเดิมพันขั้นต่ำ (${currencyName})`)
            .setStyle(TextInputStyle.Short)
            .setValue(String(gCfg.minBet))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('win_rate')
            .setLabel('โอกาสชนะ % (ใส่ตัวเลข 0 - 100)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(gCfg.winRate))
            .setRequired(true)
        ),
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId('payout_mult')
            .setLabel('ตัวคูณเงินรางวัลเมื่อชนะ (เช่น 2 = 2 เท่า)')
            .setStyle(TextInputStyle.Short)
            .setValue(String(gCfg.payoutMultiplier))
            .setRequired(true)
        )
      );
    return interaction.showModal(modal);
  }

  if (interaction.isButton()) {
    // กดปุ่ม "🗑️ ลบตัวละครผู้เล่น" -> แสดงรายชื่อตัวละครให้เลือก
    if (interaction.customId === 'staff_btn_delete_char') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const chars = await Character.find({ guildId, userId: state.targetUserId });
      if (!chars.length) {
        return interaction.reply({
          content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครในระบบให้ลบครับ`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(`staff_select_delete_char:${state.targetUserId}`)
        .setPlaceholder('เลือกตัวละครที่ต้องการลบ...')
        .addOptions(
          chars.slice(0, 25).map((c) => ({
            label: `${c.isActive ? '🟢' : '👤'} ${c.name} (${c.status === 'approved' ? 'อนุมัติแล้ว' : 'รออนุมัติ'})`.slice(0, 100),
            description: `เผ่า: ${c.race || '-'} | อาชีพ: ${c.job || '-'} | ฝ่าย: ${c.faction || '-'}`.slice(0, 100),
            value: c._id.toString(),
          }))
        );

      return interaction.reply({
        content: `🗑️ **เลือกตัวละครของ <@${state.targetUserId}> ที่ต้องการลบ** *(ระบบจะถามยืนยันอีกครั้งก่อนลบจริง)*:`,
        components: [new ActionRowBuilder().addComponents(selectMenu)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    // ขั้นที่ 2: กดปุ่ม "⚠️ ยืนยันการลบทิ้งถาวร"
    if (interaction.customId.startsWith('staff_confirm_delete_char:')) {
      const [, targetUserId, targetCharId] = interaction.customId.split(':');

      const char = await Character.findById(targetCharId);
      if (!char) {
        return interaction.update({
          content: '⚠️ ไม่พบข้อมูลตัวละครนี้ หรือถูกลบไปแล้วครับ',
          components: [],
        });
      }

      const deletedName = char.name;

      await CharacterWallet.deleteOne({ characterId: char._id, guildId });
      await PlayerInventory.deleteOne({ characterId: char._id, guildId });
      await Character.findByIdAndDelete(char._id);

      // ตั้งตัวละครอื่นที่อนุมัติแล้วของผู้เล่นให้เป็นตัวหลักแทน (ถ้ามีเหลือ)
      await getActiveCharacter(guildId, targetUserId);

      return interaction.update({
        content: `✅ สตาฟ (<@${userId}>) ได้ยืนยันและลบตัวละคร **"${deletedName}"** ของ <@${targetUserId}> ออกจากระบบเรียบร้อยแล้ว!`,
        components: [],
      });
    }

    // กดปุ่ม "❌ ยกเลิก" การลบตัวละคร
    if (interaction.customId === 'staff_cancel_delete_char') {
      return interaction.update({
        content: '❎ ยกเลิกการลบตัวละครเรียบร้อยแล้ว (ข้อมูลตัวละครยังคงอยู่ตามปกติ)',
        components: [],
      });
    }

    // เปิดหน้าต่างเลือกเกมพนันเพื่อปรับเรทและขั้นต่ำ
    if (interaction.customId === 'staff_gamble_menu') {
      const lines = Object.entries(GAME_META).map(([key, info]) => {
        const g = getGameConfig(config, key);
        return `${info.icon} **${info.name}** — ขั้นต่ำ: \`${g.minBet}\` | โอกาสชนะ: \`${g.winRate}%\` | ตัวคูณ: \`${g.payoutMultiplier}x\``;
      });

      const select = new StringSelectMenuBuilder()
        .setCustomId('staff_gamble_select')
        .setPlaceholder('เลือกเกมพนันที่ต้องการปรับเงินขั้นต่ำและเรทการชนะ...')
        .addOptions(
          Object.entries(GAME_META).map(([key, info]) => ({
            label: `${info.icon} ${info.name}`,
            description: 'กดเพื่อปรับเงินขั้นต่ำ โอกาสชนะ (%) และตัวคูณรางวัล',
            value: key,
          }))
        );

      return interaction.reply({
        content: `🎲 **ตั้งค่าอัตราจ่ายและเงินขั้นต่ำเกมพนันทั้ง 6 เกม**\n${lines.join('\n')}`,
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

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

    if (interaction.customId === 'staff_clock_set') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:clock:set')
        .setTitle('⏰ ตั้งนาฬิกาเฉพาะของโรล')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('era_label')
              .setLabel('วัน / เดือน / ปี / ยุคสมัยของโรล')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น วันที่ 15 เดือนแห่งไฟ ปีศักราชที่ 302')
              .setValue(config?.rpEraLabel || 'วันที่ 1 เดือน 1 ปีที่ 1')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('time_str')
              .setLabel('เวลาเริ่มต้น (รูปแบบ HH:MM เช่น 08:30)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('08:30')
              .setValue('08:00')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('time_speed')
              .setLabel('ความเร็วเวลา (1=ปกติ, 2=เร็ว2เท่า, 0=หยุด)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('1')
              .setValue(String(config?.rpTimeSpeed ?? 1))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_prof_view') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }
      const container = await buildProfilePanel(interaction, targetChar, true);
      return interaction.reply({
        components: [container],
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'staff_prof_info') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:prof_info:${targetChar._id}`)
        .setTitle(`✏️ แก้ข้อมูลโปรไฟล์: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_name')
              .setLabel('ชื่อตัวละคร')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.name)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_race')
              .setLabel('เผ่าพันธุ์')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.race || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_age')
              .setLabel('อายุ')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.age || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_job')
              .setLabel('อาชีพ')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.job || 'ไม่ระบุ')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('char_faction')
              .setLabel('ฝ่าย / สังกัด')
              .setStyle(TextInputStyle.Short)
              .setValue(targetChar.faction || 'ไม่ระบุ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_prof_stat') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:prof_stat:${targetChar._id}`)
        .setTitle(`📊 แก้สเตตัส: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('hp_val')
              .setLabel('ค่า HP ปัจจุบัน (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(targetChar.hp ?? 100))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('mp_val')
              .setLabel('ค่า MP ปัจจุบัน (ตัวเลข)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(targetChar.mp ?? 50))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_prof_note') {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const targetChar = await getActiveCharacter(guildId, state.targetUserId);
      if (!targetChar) {
        return interaction.reply({ content: `⚠️ <@${state.targetUserId}> ยังไม่มีตัวละครที่อนุมัติ`, flags: [MessageFlags.Ephemeral] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:prof_note:${targetChar._id}`)
        .setTitle(`📝 หมายเหตุของ: ${targetChar.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('note_text')
              .setLabel('ข้อความหมายเหตุ (สถานะบาดเจ็บ, ฉายา, บัฟ ฯลฯ)')
              .setStyle(TextInputStyle.Paragraph)
              .setValue(targetChar.note || 'ไม่มีหมายเหตุ')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_stat') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item_stat:${item._id}`)
        .setTitle(`🧪 โบนัสสเตตัส: ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('hp_bonus')
              .setLabel('เพิ่มค่า HP เมื่อกดใช้ (ใส่ 0 ถ้าไม่เพิ่ม)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.hpBonus || 0))
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('mp_bonus')
              .setLabel('เพิ่มค่า MP เมื่อกดใช้ (ใส่ 0 ถ้าไม่เพิ่ม)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.mpBonus || 0))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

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

    if (interaction.customId === 'staff_item_create') {
      const modal = new ModalBuilder()
        .setCustomId('staff_modal:item:create')
        .setTitle('🆕 สร้างไอเท็มใหม่เข้าระบบ')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม (ใส่อิโมจิข้างหน้าได้)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 🧪 ยาฟื้นฟู')
              .setRequired(true)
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
              .setLabel('ราคาซื้อในร้านค้า (0 = ไม่วางขาย)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('100')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_sell_price')
              .setLabel('ราคาขายคืน (0 = ขายไม่ได้)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('50')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_stock')
              .setLabel('จำนวนที่วางขาย (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('-1 หรือ 10')
              .setValue('-1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_edit') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มในช่องที่ 2 ก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item:edit:${item._id}`)
        .setTitle('✏️ แก้ไขราคา ข้อมูล และจำนวนที่วางขาย')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_name')
              .setLabel('ชื่อไอเท็ม')
              .setStyle(TextInputStyle.Short)
              .setValue(`${item.icon !== '📦' ? `${item.icon} ` : ''}${item.name}`)
              .setRequired(true)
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
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_stock')
              .setLabel('จำนวนที่วางขาย (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setValue(String(item.stock ?? -1))
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_toggle') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      const item = await ShopItem.findById(state.selectedItemId);
      if (!item) return interaction.reply({ content: '❌ ไม่พบไอเท็มนี้', flags: [MessageFlags.Ephemeral] });

      if (item.inShop) {
        item.inShop = false;
        await item.save();
        const container = await buildStaffPanel(interaction);
        return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
      }

      const modal = new ModalBuilder()
        .setCustomId(`staff_modal:item:open_shop:${item._id}`)
        .setTitle(`🟢 เปิดวางขาย: ${item.name}`.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('item_stock')
              .setLabel('จำนวนชิ้นที่จะวางขาย (-1 = ไม่จำกัด)')
              .setStyle(TextInputStyle.Short)
              .setPlaceholder('เช่น 5 หรือ -1')
              .setValue(item.stock > 0 ? String(item.stock) : '-1')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'staff_item_delete') {
      if (!state.selectedItemId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกไอเท็มก่อน', flags: [MessageFlags.Ephemeral] });
      }
      await ShopItem.findByIdAndDelete(state.selectedItemId);
      state.selectedItemId = null;
      const container = await buildStaffPanel(interaction);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (['staff_inv_give', 'staff_inv_remove'].includes(interaction.customId)) {
      if (!state.targetUserId) {
        return interaction.reply({ content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องที่ 1 ด้านบนก่อน', flags: [MessageFlags.Ephemeral] });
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

    if (interaction.customId === 'staff_char_view_all') {
      const allChars = await Character.find({ guildId, status: 'approved' });
      const lines = allChars.map(
        (c, idx) =>
          `**${idx + 1}.** ${c.isActive ? '🟢' : '⚪'} **${c.name}** (${c.race} | ${c.job}) — <@${c.userId}>`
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

    // บันทึกการตั้งค่าเกมพนัน
    if (category === 'gamble') {
      const gameKey = mode;
      const meta = GAME_META[gameKey];
      const minBet = Math.max(1, parseInt(interaction.fields.getTextInputValue('min_bet'), 10) || 10);
      const winRate = Math.min(100, Math.max(0, parseFloat(interaction.fields.getTextInputValue('win_rate')) || 50));
      const payoutMultiplier = Math.max(1.1, parseFloat(interaction.fields.getTextInputValue('payout_mult')) || 2);

      await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            [`gambleSettings.${gameKey}`]: { minBet, winRate, payoutMultiplier },
          },
        }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตการตั้งค่าเกม **${meta.icon} ${meta.name}** เรียบร้อยแล้ว!\n` +
          `• เงินเดิมพันขั้นต่ำ: \`${minBet.toLocaleString()}\` ${currencyName}\n` +
          `• โอกาสชนะ: \`${winRate}%\`\n` +
          `• ตัวคูณรางวัลเมื่อชนะ: \`${payoutMultiplier}x\``,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'clock') {
      const eraLabel = interaction.fields.getTextInputValue('era_label').trim();
      const timeStr = interaction.fields.getTextInputValue('time_str').trim();
      const speed = parseFloat(interaction.fields.getTextInputValue('time_speed'));

      const match = timeStr.match(/^(\d{1,2}):(\d{2})$/);
      if (!match) {
        return interaction.reply({
          content: '❌ รูปแบบเวลาไม่ถูกต้อง กรุณากรอกเป็น `ชั่วโมง:นาที` เช่น `08:30` หรือ `21:00`',
          flags: [MessageFlags.Ephemeral],
        });
      }
      const hours = Math.min(23, Math.max(0, parseInt(match[1], 10)));
      const minutes = Math.min(59, Math.max(0, parseInt(match[2], 10)));
      const validSpeed = isNaN(speed) || speed < 0 ? 1 : speed;

      const baseDate = new Date(Date.UTC(2026, 0, 1, hours, minutes, 0));
      const updatedCfg = await GuildConfig.findOneAndUpdate(
        { guildId },
        {
          $set: {
            rpEraLabel: eraLabel,
            rpBaseTimestamp: baseDate.getTime(),
            rpRealUpdatedAt: Date.now(),
            rpTimeSpeed: validSpeed,
          },
        },
        { new: true }
      );

      return interaction.reply({
        content: `✅ ตั้งนาฬิกาเฉพาะของโรลเรียบร้อยแล้ว!\n${formatRoleplayClock(updatedCfg)}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'prof_info') {
      const charId = mode;
      const name = interaction.fields.getTextInputValue('char_name').trim();
      const race = interaction.fields.getTextInputValue('char_race').trim();
      const age = interaction.fields.getTextInputValue('char_age').trim();
      const job = interaction.fields.getTextInputValue('char_job').trim();
      const faction = interaction.fields.getTextInputValue('char_faction').trim();

      const char = await Character.findByIdAndUpdate(
        charId,
        { $set: { name, race, age, job, faction } },
        { new: true }
      );

      return interaction.reply({
        content:
          `✅ อัปเดตข้อมูลโปรไฟล์ของ **${char.name}** เรียบร้อยแล้ว!\n` +
          `• **ชื่อ:** ${char.name} | **เผ่าพันธุ์:** ${char.race} | **อายุ:** ${char.age}\n` +
          `• **อาชีพ:** ${char.job} | **ฝ่าย:** ${char.faction}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'prof_stat') {
      const charId = mode;
      const hp = parseInt(interaction.fields.getTextInputValue('hp_val'), 10);
      const mp = parseInt(interaction.fields.getTextInputValue('mp_val'), 10);
      if (isNaN(hp) || isNaN(mp)) {
        return interaction.reply({ content: '❌ กรุณากรอกค่า HP และ MP เป็นตัวเลข', flags: [MessageFlags.Ephemeral] });
      }

      const char = await Character.findByIdAndUpdate(charId, { $set: { hp, mp } }, { new: true });
      return interaction.reply({
        content: `✅ อัปเดตสเตตัสของ **${char.name}** เรียบร้อยแล้ว (❤️ HP: \`${char.hp}\` | 💧 MP: \`${char.mp}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'prof_note') {
      const charId = mode;
      const note = interaction.fields.getTextInputValue('note_text').trim();
      const char = await Character.findByIdAndUpdate(charId, { $set: { note } }, { new: true });
      return interaction.reply({
        content: `✅ อัปเดตหมายเหตุของ **${char.name}** เรียบร้อยแล้ว:\n> ${char.note}`,
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (category === 'item_stat') {
      const itemId = mode;
      const hpBonus = parseInt(interaction.fields.getTextInputValue('hp_bonus'), 10) || 0;
      const mpBonus = parseInt(interaction.fields.getTextInputValue('mp_bonus'), 10) || 0;

      const item = await ShopItem.findByIdAndUpdate(
        itemId,
        { $set: { hpBonus, mpBonus } },
        { new: true }
      );
      return interaction.reply({
        content: `✅ ตั้งค่าโบนัสสเตตัสให้ ${item.icon} **${item.name}** เรียบร้อยแล้ว (❤️ HP: \`${hpBonus >= 0 ? `+${hpBonus}` : hpBonus}\` | 💧 MP: \`${mpBonus >= 0 ? `+${mpBonus}` : mpBonus}\`)`,
        flags: [MessageFlags.Ephemeral],
      });
    }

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

    if (category === 'item') {
      if (mode === 'open_shop') {
        const itemId = param1;
        const rawStock = parseInt(interaction.fields.getTextInputValue('item_stock'), 10);
        if (isNaN(rawStock) || rawStock === 0 || rawStock < -1) {
          return interaction.reply({
            content: '❌ กรุณาระบุจำนวนเป็นตัวเลขมากกว่า 0 (หรือใส่ `-1` สำหรับไม่จำกัดจำนวน)',
            flags: [MessageFlags.Ephemeral],
          });
        }

        const updatedItem = await ShopItem.findByIdAndUpdate(
          itemId,
          { $set: { inShop: true, stock: rawStock } },
          { new: true }
        );
        const stockText = rawStock === -1 ? 'ไม่จำกัดจำนวน' : `${rawStock} ชิ้น`;
        return interaction.reply({
          content: `🟢 เปิดวางขาย ${updatedItem.icon} **${updatedItem.name}** ในร้านค้าเรียบร้อยแล้ว (จำนวน: **${stockText}**)`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      const name = interaction.fields.getTextInputValue('item_name').trim();
      const description = interaction.fields.getTextInputValue('item_desc').trim();
      const buyPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_buy_price'), 10) || 0);
      const sellPrice = Math.max(0, parseInt(interaction.fields.getTextInputValue('item_sell_price'), 10) || 0);
      const rawStock = parseInt(interaction.fields.getTextInputValue('item_stock'), 10);
      const stock = isNaN(rawStock) || rawStock < -1 ? -1 : rawStock;

      const shouldBeInShop = buyPrice > 0 && (stock === -1 || stock > 0);
      const stockText = stock === -1 ? 'ไม่จำกัดจำนวน' : `${stock} ชิ้น`;

      if (mode === 'create') {
        const newItem = await ShopItem.create({
          guildId,
          name,
          icon: '📦',
          description,
          buyPrice,
          sellPrice,
          stock,
          inShop: shouldBeInShop,
        });
        return interaction.reply({
          content:
            `✅ สร้างไอเท็มใหม่เรียบร้อยแล้ว!\n` +
            `📦 **${newItem.name}**\n` +
            `> ${newItem.description}\n` +
            `> ราคาซื้อ: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืน: \`${sellPrice.toLocaleString()}\` ${currencyName}\n` +
            `> จำนวนในร้านค้า: **${shouldBeInShop ? stockText : 'ยังไม่วางขาย'}**`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      if (mode === 'edit') {
        const itemId = param1;
        const updatedItem = await ShopItem.findByIdAndUpdate(
          itemId,
          { $set: { name, icon: '📦', description, buyPrice, sellPrice, stock, inShop: shouldBeInShop } },
          { new: true }
        );
        return interaction.reply({
          content:
            `✅ อัปเดตข้อมูลไอเท็มเรียบร้อยแล้ว!\n` +
            `📦 **${updatedItem.name}**\n` +
            `> ${updatedItem.description}\n` +
            `> ราคาซื้อใหม่: \`${buyPrice.toLocaleString()}\` ${currencyName} | ราคาขายคืนใหม่: \`${sellPrice.toLocaleString()}\` ${currencyName}\n` +
            `> จำนวนในร้านค้า: **${shouldBeInShop ? stockText : 'ปิดวางขาย'}**`,
          flags: [MessageFlags.Ephemeral],
        });
      }
    }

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
    .setDescription('เปิดแผงควบคุมสำหรับสตาฟ (นาฬิกาโรล, โปรไฟล์, เงิน, ไอเท็ม, ร้านค้า, เกมพนัน)'),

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