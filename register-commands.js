const { REST, Routes, SlashCommandBuilder } = require('discord.js');
require('dotenv').config();

const commands = [
  new SlashCommandBuilder()
    .setName('recall')
    .setDescription('查詢筆記 — 用關鍵字搜尋過去記錄的訊息')
    .addStringOption(option =>
      option
        .setName('keyword')
        .setDescription('搜尋關鍵字（例如：統計、滑雪、報價）')
        .setRequired(true)
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName('ask')
    .setDescription('向大腦提問 — 機器人會根據所有筆記來回答你的問題')
    .addStringOption(option =>
      option
        .setName('question')
        .setDescription('你的問題（例如：我查過哪些滑雪場？）')
        .setRequired(true)
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName('wiki-rebuild')
    .setDescription('重建 Wiki 概念索引 — 將所有既有筆記重新編譯成概念頁')
    .toJSON(),
  new SlashCommandBuilder()
    .setName('lint')
    .setDescription('檢查第二大腦 Wiki 索引狀態與孤立筆記')
    .toJSON(),
];

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log('🔄 開始註冊 slash commands...');

    await rest.put(
      Routes.applicationCommands(process.env.CLIENT_ID),
      { body: commands }
    );

    console.log('✅ Slash commands 註冊成功！（全域指令可能需要最多 1 小時生效）');
    console.log('💡 如需即時生效，可改用 guild commands（見 README）');
  } catch (error) {
    console.error('❌ 註冊失敗:', error);
  }
})();
