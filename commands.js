const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

module.exports = [
  new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Post the support ticket panel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption(option => option
      .setName('category')
      .setDescription('Category where new tickets will be created')
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(false))
    .addRoleOption(option => option
      .setName('staff_role')
      .setDescription('Role that can view and manage tickets')
      .setRequired(false)),
];
