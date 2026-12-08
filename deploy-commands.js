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
const route = guildId
  ? Routes.applicationGuildCommands(clientId, guildId)
  : Routes.applicationCommands(clientId);

rest.put(route, { body: commands.map(command => command.toJSON()) })
  .then(data => console.log(`Registered ${data.length} command(s).`))
  .catch(error => {
    console.error('Could not register commands:', error);
    process.exitCode = 1;
  });
