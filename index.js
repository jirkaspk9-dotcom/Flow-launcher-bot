require('dotenv').config();
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SeparatorBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const commands = require('./commands');

const { DISCORD_TOKEN: token, DISCORD_CLIENT_ID: clientId, DISCORD_GUILD_ID: guildId } = process.env;
if (!token || !clientId) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID in your environment.');
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});
const creatingTickets = new Set();
const TICKET_TYPES = [
  { id: 'general', slug: 'general', emoji: '💬', title: 'General Support',
    description: 'Get help with the launcher or hack client.',
    prompt: 'Tell us whether you need help with the launcher or hack client, and describe the issue.' },
  { id: 'bug', slug: 'bug', emoji: '🐛', title: 'Bug Report',
    description: 'Report a bug or something that is not working correctly.',
    prompt: 'Describe what happened, what you expected, and how staff can reproduce the bug.' },
  { id: 'media', slug: 'media', emoji: '🎬', title: 'Media',
    description: 'Media rank, partnerships, and content questions.',
    prompt: 'Tell us about your media question, partnership, or content request.' },
];

client.once(Events.ClientReady, async readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}.`);
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);
  try {
    await new REST({ version: '10' }).setToken(token).put(route, {
      body: commands.map(command => command.toJSON()),
    });
    console.log('Registered slash commands.');
  } catch (error) {
    console.error('Could not register slash commands:', error);
  }
});

const LINK_PATTERN = /(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b(?:\/\S*)?/i;
const EMAIL_PATTERN = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi;

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot || !message.channel.isTextBased()) return;

  const textWithoutEmails = message.content.replace(EMAIL_PATTERN, '');
  if (!LINK_PATTERN.test(textWithoutEmails)) return;

  await message.delete().catch(error => {
    console.error('Could not delete a link message:', error);
  });

  try {
    const warning = await message.channel.send({
      content: message.author.toString() + " Links aren't allowed here.",
      allowedMentions: { users: [message.author.id] },
    });
    const deleteTimer = setTimeout(() => warning.delete().catch(() => {}), 5_000);
    deleteTimer.unref?.();
  } catch (error) {
    console.error('Could not send the link warning:', error);
  }
});

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isChatInputCommand() && interaction.commandName === 'ticket-panel') {
    if (!interaction.inGuild() || !interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: 'Only server administrators can post the ticket panel.', ephemeral: true });
      return;
    }

    const category = interaction.options.getChannel('category');
    const staffRole = interaction.options.getRole('staff_role');
    const panel = new ContainerBuilder()
      .setAccentColor(0x3498db)
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          '## 🎫 Support\nNeed a hand? Pick a category and open a ticket.\n\n*Please open one ticket at a time.*',
        ),
      );

    for (const type of TICKET_TYPES) {
      panel
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`**${type.emoji} ${type.title}**\n${type.description}`),
        )
        .addActionRowComponents(
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`ticket:open:${type.id}:${category?.id || 'none'}:${staffRole?.id || 'none'}`)
              .setLabel('Open')
              .setStyle(ButtonStyle.Primary),
          ),
        );
    }

    await interaction.channel.send({
      components: [panel],
      flags: MessageFlags.IsComponentsV2,
    });
    await interaction.reply({ content: 'The ticket panel has been posted.', ephemeral: true });
    return;
  }

  if (!interaction.isButton() || !interaction.inGuild()) return;

  const openMatch = /^ticket:open:(general|bug|media):(\d+|none):(\d+|none)$/.exec(interaction.customId);
  if (openMatch) {
    const [, typeId, categoryId, staffRoleId] = openMatch;
    const ticketType = TICKET_TYPES.find(type => type.id === typeId);
    const lockKey = `${interaction.guildId}:${interaction.user.id}`;
    if (creatingTickets.has(lockKey)) {
      await interaction.reply({ content: 'Your ticket is being created. Please wait a moment.', ephemeral: true });
      return;
    }

    creatingTickets.add(lockKey);
    await interaction.deferReply({ ephemeral: true });
    try {
      const existing = interaction.guild.channels.cache.find(channel =>
        channel.type === ChannelType.GuildText &&
        channel.topic === `ticket-owner:${interaction.user.id}`,
      );
      if (existing) {
        await interaction.editReply(`You already have an open ticket: ${existing}`);
        return;
      }

      const safeName = interaction.user.username
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 80) || 'member';
      const permissionOverwrites = [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel],
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels,
          ],
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
          ],
        },
      ];
      if (staffRoleId !== 'none') {
        permissionOverwrites.push({
          id: staffRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        });
      }

      const ticket = await interaction.guild.channels.create({
        name: `ticket-${ticketType.slug}-${safeName}`,
        type: ChannelType.GuildText,
        topic: `ticket-owner:${interaction.user.id}`,
        ...(categoryId !== 'none' ? { parent: categoryId } : {}),
        permissionOverwrites,
        reason: `${ticketType.title} ticket opened by ${interaction.user.tag}`,
      });
      const closeButton = new ButtonBuilder()
        .setCustomId(`ticket:close:${interaction.user.id}:${staffRoleId}`)
        .setLabel('Close ticket')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger);
      const welcome = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle(`${ticketType.emoji} ${ticketType.title}`)
        .setDescription(`${ticketType.prompt} A staff member will reply as soon as possible.`)
        .setFooter({ text: 'You can close this ticket when your issue is resolved.' });

      await ticket.send({
        content: `${interaction.user}${staffRoleId !== 'none' ? ` <@&${staffRoleId}>` : ''}`,
        embeds: [welcome],
        components: [new ActionRowBuilder().addComponents(closeButton)],
        allowedMentions: {
          users: [interaction.user.id],
          roles: staffRoleId === 'none' ? [] : [staffRoleId],
        },
      });
      await interaction.editReply(`Your ticket is ready: ${ticket}`);
    } catch (error) {
      console.error('Ticket creation failed:', error);
      await interaction.editReply('Could not create your ticket. Please contact a server administrator.');
    } finally {
      creatingTickets.delete(lockKey);
    }
    return;
  }

  const closeMatch = /^ticket:close:(\d+):(\d+|none)$/.exec(interaction.customId);
  if (!closeMatch) return;

  const [, ownerId, staffRoleId] = closeMatch;
  const isOwner = interaction.user.id === ownerId;
  const isStaff = staffRoleId !== 'none' && interaction.member.roles.cache.has(staffRoleId);
  const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
  if (!isOwner && !isStaff && !isAdmin) {
    await interaction.reply({ content: 'Only the ticket creator or server staff can close this ticket.', ephemeral: true });
    return;
  }
  if (interaction.channel?.topic !== `ticket-owner:${ownerId}`) {
    await interaction.reply({ content: 'This ticket is already closed or is no longer valid.', ephemeral: true });
    return;
  }

  try {
    await interaction.deferUpdate();
    await interaction.channel.permissionOverwrites.edit(ownerId, {
      SendMessages: false,
      AttachFiles: false,
      EmbedLinks: false,
    });
    const baseName = interaction.channel.name.replace(/^ticket-/, '').replace(/^closed-/, '');
    await interaction.channel.setName(`closed-${baseName}`.slice(0, 100));
    await interaction.channel.setTopic(`ticket-closed:${ownerId}`);
    await interaction.message.edit({
      content: '🔒 This ticket has been closed.',
      embeds: [],
      components: [],
    });
    await interaction.channel.send('This ticket is closed. Staff can delete the channel when the conversation is no longer needed.');
  } catch (error) {
    console.error('Ticket close failed:', error);
    await interaction.followUp({ content: 'Could not close this ticket. Please contact a server administrator.', ephemeral: true }).catch(() => {});
  }
});

client.login(token).catch(error => {
  console.error('Could not log in to Discord:', error);
  process.exitCode = 1;
});
