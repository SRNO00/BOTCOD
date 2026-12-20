import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { useMainPlayer, useQueue, QueryType } from 'discord-player';

export default {
  data: new SlashCommandBuilder()
    .setName('เพลง')
    .setDescription('ระบบเปิดเพลงในห้องเสียง')
    .addSubcommand((sub) =>
      sub
        .setName('เล่น')
        .setDescription('ค้นหาหรือวางลิงก์เพลงเพื่อเปิด')
        .addStringOption((opt) =>
          opt
            .setName('query')
            .setDescription('ชื่อเพลง หรือลิงก์ (SoundCloud / ไฟล์เสียง)')
            .setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('ข้าม').setDescription('ข้ามเพลงที่กำลังเล่น'))
    .addSubcommand((sub) => sub.setName('พัก').setDescription('หยุดพัก / เล่นต่อ'))
    .addSubcommand((sub) => sub.setName('หยุด').setDescription('หยุดเพลงและล้างคิวทั้งหมด'))
    .addSubcommand((sub) => sub.setName('คิว').setDescription('ดูรายการคิวเพลงปัจจุบัน'))
    .addSubcommand((sub) =>
      sub
        .setName('เสียง')
        .setDescription('ปรับระดับความดัง (0-100)')
        .addIntegerOption((opt) =>
          opt.setName('level').setDescription('ระดับเสียง').setMinValue(0).setMaxValue(100).setRequired(true)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const player = useMainPlayer();

    if (sub === 'เล่น') {
      const voiceChannel = interaction.member?.voice?.channel;
      if (!voiceChannel) {
        return interaction.reply({
          content: '⚠️ กรุณาเข้าห้องเสียงก่อนใช้คำสั่งนี้ครับ',
          flags: [MessageFlags.Ephemeral],
        });
      }

      let query = interaction.options.getString('query', true);
      await interaction.deferReply();

      // แปลงลิงก์ย่อ on.soundcloud.com จากแอปมือถือให้เป็นลิงก์เต็มอัตโนมัติ
      if (/^https?:\/\/on\.soundcloud\.com\//i.test(query)) {
        try {
          const res = await fetch(query, { redirect: 'follow' });
          if (res.url) {
            query = res.url.split('?')[0];
          }
        } catch (e) {
          console.error('Expand SoundCloud URL failed:', e);
        }
      }

      const isUrl = /^https?:\/\//i.test(query);

      try {
        const { track } = await player.play(voiceChannel, query, {
          searchEngine: isUrl ? QueryType.AUTO : QueryType.SOUNDCLOUD_SEARCH,
          nodeOptions: {
            metadata: { channel: interaction.channel },
            volume: 60,
            leaveOnEmpty: true,
            leaveOnEmptyCooldown: 60_000,
            leaveOnEnd: true,
            leaveOnEndCooldown: 60_000,
            skipFFmpeg: false,
          },
        });

        return interaction.editReply({
          content: `✅ เพิ่มเพลงลงคิวแล้ว: **${track.title}** (\`${track.duration}\`)`,
        });
      } catch (err) {
        console.error('Music play error:', err);
        return interaction.editReply({
          content: '❌ ไม่สามารถเล่นเพลงนี้ได้ (ลองค้นหาเป็นชื่อเพลง หรือใช้ลิงก์ SoundCloud / ไฟล์เสียงแทนครับ)',
        });
      }
    }

    const queue = useQueue(interaction.guild.id);
    if (!queue || !queue.currentTrack) {
      return interaction.reply({
        content: 'ℹ️ ตอนนี้ไม่มีเพลงกำลังเล่นอยู่',
        flags: [MessageFlags.Ephemeral],
      });
    }

    if (sub === 'ข้าม') {
      queue.node.skip();
      return interaction.reply('⏭️ ข้ามเพลงปัจจุบันเรียบร้อยแล้ว!');
    }

    if (sub === 'พัก') {
      const paused = queue.node.isPaused();
      queue.node.setPaused(!paused);
      return interaction.reply(paused ? '▶️ เล่นเพลงต่อแล้วครับ' : '⏸️ หยุดพักเพลงชั่วคราวแล้ว');
    }

    if (sub === 'หยุด') {
      queue.delete();
      return interaction.reply('⏹️ หยุดเล่นเพลงและล้างคิวทั้งหมดแล้วครับ');
    }

    if (sub === 'คิว') {
      const current = queue.currentTrack;
      const upcoming = queue.tracks.toArray().slice(0, 10);
      const list = upcoming.length
        ? upcoming.map((t, i) => `**${i + 1}.** ${t.title} (\`${t.duration}\`)`).join('\n')
        : '*ไม่มีเพลงถัดไปในคิว*';

      return interaction.reply(
        `🎧 **กำลังเล่น:** ${current?.title || '-'} (\`${current?.duration || '0:00'}\`)\n\n**คิวถัดไป:**\n${list}`
      );
    }

    if (sub === 'เสียง') {
      const level = interaction.options.getInteger('level', true);
      queue.node.setVolume(level);
      return interaction.reply(`🔊 ปรับระดับเสียงเป็น **${level}%** เรียบร้อยแล้ว!`);
    }
  },
};