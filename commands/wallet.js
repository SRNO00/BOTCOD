import {
  SlashCommandBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  UserSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';
import CharacterWallet from '../models/CharacterWallet.js';
import { getActiveCharacter } from './char.js';

export async function buildMoneyPanel(interaction) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;

  const config = await GuildConfig.findOne({ guildId });
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

 // เปลี่ยนจาก getActiveCharacter(guildId, userId) เป็น:
const activeChar = await getActiveCharacter(guildId, userId, interaction.member);

  let wallet = await CharacterWallet.findOne({ characterId: activeChar._id, guildId });
  if (!wallet) {
    wallet = await CharacterWallet.create({
      characterId: activeChar._id,
      userId,
      guildId,
      balance: 0,
    });
  }

  return new ContainerBuilder()
    .setAccentColor(0x3b82f6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### ${currencyIcon} กระเป๋าเงินของตัวละคร: ${activeChar.name}\n` +
          `💰 **ยอดคงเหลือ:** \`${wallet.balance.toLocaleString()}\` ${currencyName}\n` +
          `-# ผู้เล่น: ${interaction.member.displayName}`
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('eco_select_target')
          .setPlaceholder('เลือกผู้เล่นเป้าหมายที่ต้องการโอนเงินให้...')
          .setMinValues(1)
          .setMaxValues(1)
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('eco_btn_refresh')
          .setLabel('🔄 รีเฟรชยอดเงิน')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('eco_btn_transfer')
          .setLabel('💸 โอนเงินให้ผู้ที่เลือก')
          .setStyle(ButtonStyle.Success)
      )
    );
}

export default {
  data: new SlashCommandBuilder()
    .setName('กระเป๋าเงิน')
    .setDescription('เปิดหน้าต่างกระเป๋าเงินของตัวละครปัจจุบัน'),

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
        content: `🚫 เฉพาะผู้ที่มี **ยศผู้เล่น** (<@&${config.playerRoleId}>) หรือ **ยศสตาฟ** เท่านั้นที่ใช้งานกระเป๋าเงินได้`,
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

    const container = await buildMoneyPanel(interaction);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};