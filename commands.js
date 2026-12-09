const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

module.exports = [
  new SlashCommandBuilder()
    .setName('rizz-ai')
    .setDescription('Get a random, friendly pickup line.'),

  new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Post the support ticket panel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addRoleOption(option => option
      .setName('staff_role')
      .setDescription('Role that can view and manage tickets')
      .setRequired(false)),

  new SlashCommandBuilder()
    .setName('honeypot')
    .setDescription('Post the honeypot warning panel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName('rules')
    .setDescription('Post the server rules panel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
];
