require('dotenv').config();
const { REST, Routes } = require('discord.js');
const commands = require('./commands');

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !clientId) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID before deploying commands.');
}

const rest = new REST({ version: '10' }).setToken(token);

async function deployCommands() {
  let targetGuildId = guildId;
  if (!targetGuildId) {
    try {
      const welcomeChannel = await rest.get(Routes.channel('1563677773514539108'));
      targetGuildId = welcomeChannel.guild_id || null;
    } catch (error) {
      console.warn('Could not find the welcome channel for instant server command registration; using global commands.', error);
    }
  }

  const route = targetGuildId
    ? Routes.applicationGuildCommands(clientId, targetGuildId)
    : Routes.applicationCommands(clientId);
  if (targetGuildId) {
    await rest.put(Routes.applicationCommands(clientId), { body: [] });
  }
  const data = await rest.put(route, { body: commands.map(command => command.toJSON()) });
  console.log(`Registered ${data.length} command(s)${targetGuildId ? ` in server ${targetGuildId}` : ' globally'}.`);
}

deployCommands().catch(error => {
  console.error('Could not register commands:', error);
  process.exitCode = 1;
});
