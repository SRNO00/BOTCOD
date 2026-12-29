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
import { Player } from 'discord-player';
import { DefaultExtractors } from '@discord-player/extractor';
import ffmpegStatic from 'ffmpeg-static';
import { generateDependencyReport } from '@discordjs/voice';

// บังคับให้ discord-player ใช้ ffmpeg จาก ffmpeg-static
if (ffmpegStatic) {
  process.env.FFMPEG_PATH = ffmpegStatic;
}

import setupCommand, { handleSetupInteraction } from './commands/setup.js';
import charCommand, { handleCharInteraction, getActiveCharacter } from './commands/char.js';
import profileCommand, { handleProfileInteraction } from './commands/profile.js';
import walletCommand, { buildMoneyPanel } from './commands/wallet.js';
import bagCommand, { handleBagInteraction } from './commands/bag.js';
import shopCommand, { handleShopInteraction } from './commands/shop.js';
import gambleCommand, { handleGambleInteraction } from './commands/gamble.js';
import phoneCommand, { handlePhoneInteraction } from './commands/phone.js';
import staffCommand, { handleStaffInteraction } from './commands/staff.js';
import diceCommand, { handleDiceInteraction } from './commands/dice.js';
import lotteryCommand, { handleLotteryInteraction, runAutomatedLotteryDraws } from './commands/lottery.js';
import petCommand, { handlePetInteraction } from './commands/pet.js';
import payrollCommand, { handlePayrollInteraction, runAutomatedPayrollAndTax } from './commands/payroll_tax.js';
import menuCommand, { handlePlayerMenuInteraction } from './commands/menu.js';
import dailyCommand, { handleDailyInteraction } from './commands/daily.js';
import musicCommand from './commands/music.js';
import { forageCommand, forageAdminCommand } from './commands/forage.js';
import { missionCommand, handleMissionInteraction } from './commands/mission.js';
import timerCommand from './commands/timer.js';
import travelCommand, { handleTravelInteraction } from './commands/travel.js';
import CharacterWallet from './models/CharacterWallet.js';
import GuildConfig from './models/GuildConfig.js';

const TOKEN = process.env.DISCORD_TOKEN || process.env.TOKEN;
const MONGO_URI = process.env.MONGO_URI;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates, // เพิ่มสำหรับระบบเพลง
  ],
});

// ตั้งค่าตัวเล่นเพลง (บังคับ skipFFmpeg: false ให้ใช้ FFmpeg แปลงเสียงเสมอ)
export const player = new Player(client, {
  skipFFmpeg: false,
});

console.log('--- VOICE REPORT ---\n' + generateDependencyReport());
console.log('FFMPEG_PATH:', process.env.FFMPEG_PATH || 'NOT FOUND');

player.events.on('debug', (queue, message) => {
  console.log(`[Music Debug] ${message}`);
});

player.events.on('connection', (queue) => {
  console.log('[Music] เชื่อมต่อห้องเสียงแล้ว');
});

player.events.on('disconnect', (queue) => {
  console.log('[Music] ตัดการเชื่อมต่อจากห้องเสียงแล้ว');
});

player.events.on('playerStart', (queue, track) => {
  console.log('[Track Info]', {
    title: track.title,
    url: track.url,
    source: track.source,
    duration: track.duration,
    extractor: track.extractor?.identifier,
  });
  queue.metadata?.channel
    ?.send(`🎶 กำลังเล่น: **${track.title}** (\`${track.duration}\`)`)
    .catch(() => {});
});

player.events.on('error', (queue, error) => {
  console.error(`[Music Queue Error] ${error.message}\n${error.stack || ''}`);
});

player.events.on('playerError', (queue, error) => {
  console.error(`[Music Player Error] ${error.message}\n${error.stack || ''}`);
  queue.metadata?.channel
    ?.send('❌ เกิดข้อผิดพลาดในการเล่นเพลงนี้ ข้ามไปเพลงถัดไป...')
    .catch(() => {});
});

const pingCommand = {
  data: new SlashCommandBuilder().setName('เช็กบอท').setDescription('เช็กสถานะการตอบสนองของบอท'),
  async execute(interaction) {
    await interaction.reply('บอทออนไลน์ปกติครับ! 🟢');
  },
};

const commands = new Map();
commands.set(pingCommand.data.name, pingCommand);
commands.set(setupCommand.data.name, setupCommand);
commands.set(charCommand.data.name, charCommand);
commands.set(profileCommand.data.name, profileCommand);
commands.set(walletCommand.data.name, walletCommand);
commands.set(bagCommand.data.name, bagCommand);
commands.set(shopCommand.data.name, shopCommand);
commands.set(gambleCommand.data.name, gambleCommand);
commands.set(phoneCommand.data.name, phoneCommand);
commands.set(staffCommand.data.name, staffCommand);
commands.set(diceCommand.data.name, diceCommand);
commands.set(lotteryCommand.data.name, lotteryCommand);
commands.set(petCommand.data.name, petCommand);
commands.set(payrollCommand.data.name, payrollCommand);
commands.set(menuCommand.data.name, menuCommand);
commands.set(dailyCommand.data.name, dailyCommand);
commands.set(musicCommand.data.name, musicCommand);
commands.set(forageCommand.data.name, forageCommand);
commands.set(forageAdminCommand.data.name, forageAdminCommand);
commands.set(missionCommand.data.name, missionCommand);
commands.set(timerCommand.data.name, timerCommand);
commands.set(travelCommand.data.name, travelCommand);

// ผูกเข้า client.commands เพื่อให้ปุ่มใน /เมนูผู้เล่น เรียกใช้งานคำสั่งอื่นๆ ได้
client.commands = commands;

const selectedTargets = new Map();

mongoose
  .connect(MONGO_URI)
  .then(() => console.log('Connected to MongoDB!'))
  .catch((err) => console.error('MongoDB connection error:', err));

let isPayrollRunning = false;

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}!`);

  try {
    await player.extractors.loadMulti(DefaultExtractors);
    console.log('✅ โหลดระบบเล่นเพลงเรียบร้อย!');
  } catch (err) {
    console.error('❌ โหลด Extractors ไม่สำเร็จ:', err);
  }

  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    const commandData = Array.from(commands.values()).map((cmd) => cmd.data.toJSON());
    await rest.put(Routes.applicationCommands(readyClient.user.id), {
      body: commandData,
    });
    console.log('✅ ลงทะเบียนคำสั่งครบทุกคำสั่งเรียบร้อย!');
  } catch (error) {
    console.error('❌ ลงทะเบียนคำสั่งไม่สำเร็จ:', error);
  }

  setInterval(async () => {
    if (mongoose.connection.readyState !== 1) return;

    if (!isPayrollRunning) {
      isPayrollRunning = true;
      try {
        await runAutomatedPayrollAndTax(readyClient);
      } catch (err) {
        console.error('Payroll/Tax auto-run error:', err);
      } finally {
        isPayrollRunning = false;
      }
    }

    runAutomatedLotteryDraws(readyClient).catch((err) =>
      console.error('Lottery auto-draw error:', err)
    );
  }, 60 * 1000);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      const command = commands.get(interaction.commandName);
      if (command) await command.execute(interaction);
      return;
    }

    if (interaction.customId?.startsWith('hub_btn_')) {
      await handlePlayerMenuInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('setup_')) {
      await handleSetupInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('char_')) {
      await handleCharInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('profile_')) {
      await handleProfileInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('bag_')) {
      await handleBagInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('shop_')) {
      await handleShopInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('gamble_')) {
      await handleGambleInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('phone_')) {
      await handlePhoneInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('staff_')) {
      await handleStaffInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('dice_')) {
      await handleDiceInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('lottery_')) {
      await handleLotteryInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('pet_')) {
      await handlePetInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('payroll_')) {
      await handlePayrollInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('daily_')) {
      await handleDailyInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('mission_')) {
      await handleMissionInteraction(interaction);
      return;
    }

    if (interaction.customId?.startsWith('travel_')) {
      await handleTravelInteraction(interaction);
      return;
    }

    if (interaction.isUserSelectMenu() && interaction.customId === 'eco_select_target') {
      selectedTargets.set(interaction.user.id, interaction.values[0]);
      await interaction.deferUpdate();
      return;
    }

    if (interaction.isButton()) {
      if (interaction.customId === 'eco_btn_refresh') {
        const container = await buildMoneyPanel(interaction);
        await interaction.update({
          components: [container],
          flags: [MessageFlags.IsComponentsV2],
        });
        return;
      }

      if (interaction.customId === 'eco_btn_transfer') {
        const targetUserId = selectedTargets.get(interaction.user.id);
        if (!targetUserId) {
          return interaction.reply({
            content: '⚠️ กรุณาเลือกผู้เล่นเป้าหมายในช่องด้านบนก่อนกดปุ่ม',
            flags: [MessageFlags.Ephemeral],
          });
        }

        const modal = new ModalBuilder()
          .setCustomId(`eco_modal:transfer:${targetUserId}`)
          .setTitle('💸 โอนเงินให้ตัวละครอื่น')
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

    if (interaction.isModalSubmit() && interaction.customId.startsWith('eco_modal:transfer:')) {
      const targetUserId = interaction.customId.replace('eco_modal:transfer:', '');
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

      const senderChar = await getActiveCharacter(guildId, interaction.user.id, interaction.member);
      if (!senderChar) {
        return interaction.reply({ content: '❌ กรุณาลงทะเบียนตัวละครด้วย `/ตัวละคร` ก่อน', flags: [MessageFlags.Ephemeral] });
      }

      const targetMember = await interaction.guild.members.fetch(targetUserId).catch(() => null);
      const targetChar = await getActiveCharacter(guildId, targetUserId, targetMember);
      if (!targetChar) {
        return interaction.reply({
          content: `❌ <@${targetUserId}> ยังไม่มีตัวละครที่ผ่านการอนุมัติ`,
          flags: [MessageFlags.Ephemeral],
        });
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