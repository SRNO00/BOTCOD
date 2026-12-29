import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { useMainPlayer, useQueue, QueryType } from 'discord-player';

// แปลงลิงก์ YouTube / Spotify เป็น "ชื่อเพลง + ศิลปิน" เพื่อนำไปค้นหาบน SoundCloud แทน
async function resolveLinkToSearchQuery(url) {
  try {
    // YouTube oEmbed
    if (/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(url)) {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
      const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        const title = data.title || '';
        const author = data.author_name ? data.author_name.replace(/\s*-\s*Topic$/i, '') : '';
        return `${title} ${author}`.trim() || url;
      }
    }

    // Spotify oEmbed
    if (/^https?:\/\/open\.spotify\.com\//i.test(url)) {
      const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`;
      const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const data = await res.json();
        return (data.title || '').trim() || url;
      }
    }
  } catch (e) {
    console.error('[Music Bridge] Convert URL failed:', e.message);
  }
  return null;
}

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
            .setDescription('ชื่อเพลง หรือลิงก์ (YouTube / Spotify / SoundCloud)')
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
          opt
            .setName('level')
            .setDescription('ระดับเสียง')
            .setMinValue(0)
            .setMaxValue(100)
            .setRequired(true)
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

      let query = interaction.options.getString('query', true).trim();
      let bridgedNote = '';
      await interaction.deferReply();

      // 1) แปลงลิงก์ย่อ on.soundcloud.com จากแอปมือถือให้เป็นลิงก์เต็มอัตโนมัติ
      if (/^https?:\/\/on\.soundcloud\.com\//i.test(query)) {
        try {
          const res = await fetch(query, { redirect: 'follow', signal: AbortSignal.timeout(5000) });
          if (res.url) {
            query = res.url.split('?')[0];
          }
        } catch (e) {
          console.error('Expand SoundCloud URL failed:', e.message);
        }
      }

      // 2) ถ้านำลิงก์ YouTube / Spotify มาวาง ให้แปลงเป็นชื่อเพลงแล้วค้นหาผ่าน SoundCloud
      let searchEngine = QueryType.SOUNDCLOUD_SEARCH;
      if (/^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(query) || /^https?:\/\/open\.spotify\.com\//i.test(query)) {
        const converted = await resolveLinkToSearchQuery(query);
        if (converted) {
          query = converted;
          searchEngine = QueryType.SOUNDCLOUD_SEARCH;
          bridgedNote = `\n🔄 *แปลงลิงก์เป็นคำค้นหา SoundCloud: \`${converted}\`*`;
        } else {
          searchEngine = QueryType.AUTO;
        }
      } else if (/^https?:\/\/(www\.|m\.)?soundcloud\.com\//i.test(query)) {
        searchEngine = QueryType.AUTO;
      } else if (/^https?:\/\//i.test(query)) {
        searchEngine = QueryType.AUTO;
      }

      try {
        const { track } = await player.play(voiceChannel, query, {
          searchEngine,
          fallbackSearchEngine: QueryType.SOUNDCLOUD_SEARCH,
          nodeOptions: {
            metadata: { channel: interaction.channel },
            volume: 60,
            bufferingTimeout: 3000,
            leaveOnEmpty: true,
            leaveOnEmptyCooldown: 60_000,
            leaveOnEnd: true,
            leaveOnEndCooldown: 60_000,
            skipFFmpeg: false,
          },
        });

        return interaction.editReply({
          content: `✅ เพิ่มเพลงลงคิวแล้ว: **${track.title}** (\`${track.duration}\`) • *${track.source || 'audio'}*${bridgedNote}`,
        });
      } catch (err) {
        console.error('Music play error:', err);
        return interaction.editReply({
          content: '❌ ไม่สามารถเล่นเพลงนี้ได้ (ลองค้นหาเป็นชื่อเพลง หรือใช้ลิงก์ SoundCloud แทนครับ)',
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
