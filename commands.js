const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

module.exports = [
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('Show the bot command guide.'),

  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check the bot response and connection latency.'),

  new SlashCommandBuilder()
    .setName('server-info')
    .setDescription('Show useful information about this server.'),

  new SlashCommandBuilder()
    .setName('user-info')
    .setDescription('Show information about a server member.')
    .addUserOption(option => option
      .setName('user')
      .setDescription('Member to inspect; defaults to you.')
      .setRequired(false)),

  new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Delete recent messages from this channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption(option => option
      .setName('amount')
      .setDescription('Number of recent messages to delete (1–99)')
      .setMinValue(1)
      .setMaxValue(99)
      .setRequired(true)),

  new SlashCommandBuilder()
    .setName('add')
    .setDescription('Get a link to add Flow Launcher Bot to a server.'),

  new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Save a backup of this server structure.'),

  new SlashCommandBuilder()
    .setName('build')
    .setDescription('Restore missing roles and channels from the latest backup.'),

  new SlashCommandBuilder()
    .setName('rizz-ai')
    .setDescription('Get a random, friendly pickup line.'),

  new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Post the support ticket panel.')
    .addRoleOption(option => option
      .setName('staff_role')
      .setDescription('Role that can view and manage tickets')
      .setRequired(false)),

  new SlashCommandBuilder()
    .setName('honeypot')
    .setDescription('Post the honeypot warning panel.'),

  new SlashCommandBuilder()
    .setName('rules')
    .setDescription('Post the server rules panel.'),
];
