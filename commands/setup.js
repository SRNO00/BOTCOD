import {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  ActionRowBuilder,
  RoleSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  ChannelType,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from 'discord.js';
import GuildConfig from '../models/GuildConfig.js';

export async function buildSetupPanel(guildId, bannerMsg = '') {
  const config = await GuildConfig.findOne({ guildId });

  const staffRoleText = config?.staffRoleId ? `<@&${config.staffRoleId}>` : '❌ *ยังไม่ได้เลือก*';
  const playerRoleText = config?.playerRoleId ? `<@&${config.playerRoleId}>` : '❌ *ยังไม่ได้เลือก*';
  const phoneRoleText = config?.phoneRoleId ? `<@&${config.phoneRoleId}>` : '⚪ *ไม่ได้กำหนด (ทุกคนที่ใช้โทรศัพท์ได้)*';
  const approvalChannelText = config?.approvalChannelId ? `<#${config.approvalChannelId}>` : '❌ *ยังไม่ได้เลือก*';
  const phoneLogText = config?.phoneLogChannelId ? `<#${config.phoneLogChannelId}>` : '⚪ *ไม่ได้กำหนด*';
  const currencyName = config?.currencyName || 'เหรียญทอง';
  const currencyIcon = config?.currencyIcon || '🪙';

  const isReady = Boolean(config?.staffRoleId && config?.playerRoleId && config?.approvalChannelId);
  const statusBadge = isReady
    ? '🟢 **พร้อมใช้งานครบถ้วน!**'
    : '🟡 **กรุณาเลือก ยศสตาฟ, ยศผู้เล่น และ ห้องอนุมัติตัวละคร ให้ครบเพื่อเปิดใช้งานระบบ**';

  let content =
    `### ⚙️ ตั้งค่าระบบเซิร์ฟเวอร์โรลเพลย์\n` +
    `${statusBadge}\n\n` +
    `**🎭 การตั้งค่ายศ (Roles)**\n` +
    `• **ยศสตาฟ (Staff):** ${staffRoleText}\n` +
    `• **ยศผู้เล่น (Player):** ${playerRoleText}\n` +
    `• **ยศโทรศัพท์ (Phone - ไม่บังคับ):** ${phoneRoleText}\n\n` +
    `**📢 การตั้งค่าห้องแชท (Channels)**\n` +
    `• **ห้องอนุมัติตัวละคร:** ${approvalChannelText}\n` +
    `• **ห้องประวัติโทรศัพท์ (Log - ไม่บังคับ):** ${phoneLogText}\n\n` +
    `**💰 การตั้งค่าสกุลเงินหลัก**\n` +
    `• **สกุลเงิน:** ${currencyIcon} **${currencyName}**`;

  if (bannerMsg) {
    content += `\n\n${bannerMsg}`;
  }

  const container = new ContainerBuilder()
    .setAccentColor(isReady ? 0x10b981 : 0xf59e0b)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    );

  // 1. เลือกยศสตาฟ
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId('setup_role_staff')
        .setPlaceholder('1️⃣ เลือก [ยศสตาฟ] (จำเป็น)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 2. เลือกยศผู้เล่น
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId('setup_role_player')
        .setPlaceholder('2️⃣ เลือก [ยศผู้เล่น] (จำเป็น)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 3. เลือกห้องอนุมัติตัวละคร
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('setup_channel_approval')
        .setPlaceholder('3️⃣ เลือก [ห้องอนุมัติตัวละคร] (จำเป็น)')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 4. เลือกยศโทรศัพท์ (ไม่บังคับ)
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId('setup_role_phone')
        .setPlaceholder('4️⃣ เลือก [ยศโทรศัพท์] (ไม่บังคับ)')
        .setMinValues(1)
        .setMaxValues(1)
    )
  );

  // 5. ปุ่มตั้งค่าสกุลเงิน + ตั้งห้อง Log โทรศัพท์ + ล้างค่าเสริม
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('setup_btn_currency')
        .setLabel('🪙 ตั้งชื่อสกุลเงิน & อิโมจิ')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('setup_btn_phone_log')
        .setLabel('📞 เลือกห้อง Log โทรศัพท์')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('setup_btn_clear_optional')
        .setLabel('🧹 ล้างค่ายศ/ห้องโทรศัพท์')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  return container;
}

export async function handleSetupInteraction(interaction) {
  if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({
      content: '🚫 เฉพาะผู้ที่มีสิทธิ์ **Administrator** ของเซิร์ฟเวอร์เท่านั้นที่ตั้งค่าได้',
      flags: [MessageFlags.Ephemeral],
    });
  }

  const guildId = interaction.guild.id;

  // เลือกยศต่างๆ
  if (interaction.isRoleSelectMenu()) {
    const roleId = interaction.values[0];
    let updateField = {};
    let label = '';

    if (interaction.customId === 'setup_role_staff') {
      updateField = { staffRoleId: roleId };
      label = `✅ บันทึก **ยศสตาฟ** เป็น <@&${roleId}> เรียบร้อยแล้ว`;
    } else if (interaction.customId === 'setup_role_player') {
      updateField = { playerRoleId: roleId };
      label = `✅ บันทึก **ยศผู้เล่น** เป็น <@&${roleId}> เรียบร้อยแล้ว`;
    } else if (interaction.customId === 'setup_role_phone') {
      updateField = { phoneRoleId: roleId };
      label = `✅ บันทึก **ยศโทรศัพท์** เป็น <@&${roleId}> เรียบร้อยแล้ว`;
    }

    await GuildConfig.findOneAndUpdate(
      { guildId },
      { $set: updateField },
      { upsert: true, new: true }
    );

    const container = await buildSetupPanel(guildId, label);
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }

  // เลือกห้องแชทต่างๆ
  if (interaction.isChannelSelectMenu()) {
    const channelId = interaction.values[0];

    if (interaction.customId === 'setup_channel_approval') {
      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { approvalChannelId: channelId } },
        { upsert: true, new: true }
      );
      const container = await buildSetupPanel(guildId, `✅ บันทึก **ห้องอนุมัติตัวละคร** เป็น <#${channelId}> เรียบร้อยแล้ว`);
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }

    if (interaction.customId === 'setup_channel_phone_log') {
      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { phoneLogChannelId: channelId } },
        { upsert: true, new: true }
      );
      return interaction.update({
        content: `✅ บันทึก **ห้อง Log โทรศัพท์** เป็น <#${channelId}> เรียบร้อยแล้ว! *(กดรีเฟรชหรือพิมพ์ \`/ตั้งค่า\` เพื่อดูหน้าหลัก)*`,
        components: [],
      });
    }
  }

  // ปุ่มกดต่างๆ
  if (interaction.isButton()) {
    if (interaction.customId === 'setup_btn_currency') {
      const config = await GuildConfig.findOne({ guildId });
      const modal = new ModalBuilder()
        .setCustomId('setup_modal_currency')
        .setTitle('🪙 ตั้งชื่อสกุลเงินและอิโมจิ')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('currency_name')
              .setLabel('ชื่อสกุลเงิน (เช่น เหรียญทอง, บาท, เครดิต)')
              .setStyle(TextInputStyle.Short)
              .setValue(config?.currencyName || 'เหรียญทอง')
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('currency_icon')
              .setLabel('อิโมจิสกุลเงิน (เช่น 🪙, 💵, 💎)')
              .setStyle(TextInputStyle.Short)
              .setValue(config?.currencyIcon || '🪙')
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'setup_btn_phone_log') {
      const select = new ChannelSelectMenuBuilder()
        .setCustomId('setup_channel_phone_log')
        .setPlaceholder('เลือกห้องสำหรับเก็บ Log การโทร/แชทโทรศัพท์...')
        .setChannelTypes(ChannelType.GuildText)
        .setMinValues(1)
        .setMaxValues(1);

      return interaction.reply({
        content: '📞 เลือกห้องแชทสำหรับเก็บประวัติโทรศัพท์ (Log):',
        components: [new ActionRowBuilder().addComponents(select)],
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (interaction.customId === 'setup_btn_clear_optional') {
      await GuildConfig.findOneAndUpdate(
        { guildId },
        { $set: { phoneRoleId: null, phoneLogChannelId: null } },
        { upsert: true }
      );
      const container = await buildSetupPanel(guildId, '🧹 ล้างค่ายศโทรศัพท์และห้อง Log โทรศัพท์เรียบร้อยแล้ว');
      return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
    }
  }

  // บันทึกสกุลเงินจาก Modal
  if (interaction.isModalSubmit() && interaction.customId === 'setup_modal_currency') {
    const currencyName = interaction.fields.getTextInputValue('currency_name').trim().slice(0, 30) || 'เหรียญทอง';
    const currencyIcon = interaction.fields.getTextInputValue('currency_icon').trim().slice(0, 20) || '🪙';

    await GuildConfig.findOneAndUpdate(
      { guildId },
      { $set: { currencyName, currencyIcon } },
      { upsert: true, new: true }
    );

    const container = await buildSetupPanel(
      guildId,
      `✅ อัปเดตสกุลเงินเป็น ${currencyIcon} **${currencyName}** เรียบร้อยแล้ว`
    );
    return interaction.update({ components: [container], flags: [MessageFlags.IsComponentsV2] });
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName('ตั้งค่า')
    .setDescription('เปิดแผงตั้งค่าเซิร์ฟเวอร์ (เลือกยศสตาฟ, ยศผู้เล่น, ห้องอนุมัติ และสกุลเงิน)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    const container = await buildSetupPanel(interaction.guild.id);
    return interaction.reply({
      components: [container],
      flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    });
  },
};