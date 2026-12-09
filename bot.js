import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  ModalBuilder,
  ActionRowBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
  SlashCommandBuilder,
} from 'discord.js';
import mongoose from 'mongoose';

import setupCommand from './commands/setup.js';
import charCommand, { handleCharInteraction, getActiveCharacter } from './commands/char.js';
import walletCommand, { buildMoneyPanel } from './commands/wallet.js';
import bagCommand, { handleBagInteraction } from './commands/bag.js';
import shopCommand, { handleShopInteraction } from './commands/shop.js';
import CharacterWallet from './models/CharacterWallet.js';
import GuildConfig from './models/GuildConfig.js';

const TOKEN = process.env.DISCORD_TOKEN || process.env.TOKEN;
const MONGO_URI = process.env.MONGO_URI;

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const pingCommand = {
  data: new SlashCommandBuilder().setName('ping').setDescription('เช็กสถานะการตอบสนองของบอท'),
  async execute(interaction) {
    await interaction.reply('Pong!');
  },
};

const commands = new Map();
commands.set(pingCommand.data.name, pingCommand);
commands.set(setupCommand.data.name, setupCommand);
commands.set(charCommand.data.name, charCommand);
commands.set(walletCommand.data.name, walletCommand);
commands.set(bagCommand.data.name, bagCommand);
commands.set(shopCommand.data.name, shopCommand);

const selectedTargets = new Map();

mongoose
  .connect(MONGO_URI)
  .then(() => console.log('Connected to MongoDB!'))
  .catch((err) => console.error('MongoDB connection error:', err));

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}!`);

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    const commandData = Array.from(commands.values()).map((cmd) => cmd.data.toJSON());
    await rest.put(Routes.applicationCommands(readyClient.user.id), {
      body: commandData,
    });
    console.log('✅ ลงทะเบียนคำสั่ง /ping, /setup, /char, /wallet, /bag และ /shop เรียบร้อย!');
  } catch (error) {
    console.error('❌ ลงทะเบียนคำสั่งไม่สำเร็จ:', error);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // 1. Slash Commands
    if (interaction.isChatInputCommand()) {
      const command = commands.get(interaction.commandName);
      if (command) await command.execute(interaction);
      return;
    }

    // 2. ส่งต่อ Interaction ของระบบตัวละคร (/char)
    if (interaction.customId?.startsWith('char_')) {
      await handleCharInteraction(interaction);
      return;
    }

    // 3. ส่งต่อ Interaction ของระบบกระเป๋า (/bag)
    if (interaction.customId?.startsWith('bag_')) {
      await handleBagInteraction(interaction);
      return;
    }

    // 4. ส่งต่อ Interaction ของระบบร้านค้า (/shop)
    if (interaction.customId?.startsWith('shop_')) {
      await handleShopInteraction(interaction);
      return;
    }

    // 5. เลือกผู้เล่นใน Dropdown ของ /wallet
    if (interaction.isUserSelectMenu() && interaction.customId === 'eco_select_target') {
      selectedTargets.set(interaction.user.id, interaction.values[0]);
      await interaction.deferUpdate();
      return;
    }

    // 6. กดปุ่มต่างๆ ของ /wallet
    if (interaction.isButton()) {
      if (interaction.customId === 'eco_btn_refresh') {
        const container = await buildMoneyPanel(interaction);
        await interaction.update({
          components: [container],
          flags: [MessageFlags.IsComponentsV2],
        });
        return;
      }

      if (interaction.customId === 'eco_staff_view_all') {
        const config = await GuildConfig.findOne({ guildId: interaction.guild.id });
        const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
        if (!isStaff) {
          return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });
        }

        const currencyIcon = config?.currencyIcon || '🪙';
        const currencyName = config?.currencyName || 'เหรียญทอง';
        const allWallets = await CharacterWallet.find({ guildId: interaction.guild.id })
          .populate('characterId')
          .sort({ balance: -1 });

        const validWallets = allWallets.filter((w) => w.characterId);
        const listText = validWallets.length
          ? validWallets
              .map(
                (w, idx) =>
                  `**${idx + 1}.** **${w.characterId.name}** (<@${w.userId}>) — ${currencyIcon} \`${w.balance.toLocaleString()}\` ${currencyName}`
              )
              .join('\n')
          : 'ยังไม่มีข้อมูลกระเป๋าเงินในเซิร์ฟเวอร์นี้';

        await interaction.reply({
          content: `📜 **บัญชีรายชื่อการเงินทุกตัวละคร (${validWallets.length} ตัว)**\n${listText}`,
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      if (['eco_btn_transfer', 'eco_staff_add', 'eco_staff_remove'].includes(interaction.customId)) {
        const targetUserId = selectedTargets.get(interaction.user.id);
        if (!targetUserId) {
          return interaction.reply({
            content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องด้านบนก่อนกดปุ่ม',
            flags: [MessageFlags.Ephemeral],
          });
        }

        const titles = {
          eco_btn_transfer: '💸 โอนเงินให้ตัวละครอื่น',
          eco_staff_add: '➕ [สตาฟ] เพิ่มเงินเข้ากระเป๋า',
          eco_staff_remove: '➖ [สตาฟ] ลบเงินออกจากกระเป๋า',
        };

        const modal = new ModalBuilder()
          .setCustomId(`modal_${interaction.customId}_${targetUserId}`)
          .setTitle(titles[interaction.customId])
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

        await interaction.showModal(modal);
        return;
      }
    }

    // 7. ยืนยันตัวเลขใน Modal ของ /wallet
    if (interaction.isModalSubmit() && interaction.customId.startsWith('modal_eco_')) {
      const [, , actionPart1, actionPart2, targetUserId] = interaction.customId.split('_');
      const action = `${actionPart1}_${actionPart2}`;
      const amount = parseInt(interaction.fields.getTextInputValue('amount_input'), 10);

      if (isNaN(amount) || amount <= 0) {
        return interaction.reply({
          content: '❌ กรุณากรอกจำนวนเงินเป็นตัวเลขที่มากกว่า 0',
          flags: [MessageFlags.Ephemeral],
        });
      }

      const guildId = interaction.guild.id;
      const config = await GuildConfig.findOne({ guildId });
      const currencyIcon = config?.currencyIcon || '🪙';
      const currencyName = config?.currencyName || 'เหรียญทอง';

      const targetChar = await getActiveCharacter(guildId, targetUserId);
      if (!targetChar) {
        return interaction.reply({
          content: `❌ <@${targetUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`,
          flags: [MessageFlags.Ephemeral],
        });
      }

      // โอนเงิน
      if (action === 'btn_transfer') {
        const senderChar = await getActiveCharacter(guildId, interaction.user.id);
        if (!senderChar) {
          return interaction.reply({ content: '❌ กรุณาลงทะเบียนตัวละครด้วย `/char` ก่อน', flags: [MessageFlags.Ephemeral] });
        }
        if (senderChar._id.toString() === targetChar._id.toString()) {
          return interaction.reply({ content: '❌ ไม่สามารถโอนเงินให้ตัวละครเดียวกันได้', flags: [MessageFlags.Ephemeral] });
        }

        const senderWallet = await CharacterWallet.findOne({
          characterId: senderChar._id,
          guildId,
        });

        if (!senderWallet || senderWallet.balance < amount) {
          return interaction.reply({
            content: `❌ ยอดเงินของ **${senderChar.name}** ไม่เพียงพอ (มี \`${(senderWallet?.balance || 0).toLocaleString()}\` ${currencyName})`,
            flags: [MessageFlags.Ephemeral],
          });
        }

        senderWallet.balance -= amount;
        await senderWallet.save();

        await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $inc: { balance: amount }, $setOnInsert: { userId: targetUserId } },
          { upsert: true }
        );

        await interaction.reply({
          content: `💸 **${senderChar.name}** (<@${interaction.user.id}>) ได้ส่งมอบเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} ให้แก่ **${targetChar.name}** (<@${targetUserId}>)`,
        });
        return;
      }

      // เช็กสิทธิ์สตาฟ
      const isStaff = config?.staffRoleId && interaction.member.roles.cache.has(config.staffRoleId);
      if (!isStaff) {
        return interaction.reply({ content: '🚫 เฉพาะสตาฟเท่านั้น', flags: [MessageFlags.Ephemeral] });
      }

      // เพิ่มเงิน
      if (action === 'staff_add') {
        const updatedWallet = await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $inc: { balance: amount }, $setOnInsert: { userId: targetUserId } },
          { upsert: true, new: true }
        );

        await interaction.reply({
          content: `✅ เพิ่มเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} ให้แก่ตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว (ยอดใหม่: \`${updatedWallet.balance.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      // ลบเงิน
      if (action === 'staff_remove') {
        const targetWallet = await CharacterWallet.findOne({
          characterId: targetChar._id,
          guildId,
        });
        const newBal = Math.max(0, (targetWallet?.balance || 0) - amount);

        await CharacterWallet.findOneAndUpdate(
          { characterId: targetChar._id, guildId },
          { $set: { balance: newBal }, $setOnInsert: { userId: targetUserId } },
          { upsert: true }
        );

        await interaction.reply({
          content: `✅ หักเงินจำนวน **${amount.toLocaleString()}** ${currencyName} ${currencyIcon} จากตัวละคร **${targetChar.name}** (<@${targetUserId}>) เรียบร้อยแล้ว (คงเหลือ: \`${newBal.toLocaleString()}\`)`,
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }
    }
  } catch (error) {
    console.error('❌ Interaction Error:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: '❌ เกิดข้อผิดพลาดในการประมวลผล กรุณาลองใหม่อีกครั้ง',
        flags: [MessageFlags.Ephemeral],
      }).catch(() => {});
    }
  }
});

client.login(TOKEN);