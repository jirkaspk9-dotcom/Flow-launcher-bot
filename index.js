require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ContainerBuilder,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  REST,
  Routes,
  SeparatorBuilder,
  TextDisplayBuilder,
  SlashCommandBuilder,
} = require('discord.js');

const commands = require('./commands');
const { createServerBackup, buildServerFromBackup } = require('./server-backup');

const { DISCORD_TOKEN: token, DISCORD_CLIENT_ID: clientId, DISCORD_GUILD_ID: guildId } = process.env;

if (!token || !clientId) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID in your environment.');
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.MessageContent,
  ],
});

const creatingTickets = new Set();
const ticketUpdateQueues = new Map();
const requestedTicketRatings = new Set();
const submittedTicketRatings = new Set();
const leavingGuilds = new Set();
const inviteUses = new Map();

// Staff applications
const STAFF_APPLICATIONS_PATH = path.join(__dirname, 'data', 'staff-applications.json');
const STAFF_APPLICATIONS_DEFAULT_CHANNEL_ID = '1583569703442317394';
const STAFF_APPLICATIONS_DECISIONS_PATH = path.join(__dirname, 'data', 'staff-application-decisions.json');
const applicationDrafts = new Map();

// GIF permissions
// Role, které přidáš přes /gif perms role, mohou posílat GIFy.
const GIF_PERMS_PATH = path.join(__dirname, 'data', 'gif-perms.json');
const GIF_HOSTS = ['tenor.com', 'giphy.com', 'klipy.com'];

const TICKET_CATEGORY_ID = '1563684117890076722';
const RULES_CHANNEL_ID = '1563677775045468302';
const HONEYPOT_CHANNEL_ID = '1573806151403835605';
const TICKET_RATINGS_CHANNEL_ID = '1573498937061412947';
const HONEYPOT_DATA_PATH = path.join(__dirname, 'data', 'honeypot-count.json');
const LINK_ALLOWED_ROLE_ID = '1574689652278038548';
const AUTO_ROLE_ID = '1566139769946247168';

const BOT_OWNER_ID = '1512070602394177675';
const BRAND_BLUE = 0x2563EB;
const TICKET_CLOSED_RED = 0xED4245;

// Tyto dva účty mají v Honeypotu úplnou výjimku.
// Jejich zprávy se nesmažou a nedostanou ban.
const HONEYPOT_ALLOWLIST = new Set([
  '1234613537016643718',
  '1512070602394177675',
]);

const BOT_INVITE_PERMISSIONS =
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ViewAuditLog |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.ManageMessages |
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.EmbedLinks |
  PermissionFlagsBits.ReadMessageHistory |
  PermissionFlagsBits.ManageThreads;

const BOT_INVITE_ALLOWLIST = new Set([BOT_OWNER_ID, '1234613537016643718']);

// Příkaz pro nastavení staff applications.
const applicationCommand = new SlashCommandBuilder()
  .setName('application')
  .setDescription('Staff application system')
  .addSubcommand(subcommand => {
    subcommand
      .setName('setup')
      .setDescription('Set up the staff application panel')
      .addChannelOption(option =>
        option
          .setName('submissions_channel')
          .setDescription('Channel where completed applications will be sent')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addStringOption(option =>
        option
          .setName('question_1')
          .setDescription('First application question')
          .setMaxLength(100)
          .setRequired(true),
      );

    for (let i = 2; i <= 8; i++) {
      subcommand.addStringOption(option =>
        option
          .setName(`question_${i}`)
          .setDescription(`Application question ${i}`)
          .setMaxLength(100)
          .setRequired(false),
      );
    }

    return subcommand;
  });

// Příkaz pro nastavení GIF oprávnění: /gif perms role, /gif perms list
const gifCommand = new SlashCommandBuilder()
  .setName('gif')
  .setDescription('GIF permission settings')
  .addSubcommandGroup(group =>
    group
      .setName('perms')
      .setDescription('Manage which roles can send GIFs')
      .addSubcommand(subcommand =>
        subcommand
          .setName('role')
          .setDescription('Add or remove a role that can send GIFs')
          .addRoleOption(option =>
            option
              .setName('role')
              .setDescription('Role to add or remove')
              .setRequired(true),
          )
          .addStringOption(option =>
            option
              .setName('action')
              .setDescription('Add or remove the role (default: add)')
              .addChoices(
                { name: 'Add', value: 'add' },
                { name: 'Remove', value: 'remove' },
              )
              .setRequired(false),
          ),
      )
      .addSubcommand(subcommand =>
        subcommand
          .setName('list')
          .setDescription('Show roles that can send GIFs'),
      ),
  );

function readStaffApplications() {
  try {
    const data = JSON.parse(fs.readFileSync(STAFF_APPLICATIONS_PATH, 'utf8'));

    return data && typeof data === 'object' && !Array.isArray(data)
      ? data
      : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not read staff applications config:', error);
    }

    return {};
  }
}

function writeStaffApplications(data) {
  try {
    fs.mkdirSync(path.dirname(STAFF_APPLICATIONS_PATH), { recursive: true });
    fs.writeFileSync(STAFF_APPLICATIONS_PATH, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('Could not save staff applications config:', error);
    throw error;
  }
}

// Ukládání rozhodnutí o přihláškách.
function readStaffApplicationDecisions() {
  try {
    const data = JSON.parse(fs.readFileSync(STAFF_APPLICATIONS_DECISIONS_PATH, 'utf8'));

    return data && typeof data === 'object' && !Array.isArray(data)
      ? data
      : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not read staff application decisions:', error);
    }

    return {};
  }
}

function writeStaffApplicationDecisions(data) {
  fs.mkdirSync(path.dirname(STAFF_APPLICATIONS_DECISIONS_PATH), { recursive: true });
  fs.writeFileSync(STAFF_APPLICATIONS_DECISIONS_PATH, JSON.stringify(data, null, 2));
}

// GIF oprávnění: uložené role podle serveru.
function readGifPerms() {
  try {
    const data = JSON.parse(fs.readFileSync(GIF_PERMS_PATH, 'utf8'));

    return data && typeof data === 'object' && !Array.isArray(data)
      ? data
      : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not read GIF permissions:', error);
    }

    return {};
  }
}

function writeGifPerms(data) {
  try {
    fs.mkdirSync(path.dirname(GIF_PERMS_PATH), { recursive: true });
    fs.writeFileSync(GIF_PERMS_PATH, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('Could not save GIF permissions:', error);
    throw error;
  }
}

function getGifRoleIds(guildIdToCheck) {
  const roleIds = readGifPerms()[guildIdToCheck];
  return Array.isArray(roleIds) ? roleIds : [];
}

function memberCanSendGifs(member) {
  if (!member?.guild) return false;

  const roleIds = getGifRoleIds(member.guild.id);
  return roleIds.some(roleId => member.roles.cache.has(roleId));
}

// Pozná, jestli je odkaz GIF (Tenor, Giphy, Klipy nebo cokoliv končící na .gif).
function isGifLink(rawLink) {
  try {
    const cleaned = rawLink.replace(/[)>\].,!?]+$/, '');
    const url = new URL(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');

    if (GIF_HOSTS.some(domain => host === domain || host.endsWith(`.${domain}`))) {
      return true;
    }

    return url.pathname.toLowerCase().endsWith('.gif');
  } catch {
    return false;
  }
}

function isGifAttachment(attachment) {
  return attachment.contentType === 'image/gif' ||
    (attachment.name || '').toLowerCase().endsWith('.gif');
}

function buildStaffApplicationPanel() {
  const panel = createFlowEmbed(
    '📋 Staff Applications',
    [
      'Interested in joining the Glow Vanilla staff team?',
      '',
      '**Requirements:**',
      '• 14 years or older',
      '• Mature and professional',
      '• Be able to work 30 hours per week',
      '',
      'If you meet these requirements, click the button below to apply.',
    ].join('\n'),
  )
    .setFooter({ text: 'Glow Vanilla Staff Team  •  Applications' });

  const applyButton = new ButtonBuilder()
    .setCustomId('staffapp:apply')
    .setLabel('Apply')
    .setEmoji('📝')
    .setStyle(ButtonStyle.Primary);

  return {
    embeds: [panel],
    components: [
      new ActionRowBuilder().addComponents(applyButton),
    ],
  };
}

function buildStaffApplicationModal(config, startIndex, part) {
  const modal = new ModalBuilder()
    .setCustomId(`staffapp:submit:${part}`)
    .setTitle(part === 1 ? 'Staff Application' : 'Staff Application - Part 2');

  const questions = config.questions.slice(startIndex, startIndex + 4);

  for (let i = 0; i < questions.length; i++) {
    const questionNumber = startIndex + i + 1;

    const input = new TextInputBuilder()
      .setCustomId(`answer_${questionNumber}`)
      .setLabel(`Question ${questionNumber}`)
      .setPlaceholder(questions[i].slice(0, 100))
      .setStyle(TextInputStyle.Paragraph)
      .setMinLength(1)
      .setMaxLength(1000)
      .setRequired(true);

    modal.addComponents(
      new ActionRowBuilder().addComponents(input),
    );
  }

  return modal;
}

async function sendStaffApplication(guild, user, config, answers) {
  const targetChannel = await guild.channels
    .fetch(config.submissionsChannelId)
    .catch(() => null);

  if (!targetChannel?.isTextBased() || !targetChannel.send) {
    throw new Error('The configured application submissions channel is unavailable.');
  }

  const application = createFlowEmbed(
    '📨 New Staff Application',
    `A new staff application has been submitted by ${user}.`,
  )
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .addFields(
      {
        name: 'Applicant',
        value: `${user.tag}\n${user.id}`,
        inline: false,
      },
    )
    .setFooter({ text: 'Glow Vanilla Staff Applications' });

  for (let i = 0; i < config.questions.length; i++) {
    application.addFields({
      name: `${i + 1}. ${config.questions[i]}`.slice(0, 256),
      value: (answers[i] || 'No answer').slice(0, 1024),
      inline: false,
    });
  }

  const acceptButton = new ButtonBuilder()
    .setCustomId(`staffapp:decision:accept:${user.id}`)
    .setLabel('Accept')
    .setEmoji('✅')
    .setStyle(ButtonStyle.Success);

  const declineButton = new ButtonBuilder()
    .setCustomId(`staffapp:decision:decline:${user.id}`)
    .setLabel('Decline')
    .setEmoji('❌')
    .setStyle(ButtonStyle.Danger);

  await targetChannel.send({
    content: `📋 New application from ${user}`,
    embeds: [application],
    components: [
      new ActionRowBuilder().addComponents(acceptButton, declineButton),
    ],
    allowedMentions: {
      users: [user.id],
    },
  });
}

// Zpracování Accept / Decline.
async function handleStaffApplicationDecision(interaction, decision, applicantId) {
  const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
  const isOwner = interaction.user.id === BOT_OWNER_ID;

  if (!isAdmin && !isOwner) {
    await interaction.reply({
      content: 'Only server administrators can accept or decline staff applications.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const decisions = readStaffApplicationDecisions();
  const existingDecision = decisions[interaction.message.id];

  if (existingDecision) {
    await interaction.reply({
      content: `This application has already been ${existingDecision.decision}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const applicant = await client.users.fetch(applicantId).catch(() => null);

  if (!applicant) {
    await interaction.reply({
      content: 'Could not find the applicant. The decision was not processed.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const decisionText = decision === 'accept' ? 'accepted' : 'declined';

  // Zaznamenáme rozhodnutí, aby nemohlo dojít k opakovanému rozhodnutí.
  decisions[interaction.message.id] = {
    decision: decisionText,
    applicantId,
    moderatorId: interaction.user.id,
    decidedAt: new Date().toISOString(),
  };

  writeStaffApplicationDecisions(decisions);

  await interaction.deferUpdate();

  let dmSent = false;

  try {
    if (decision === 'accept') {
      const acceptedMessage = createFlowEmbed(
        '🎉 Your Staff Application Has Been Accepted!',
        [
          'Congratulations!',
          '',
          'Your staff application for the **Glow Vanilla** staff team has been accepted.',
          'Welcome to the team! We are happy to have you with us.',
          '',
          'A member of the management team will contact you with further information.',
        ].join('\n'),
      );

      await applicant.send({ embeds: [acceptedMessage] });
    } else {
      const declinedMessage = createFlowEmbed(
        'Staff Application Update',
        [
          'Thank you for taking the time to apply for the **Glow Vanilla** staff team.',
          '',
          'Unfortunately, your application has been declined.',
          '',
          '**You can apply again in 2 weeks!**',
          '',
          'We appreciate your interest and wish you the best of luck next time!',
        ].join('\n'),
      );

      await applicant.send({ embeds: [declinedMessage] });
    }

    dmSent = true;
  } catch (error) {
    console.error(`Could not DM application decision to ${applicantId}:`, error);
  }

  const disabledButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`staffapp:decision:accept:${applicantId}`)
      .setLabel('Accept')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`staffapp:decision:decline:${applicantId}`)
      .setLabel('Decline')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(true),
  );

  const originalEmbed = interaction.message.embeds[0];
  const updatedEmbed = originalEmbed
    ? new EmbedBuilder(originalEmbed.toJSON())
    : createFlowEmbed('Staff Application');

  updatedEmbed
    .setColor(decision === 'accept' ? 0x57F287 : 0xED4245)
    .addFields({
      name: 'Application decision',
      value: decision === 'accept'
        ? `✅ Accepted by ${interaction.user}`
        : `❌ Declined by ${interaction.user}`,
      inline: false,
    })
    .setFooter({
      text: `Glow Vanilla Staff Applications  •  ${decisionText.toUpperCase()}`,
    });

  await interaction.message.edit({
    embeds: [updatedEmbed],
    components: [disabledButtons],
  });

  await interaction.followUp({
    content: dmSent
      ? `Application ${decisionText}. The applicant has received a DM.`
      : `Application ${decisionText}, but I could not send the applicant a DM. They may have their DMs disabled.`,
    flags: MessageFlags.Ephemeral,
  });
}

// Bezpečné odpovídání na interakce.
async function safeReply(interaction, content) {
  try {
    if (!interaction.isRepliable()) return;

    const response = {
      content,
      flags: MessageFlags.Ephemeral,
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(response);
    } else {
      await interaction.reply(response);
    }
  } catch (error) {
    if (error.code === 50027 || error.code === 10062) {
      console.warn('Interaction expired or token is invalid.');
      return;
    }

    console.error('Failed to respond to interaction:', error);
  }
}

// Zajistí, že se operace nad jedním ticketem provedou postupně.
// Operace nad různými tickety se navzájem neblokují.
async function runTicketUpdate(channelId, operation) {
  const previous = ticketUpdateQueues.get(channelId) || Promise.resolve();

  let release;
  const current = new Promise(resolve => {
    release = resolve;
  });

  ticketUpdateQueues.set(channelId, current);

  await previous.catch(() => {});

  try {
    return await operation();
  } finally {
    release();

    if (ticketUpdateQueues.get(channelId) === current) {
      ticketUpdateQueues.delete(channelId);
    }
  }
}

function buildBotInviteUrl() {
  const inviteUrl = new URL('https://discord.com/oauth2/authorize');
  inviteUrl.searchParams.set('client_id', clientId);
  inviteUrl.searchParams.set('scope', 'bot applications.commands');
  inviteUrl.searchParams.set('permissions', BOT_INVITE_PERMISSIONS.toString());
  inviteUrl.searchParams.set('integration_type', '0');
  return inviteUrl.toString();
}

function interactionHasRole(interaction, roleId) {
  if (!roleId || roleId === 'none') return false;
  const roles = interaction.member?.roles;
  if (roles?.cache?.has) return roles.cache.has(roleId);
  return Array.isArray(roles) && roles.includes(roleId);
}

function isClosedTicketChannel(channel, ownerId) {
  if (!channel) return false;

  const closedTopic = /^ticket-closed:(\d+)(?::claimed:(\d+))?(?::opening:(\d+))?$/.exec(channel.topic || '');
  if (closedTopic?.[1] === ownerId) return true;

  const openTopic = /^ticket-owner:(\d+)(?::claimed:(\d+))?(?::opening:(\d+))?$/.exec(channel.topic || '');

  return channel.parentId === TICKET_CATEGORY_ID &&
    channel.name.startsWith('closed-') &&
    openTopic?.[1] === ownerId;
}

async function sendTicketRatingRequest(ticketChannel, ownerId, closer, ticketType, openingMessageId) {
  if (requestedTicketRatings.has(ticketChannel.id)) return;

  let openingMessage = openingMessageId
    ? await ticketChannel.messages.fetch(openingMessageId).catch(() => null)
    : null;

  if (!openingMessage) {
    const recentMessages = await ticketChannel.messages.fetch({ limit: 50 });

    openingMessage = recentMessages.find(message =>
      message.author.id === client.user.id &&
      message.embeds.some(embed => embed.fields?.some(field => field.name === 'Opened by'))
    );
  }

  const request = openingMessage?.embeds[0]?.description || 'No request details were saved.';
  const ticketName = ticketChannel.name.replace(/^closed-/, '');

  const ratingCard = createFlowEmbed(
    'How was your support experience?',
    'Please rate the help you received by choosing a score from 1 to 5.',
  ).addFields(
    { name: 'Category', value: ticketType.title, inline: true },
    { name: 'Ticket', value: '`' + ticketName + '`', inline: true },
    { name: 'Your request', value: request.slice(0, 1024), inline: false },
    { name: 'Opened by', value: '<@' + ownerId + '>', inline: true },
    { name: 'Closed by', value: closer.toString(), inline: true },
  ).setFooter({ text: 'Glow Vanilla Support  •  One rating per ticket' });

  const buttons = [1, 2, 3, 4, 5].map(rating =>
    new ButtonBuilder()
      .setCustomId('ticket:rate:' + ticketChannel.id + ':' + ownerId + ':' + rating)
      .setLabel(String(rating))
      .setEmoji('⭐')
      .setStyle(rating === 5 ? ButtonStyle.Success : ButtonStyle.Secondary)
  );

  const owner = await client.users.fetch(ownerId);

  await owner.send({
    embeds: [ratingCard],
    components: [new ActionRowBuilder().addComponents(buttons)],
  });

  requestedTicketRatings.add(ticketChannel.id);
}

function createFlowEmbed(title, description) {
  const embed = new EmbedBuilder()
    .setColor(BRAND_BLUE)
    .setTitle(title)
    .setFooter({ text: 'GLOW VANILLA  •  COMMUNITY SUPPORT' })
    .setTimestamp();

  const avatar = client.user?.displayAvatarURL();
  if (avatar) embed.setAuthor({ name: 'GLOW VANILLA', iconURL: avatar });
  if (description) embed.setDescription(description);

  return embed;
}

const RIZZ_LINES = [
  'Are you a keyboard? Because you’re just my type.',
  'Do you have a map? I keep getting lost in your eyes.',
  'Are you made of copper and tellurium? Because you’re Cu-Te.',
  'If smiles were stars, your sky would be full of constellations.',
  'Do you like science? Because we have great chemistry.',
  'Are you Wi-Fi? Because I’m feeling a connection.',
  'I was going to think of a clever line, but your smile distracted me.',
  'Are you a camera? Because every time I see you, I smile.',
  'You must be a good song, because I want to hear more about you.',
  'Is your name Google? Because you have everything I was searching for.',
];

const TICKET_TYPES = [
  {
    id: 'general',
    slug: 'general',
    emoji: '💬',
    title: 'General Support',
    buttonLabel: 'General Support',
    description: 'Help with the launcher or hack client.',
    questionLabel: 'What do you need help with?',
    placeholder: 'Describe your launcher or hack client issue and what you have tried.',
    prompt: 'Tell us whether you need help with the launcher or hack client, and describe the issue.'
  },
  {
    id: 'bug',
    slug: 'bug',
    emoji: '🐛',
    title: 'Bug Report',
    buttonLabel: 'Report a Bug',
    description: 'Report a bug or something that is not working correctly.',
    questionLabel: 'What bug did you encounter?',
    placeholder: 'What happened, what did you expect, and how can we reproduce it?',
    prompt: 'Describe what happened, what you expected, and how staff can reproduce the bug.'
  },
  {
    id: 'media',
    slug: 'media',
    emoji: '🎬',
    title: 'Media',
    buttonLabel: 'Media Support',
    description: 'Media rank, partnerships, and content questions.',
    questionLabel: 'What is your media request?',
    placeholder: 'Tell us about your channel, partnership, or content question.',
    prompt: 'Tell us about your media question, partnership, or content request.'
  },
];

const TICKET_COUNTERS_PATH = path.join(__dirname, 'data', 'ticket-counters.json');

function readHoneypotData() {
  try {
    const data = JSON.parse(fs.readFileSync(HONEYPOT_DATA_PATH, 'utf8'));

    return {
      count: Number(data.count) || 0,
      messageId: typeof data.messageId === 'string' ? data.messageId : null,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read honeypot data:', error);
    return { count: 0, messageId: null };
  }
}

function writeHoneypotData(data) {
  try {
    fs.mkdirSync(path.dirname(HONEYPOT_DATA_PATH), { recursive: true });
    fs.writeFileSync(HONEYPOT_DATA_PATH, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('Could not save honeypot data:', error);
  }
}

function buildHoneypotPanel(count) {
  const panel = createFlowEmbed(
    '🛡️ Honeypot protection',
    'This channel is a security trap. Do not send messages here; members who do will be banned from Glow Vanilla.',
  )
    .addFields({ name: 'Enforcement', value: 'Messages are removed and the sender is banned.', inline: true })
    .setFooter({ text: 'Security channel  •  Monitored automatically' });

  const countButton = new ButtonBuilder()
    .setCustomId('honeypot:count')
    .setLabel(`${count} banned`)
    .setEmoji('👤')
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(true);

  return {
    embeds: [panel],
    components: [new ActionRowBuilder().addComponents(countButton)],
  };
}

function getNextTicketNumber(guild) {
  let counters = {};

  try {
    const savedCounters = JSON.parse(fs.readFileSync(TICKET_COUNTERS_PATH, 'utf8'));

    if (savedCounters && typeof savedCounters === 'object' && !Array.isArray(savedCounters)) {
      counters = savedCounters;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Could not read ticket counters:', error);
    }
  }

  let highestNumber = 0;
  let legacyTicketCount = 0;

  for (const channel of guild.channels.cache.values()) {
    if (channel.type !== ChannelType.GuildText) continue;

    const belongsToTickets =
      channel.parentId === TICKET_CATEGORY_ID ||
      channel.topic?.startsWith('ticket-owner:') ||
      channel.topic?.startsWith('ticket-closed:');

    if (!belongsToTickets) continue;

    const numberedName =
      /^(?:closed-)?(?:ticket-)?(\d+)-(?:general|bug|media)$/.exec(channel.name) ||
      /^(?:closed-)?(?:general|bug|media)-(\d+)$/.exec(channel.name);

    if (numberedName) {
      highestNumber = Math.max(highestNumber, Number(numberedName[1]));
    } else if (/^(?:ticket-|closed-)/.test(channel.name)) {
      legacyTicketCount++;
    }
  }

  const savedNumber = Number(counters[guild.id]) || 0;
  const nextNumber = Math.max(savedNumber, highestNumber + legacyTicketCount) + 1;
  counters[guild.id] = nextNumber;

  try {
    fs.mkdirSync(path.dirname(TICKET_COUNTERS_PATH), { recursive: true });
    fs.writeFileSync(TICKET_COUNTERS_PATH, JSON.stringify(counters, null, 2));
  } catch (error) {
    console.error('Could not save ticket counter:', error);
  }

  return nextNumber;
}

async function deleteBotMessagesAndLeave(guild) {
  let deletedCount = 0;
  const failedChannels = [];
  const allChannels = await guild.channels.fetch();

  const channels = new Map(
    [...allChannels.values()]
      .filter(channel => channel.messages?.fetch)
      .map(channel => [channel.id, channel]),
  );

  for (const channel of [...channels.values()]) {
    if (!channel.threads) continue;

    try {
      const activeThreads = await channel.threads.fetchActive();

      for (const thread of activeThreads.threads.values()) {
        channels.set(thread.id, thread);
      }
    } catch (error) {
      console.error('Could not inspect active threads in ' + channel.id + ':', error);
    }

    for (const type of ['public', 'private']) {
      try {
        const archivedThreads = await channel.threads.fetchArchived({ type, fetchAll: true });

        for (const thread of archivedThreads.threads.values()) {
          channels.set(thread.id, thread);
        }
      } catch (error) {
        failedChannels.push((channel.name || channel.id) + ' (' + type + ' archived threads)');
        console.error('Could not inspect archived ' + type + ' threads in ' + channel.id + ':', error);
      }
    }
  }

  for (const channel of channels.values()) {
    try {
      let before;

      while (true) {
        const options = { limit: 100 };
        if (before) options.before = before;

        const batch = await channel.messages.fetch(options);
        if (!batch.size) break;

        const ownMessages = batch.filter(message => message.author.id === client.user.id);

        const recentMessages = ownMessages.filter(message =>
          Date.now() - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000
        );

        const oldMessages = ownMessages.filter(message =>
          Date.now() - message.createdTimestamp >= 14 * 24 * 60 * 60 * 1000
        );

        if (recentMessages.size) {
          try {
            const deleted = await channel.bulkDelete(recentMessages, true);
            deletedCount += deleted.size;
          } catch {
            for (const message of recentMessages.values()) {
              try {
                await message.delete();
                deletedCount++;
              } catch (error) {
                console.error('Could not delete bot message ' + message.id + ':', error);
              }
            }
          }
        }

        for (const message of oldMessages.values()) {
          try {
            await message.delete();
            deletedCount++;
          } catch (error) {
            console.error('Could not delete old bot message ' + message.id + ':', error);
          }
        }

        before = batch.last().id;
        if (batch.size < 100) break;
      }
    } catch (error) {
      failedChannels.push(channel.name || channel.id);
      console.error('Could not clean channel ' + channel.id + ':', error);
    }
  }

  return { deletedCount, failedChannels };
}

client.once(Events.ClientReady, async readyClient => {
  try {
    const owner = await readyClient.users.fetch(BOT_OWNER_ID);
    const ownerDm = await owner.createDM();
    const recentMessages = await ownerDm.messages.fetch({ limit: 50 });

    const inviteAlreadySent = recentMessages.some(message =>
      message.author.id === readyClient.user.id &&
      (message.content.includes('Glow Vanilla Bot invite link') ||
        message.embeds.some(embed => embed.title === 'Add Glow Vanilla Bot'))
    );

    if (!inviteAlreadySent) {
      const inviteCard = createFlowEmbed(
        'Add Glow Vanilla Bot',
        'Invite Glow Vanilla Bot to a server you manage. Discord will let you choose the server and review the requested permissions.',
      ).addFields(
        { name: 'Setup', value: 'Choose a server where you have permission to manage it.', inline: false },
      );

      await ownerDm.send({
        embeds: [inviteCard],
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setLabel('Add Bot to a server')
              .setEmoji('➕')
              .setStyle(ButtonStyle.Link)
              .setURL(buildBotInviteUrl()),
          ),
        ],
      });
    }
  } catch (error) {
    console.error('Could not send the bot invite DM to its owner:', error);
  }

  for (const guild of readyClient.guilds.cache.values()) {
    try {
      const invites = await guild.invites.fetch();
      inviteUses.set(guild.id, new Map(invites.map(invite => [invite.code, invite.uses ?? 0])));
    } catch (error) {
      console.error(`Could not cache invites for guild ${guild.id}:`, error);
    }
  }
});

client.on(Events.InviteCreate, invite => {
  const cached = inviteUses.get(invite.guild.id) || new Map();
  cached.set(invite.code, invite.uses ?? 0);
  inviteUses.set(invite.guild.id, cached);
});

client.on(Events.InviteDelete, invite => {
  inviteUses.get(invite.guild.id)?.delete(invite.code);
});

client.on(Events.GuildMemberAdd, async member => {
  if (!member.user.bot) {
    try {
      await member.roles.add(
        AUTO_ROLE_ID,
        'Automatic role for new members'
      );

      console.log(`Assigned automatic role to ${member.user.tag}.`);
    } catch (error) {
      console.error(
        `Could not assign automatic role to ${member.user.tag}:`,
        error
      );
    }
  }

  if (member.user.bot) {
    try {
      const auditLogs = await member.guild.fetchAuditLogs({
        type: AuditLogEvent.BotAdd,
        limit: 6,
      });

      const entry = auditLogs.entries.find(log =>
        log.target?.id === member.id &&
        Date.now() - log.createdTimestamp < 30_000
      );

      if (!entry?.executor) {
        console.warn(`Could not identify who added bot ${member.id}; leaving it untouched.`);
        return;
      }

      if (BOT_INVITE_ALLOWLIST.has(entry.executor.id)) {
        console.log(`Allowed bot ${member.user.tag}, added by allowlisted user ${entry.executor.tag}.`);
        return;
      }

      await member.ban({ reason: `Unauthorized bot added by ${entry.executor.tag}` });

      await member.guild.members.ban(entry.executor.id, {
        reason: `Added unauthorized bot ${member.user.tag}`,
      }).catch(error => {
        console.error(`Could not ban bot inviter ${entry.executor.id}:`, error);
      });
    } catch (error) {
      console.error(`Could not process newly added bot ${member.id}:`, error);
    }

    return;
  }

  let invitedBy = 'Unknown';

  try {
    const previous = inviteUses.get(member.guild.id) || new Map();
    const currentInvites = await member.guild.invites.fetch();

    const usedInvite = currentInvites.find(invite =>
      (invite.uses ?? 0) > (previous.get(invite.code) ?? 0)
    );

    if (usedInvite?.inviter) {
      invitedBy = usedInvite.inviter.toString();
    }

    inviteUses.set(
      member.guild.id,
      new Map(currentInvites.map(invite => [invite.code, invite.uses ?? 0]))
    );
  } catch (error) {
    console.error(`Could not identify inviter in guild ${member.guild.id}:`, error);
  }

  const welcomeChannel = await member.guild.channels
    .fetch('1563677773514539108')
    .catch(() => null);

  if (!welcomeChannel?.isTextBased()) return;

  const welcome = createFlowEmbed(
    '👋 Welcome to Glow Vanilla',
    `Welcome ${member}! We’re glad you’re here.\n\n📢 Updates: <#1563677772545663076>\n🛒 Shop: coming soon`,
  )
    .setThumbnail(member.user.displayAvatarURL())
    .addFields({ name: 'Invited by', value: invitedBy, inline: true });

  await welcomeChannel.send({
    embeds: [welcome],
    allowedMentions: { users: [member.id] },
  }).catch(error => console.error('Could not send welcome message:', error));
});

client.once(Events.ClientReady, async readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}.`);

  let targetGuildId = guildId;

  if (!targetGuildId) {
    const welcomeChannel = await readyClient.channels
      .fetch('1563677773514539108')
      .catch(() => null);

    targetGuildId = welcomeChannel?.guildId || null;
  }

  const route = targetGuildId
    ? Routes.applicationGuildCommands(clientId, targetGuildId)
    : Routes.applicationCommands();

  try {
    const rest = new REST({ version: '10' }).setToken(token);

    if (targetGuildId) {
      await rest.put(Routes.applicationCommands(clientId), { body: [] });
    }

    // Příkazy "application" a "gif" jsou definované v tomto souboru,
    // takže je z ./commands vyřadíme, aby se nezdvojily.
    const existingCommands = commands
      .filter(command => !['application', 'gif'].includes(command.toJSON().name))
      .map(command => command.toJSON());

    await rest.put(route, {
      body: [
        ...existingCommands,
        applicationCommand.toJSON(),
        gifCommand.toJSON(),
      ],
    });

    console.log(targetGuildId
      ? `Registered slash commands in server ${targetGuildId}.`
      : 'Registered global slash commands.');
  } catch (error) {
    console.error('Could not register slash commands:', error);
  }
});

const LINK_PATTERN = /(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b(?:\/\S*)?/i;
const LINK_PATTERN_GLOBAL = new RegExp(LINK_PATTERN.source, 'gi');
const EMAIL_PATTERN = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi;

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot || !message.channel.isTextBased()) return;

  if (message.content.trim().toLowerCase() === '?leave') {
    if (message.author.id !== BOT_OWNER_ID) return;
    if (leavingGuilds.has(message.guild.id)) return;

    leavingGuilds.add(message.guild.id);

    let result = { deletedCount: 0, failedChannels: [] };

    try {
      result = await deleteBotMessagesAndLeave(message.guild);
    } catch (error) {
      result.failedChannels.push('cleanup failed: ' + error.message);
      console.error('Owner leave cleanup failed:', error);
    }

    const summary =
      'Glow Vanilla Bot removed ' + result.deletedCount + ' of its messages and is leaving ' +
      message.guild.name + '.' +
      (result.failedChannels.length
        ? '\nSome channels could not be cleaned: ' + result.failedChannels.slice(0, 15).join(', ')
        : '');

    await message.author.send(summary).catch(error => {
      console.error('Could not DM leave summary to the bot owner:', error);
    });

    try {
      await message.guild.leave();
    } catch (error) {
      console.error('Could not leave guild after owner command:', error);

      await message.author.send(
        'Cleanup finished, but the bot could not leave ' + message.guild.name + '.'
      ).catch(() => {});
    } finally {
      leavingGuilds.delete(message.guild.id);
    }

    return;
  }

  const deleteCommand = /^\?delete\s+(\d+)$/i.exec(message.content.trim());

  if (deleteCommand) {
    if (
      message.author.id !== BOT_OWNER_ID &&
      !message.member?.permissions.has(PermissionFlagsBits.ManageMessages)
    ) {
      await message.reply({
        content: 'You need the Manage Messages permission to use this command.'
      }).catch(() => {});
      return;
    }

    const amount = Number(deleteCommand[1]);

    if (amount < 1 || amount > 99) {
      await message.reply({
        content: 'Choose a number between 1 and 99.'
      }).catch(() => {});
      return;
    }

    try {
      const deleted = await message.channel.bulkDelete(amount + 1, true);
      const confirmation = await message.channel.send(
        `🧹 Deleted ${Math.max(0, deleted.size - 1)} message(s).`
      );

      const timer = setTimeout(() => confirmation.delete().catch(() => {}), 5_000);
      timer.unref?.();
    } catch (error) {
      console.error('Could not delete messages:', error);

      await message.reply({
        content: 'I could not delete those messages. Check my Manage Messages permission.'
      }).catch(() => {});
    }

    return;
  }

  if (message.channelId === HONEYPOT_CHANNEL_ID) {
    // Výjimka: tyto dva účty nejsou Honeypotem nijak postihovány.
    // Jejich zprávy zůstávají v kanálu a ban se neprovede.
    if (HONEYPOT_ALLOWLIST.has(message.author.id)) {
      console.log(`Honeypot exception: ${message.author.tag} (${message.author.id})`);
      return;
    }

    try {
      await message.delete().catch(() => {});
      await message.member?.ban({ reason: 'Sent a message in the honeypot channel.' });

      const data = readHoneypotData();
      data.count += 1;
      writeHoneypotData(data);

      const channel = await client.channels.fetch(HONEYPOT_CHANNEL_ID).catch(() => null);
      const panelMessage = data.messageId
        ? await channel?.messages.fetch(data.messageId).catch(() => null)
        : null;

      if (panelMessage) {
        await panelMessage.edit(buildHoneypotPanel(data.count)).catch(error => {
          console.error('Could not update honeypot count:', error);
        });
      }
    } catch (error) {
      console.error(`Could not apply honeypot ban to ${message.author.id}:`, error);
    }

    return;
  }

  // Role s oprávněním na odkazy mohou posílat všechno (odkazy i GIFy).
  if (message.member?.roles.cache.has(LINK_ALLOWED_ROLE_ID)) return;

  // Rozdělíme odkazy na GIFy a ostatní odkazy.
  const textWithoutEmails = message.content.replace(EMAIL_PATTERN, '');
  const foundLinks = textWithoutEmails.match(LINK_PATTERN_GLOBAL) || [];
  const otherLinks = foundLinks.filter(link => !isGifLink(link));
  const hasGif =
    foundLinks.length > otherLinks.length ||
    message.attachments.some(isGifAttachment);

  if (!otherLinks.length && !hasGif) return;

  // Jen GIFy a autor má roli z /gif perms role: zpráva projde.
  if (!otherLinks.length && memberCanSendGifs(message.member)) return;

  const warningText = otherLinks.length
    ? " Links aren't allowed here."
    : " You don't have permission to send GIFs.";

  await message.delete().catch(error => {
    console.error('Could not delete a link or GIF message:', error);
  });

  try {
    const warning = await message.channel.send({
      content: message.author.toString() + warningText,
      allowedMentions: { users: [message.author.id] },
    });

    const deleteTimer = setTimeout(() => warning.delete().catch(() => {}), 5_000);
    deleteTimer.unref?.();
  } catch (error) {
    console.error('Could not send the link warning:', error);
  }
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    // APPLICATION SETUP
    if (
      interaction.isChatInputCommand() &&
      interaction.commandName === 'application' &&
      interaction.options.getSubcommand() === 'setup'
    ) {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        )
      ) {
        await interaction.reply({
          content: 'Only server administrators can set up staff applications.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const submissionsChannel = interaction.options.getChannel('submissions_channel', true);

      const questions = [];

      for (let i = 1; i <= 8; i++) {
        const question = interaction.options.getString(`question_${i}`);
        if (question?.trim()) questions.push(question.trim());
      }

      if (!questions.length) {
        await interaction.reply({
          content: 'You must provide at least one application question.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        const config = {
          submissionsChannelId: submissionsChannel.id,
          questions,
        };

        const allConfigs = readStaffApplications();
        allConfigs[interaction.guildId] = config;
        writeStaffApplications(allConfigs);

        await interaction.channel.send(buildStaffApplicationPanel());

        await interaction.editReply(
          `Staff application panel has been posted in this channel.\nCompleted applications will be sent to ${submissionsChannel}.\nConfigured questions: ${questions.length}.`,
        );
      } catch (error) {
        console.error('Staff application setup failed:', error);

        await interaction.editReply(
          'Could not set up staff applications. Check the bot permissions and try again.',
        );
      }

      return;
    }

    // GIF PERMISSIONS: /gif perms role, /gif perms list
    if (interaction.isChatInputCommand() && interaction.commandName === 'gif') {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        )
      ) {
        await interaction.reply({
          content: 'Only server administrators can manage GIF permissions.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const group = interaction.options.getSubcommandGroup(false);
      const subcommand = interaction.options.getSubcommand();

      if (group === 'perms' && subcommand === 'role') {
        const role = interaction.options.getRole('role', true);
        const action = interaction.options.getString('action') || 'add';

        const allPerms = readGifPerms();
        const roleIds = Array.isArray(allPerms[interaction.guildId])
          ? [...allPerms[interaction.guildId]]
          : [];

        const alreadyAdded = roleIds.includes(role.id);

        if (action === 'add') {
          if (alreadyAdded) {
            await interaction.reply({
              content: `${role} can already send GIFs.`,
              allowedMentions: { parse: [] },
              flags: MessageFlags.Ephemeral,
            });
            return;
          }

          roleIds.push(role.id);
          allPerms[interaction.guildId] = roleIds;
          writeGifPerms(allPerms);

          await interaction.reply({
            content: `✅ ${role} can now send GIFs.`,
            allowedMentions: { parse: [] },
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        if (!alreadyAdded) {
          await interaction.reply({
            content: `${role} does not have GIF permissions.`,
            allowedMentions: { parse: [] },
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        allPerms[interaction.guildId] = roleIds.filter(roleId => roleId !== role.id);
        writeGifPerms(allPerms);

        await interaction.reply({
          content: `❌ ${role} can no longer send GIFs.`,
          allowedMentions: { parse: [] },
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (group === 'perms' && subcommand === 'list') {
        const roleIds = getGifRoleIds(interaction.guildId)
          .filter(roleId => interaction.guild.roles.cache.has(roleId));

        await interaction.reply({
          content: roleIds.length
            ? `Roles that can send GIFs:\n${roleIds.map(roleId => `• <@&${roleId}>`).join('\n')}`
            : 'No roles have GIF permissions yet. Add one with `/gif perms role`.',
          allowedMentions: { parse: [] },
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      return;
    }

    // ACCEPT / DECLINE APPLICATION
    if (interaction.isButton() && interaction.inGuild()) {
      const decisionMatch = /^staffapp:decision:(accept|decline):(\d+)$/.exec(interaction.customId);

      if (decisionMatch) {
        const [, decision, applicantId] = decisionMatch;

        await handleStaffApplicationDecision(
          interaction,
          decision,
          applicantId,
        );

        return;
      }
    }

    // APPLY BUTTON
    if (
      interaction.isButton() &&
      interaction.customId === 'staffapp:apply' &&
      interaction.inGuild()
    ) {
      const allConfigs = readStaffApplications();
      const config = allConfigs[interaction.guildId];

      if (!config || !Array.isArray(config.questions) || !config.questions.length) {
        await interaction.reply({
          content: 'Staff applications have not been configured yet.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.showModal(
        buildStaffApplicationModal(config, 0, 1),
      );

      return;
    }

    // FIRST PART OF APPLICATION
    if (
      interaction.isModalSubmit() &&
      interaction.customId === 'staffapp:submit:1' &&
      interaction.inGuild()
    ) {
      const allConfigs = readStaffApplications();
      const config = allConfigs[interaction.guildId];

      if (!config || !Array.isArray(config.questions)) {
        await interaction.reply({
          content: 'The application form is no longer configured. Please contact staff.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const answers = [];

      for (let i = 0; i < Math.min(4, config.questions.length); i++) {
        answers.push(interaction.fields.getTextInputValue(`answer_${i + 1}`).trim());
      }

      if (config.questions.length <= 4) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
          await sendStaffApplication(
            interaction.guild,
            interaction.user,
            config,
            answers,
          );

          await interaction.editReply(
            '✅ Your staff application has been submitted successfully. Thank you!',
          );
        } catch (error) {
          console.error('Could not submit staff application:', error);

          await interaction.editReply(
            'Could not submit your application. Please contact a server administrator.',
          );
        }

        return;
      }

      const draftKey = `${interaction.guildId}:${interaction.user.id}`;

      applicationDrafts.set(draftKey, {
        config,
        answers,
      });

      await interaction.reply({
        content: 'Your first answers have been saved. Click Continue to answer the remaining questions.',
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId('staffapp:continue')
              .setLabel('Continue')
              .setEmoji('➡️')
              .setStyle(ButtonStyle.Primary),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });

      return;
    }

    // CONTINUE APPLICATION
    if (
      interaction.isButton() &&
      interaction.customId === 'staffapp:continue' &&
      interaction.inGuild()
    ) {
      const draftKey = `${interaction.guildId}:${interaction.user.id}`;
      const draft = applicationDrafts.get(draftKey);

      if (!draft) {
        await interaction.reply({
          content: 'Your application session has expired. Please start again.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.showModal(
        buildStaffApplicationModal(draft.config, 4, 2),
      );

      return;
    }

    // SECOND PART OF APPLICATION
    if (
      interaction.isModalSubmit() &&
      interaction.customId === 'staffapp:submit:2' &&
      interaction.inGuild()
    ) {
      const draftKey = `${interaction.guildId}:${interaction.user.id}`;
      const draft = applicationDrafts.get(draftKey);

      if (!draft) {
        await interaction.reply({
          content: 'Your application session has expired. Please start again.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const answers = [...draft.answers];

      for (let i = 4; i < draft.config.questions.length; i++) {
        answers.push(
          interaction.fields.getTextInputValue(`answer_${i + 1}`).trim(),
        );
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        await sendStaffApplication(
          interaction.guild,
          interaction.user,
          draft.config,
          answers,
        );

        applicationDrafts.delete(draftKey);

        await interaction.editReply(
          '✅ Your staff application has been submitted successfully. Thank you!',
        );
      } catch (error) {
        console.error('Could not submit staff application:', error);

        await interaction.editReply(
          'Could not submit your application. Please contact a server administrator.',
        );
      }

      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'add') {
      if (interaction.user.id !== BOT_OWNER_ID) {
        await interaction.reply({
          content: 'Only the bot owner can generate an invite link.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      await interaction.reply({
        content: 'Choose the server where you want to add Glow Vanilla Bot. You need permission to manage that server.',
        components: [
          new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setLabel('Choose a server')
              .setStyle(ButtonStyle.Link)
              .setURL(buildBotInviteUrl()),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });

      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'help') {
      const help = createFlowEmbed(
        '🤖 Glow Vanilla  /  Command Guide',
        'Support, moderation, and community tools in one place.',
      )
        .addFields(
          {
            name: 'Support',
            value: '`/ticket-panel` Post the support panel\n`/rules` Post the server rules\n`/honeypot` Post the honeypot warning',
            inline: false
          },
          {
            name: 'Utilities',
            value: '`/ping` Check bot latency\n`/server-info` View server details\n`/user-info` View member details\n`/rizz-ai` Get a friendly pickup line',
            inline: false
          },
          {
            name: 'Moderation',
            value: '`/clear amount` Delete up to 99 recent messages\n`?delete <number>` Delete up to 99 messages',
            inline: false
          },
          {
            name: 'GIF permissions',
            value: '`/gif perms role` Add or remove a role that can send GIFs\n`/gif perms list` Show roles that can send GIFs',
            inline: false
          },
          {
            name: 'Owner tools',
            value: '`/backup` Save the server layout\n`/build` Restore the saved layout\n`/add` Get the bot invite button',
            inline: false
          },
          {
            name: 'Staff applications',
            value: '`/application setup` Set up the application panel',
            inline: false
          },
        )
        .setFooter({ text: 'Need help? Open a General Support ticket.' });

      await interaction.reply({ embeds: [help], flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'ping') {
      const startedAt = Date.now();
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const roundTrip = Date.now() - startedAt;
      const websocketPing = Number.isFinite(client.ws.ping)
        ? Math.round(client.ws.ping) + ' ms'
        : 'Connecting';

      const ping = createFlowEmbed('📡 Connection status')
        .addFields(
          { name: 'WebSocket', value: websocketPing, inline: true },
          { name: 'Interaction', value: roundTrip + ' ms', inline: true },
        )
        .setFooter({ text: 'Lower latency means a faster response.' });

      await interaction.editReply({ embeds: [ping] });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'server-info') {
      if (!interaction.inGuild()) {
        await interaction.reply({
          content: 'This command can only be used in a server.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      const server = interaction.guild;
      const info = createFlowEmbed('🏠 ' + server.name);
      const serverIcon = server.iconURL({ size: 256 });

      if (serverIcon) info.setThumbnail(serverIcon);

      info.addFields(
        { name: 'Owner', value: '<@' + server.ownerId + '>', inline: true },
        { name: 'Members', value: String(server.memberCount ?? 'Unknown'), inline: true },
        { name: 'Created', value: '<t:' + Math.floor(server.createdTimestamp / 1000) + ':D>', inline: true },
        { name: 'Channels', value: String(server.channels.cache.size), inline: true },
        { name: 'Roles', value: String(server.roles.cache.size), inline: true },
        { name: 'Boost level', value: 'Level ' + server.premiumTier, inline: true },
      )
        .setFooter({ text: 'Server ID: ' + server.id });

      await interaction.reply({ embeds: [info], flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'user-info') {
      if (!interaction.inGuild()) {
        await interaction.reply({
          content: 'This command can only be used in a server.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      const user = interaction.options.getUser('user') || interaction.user;
      const member = interaction.guild.members.cache.get(user.id);

      const roles = member
        ? member.roles.cache
          .filter(role => role.id !== interaction.guildId)
          .map(role => role.toString())
          .slice(0, 10)
          .join(' ') || 'No roles'
        : 'Member data is not cached.';

      const info = createFlowEmbed('👤 Member profile')
        .setThumbnail(user.displayAvatarURL({ size: 256 }))
        .addFields(
          { name: 'User', value: user.tag || user.username, inline: true },
          { name: 'Account created', value: '<t:' + Math.floor(user.createdTimestamp / 1000) + ':D>', inline: true },
          { name: 'Joined server', value: member?.joinedTimestamp ? '<t:' + Math.floor(member.joinedTimestamp / 1000) + ':D>' : 'Not available', inline: true },
          { name: 'Roles', value: roles, inline: false },
        )
        .setFooter({ text: 'User ID: ' + user.id });

      await interaction.reply({ embeds: [info], flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'clear') {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
        )
      ) {
        await interaction.reply({
          content: 'You need the Manage Messages permission to use this command.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      if (!interaction.appPermissions?.has(PermissionFlagsBits.ManageMessages)) {
        await interaction.reply({
          content: 'I need the Manage Messages permission in this channel.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      const amount = interaction.options.getInteger('amount', true);

      if (!interaction.channel?.bulkDelete) {
        await interaction.reply({
          content: 'This command cannot clear messages in this channel.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        const deleted = await interaction.channel.bulkDelete(amount, true);

        await interaction.editReply(
          'Deleted ' + deleted.size + ' recent message(s). Messages older than 14 days are skipped by Discord.'
        );
      } catch (error) {
        console.error('Clear command failed:', error);

        await interaction.editReply(
          'Could not clear messages. Check my channel permissions and try again.'
        );
      }

      return;
    }

    if (
      interaction.isChatInputCommand() &&
      ['backup', 'build'].includes(interaction.commandName)
    ) {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        )
      ) {
        await interaction.reply({
          content: 'Only server administrators can use this command.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        if (interaction.commandName === 'backup') {
          const result = await createServerBackup(interaction.guild);

          await interaction.editReply(
            `Server backup saved: ${result.roles} roles and ${result.channels} channels. Keep the host's data folder persistent.`,
          );

          return;
        }

        const result = await buildServerFromBackup(interaction.guild);
        const channelErrors = result.errors.filter(error => error.startsWith('Could not restore channel'));
        const roleErrors = result.errors.filter(error => error.startsWith('Could not restore role'));

        const backupTime = result.backupCreatedAt
          ? '<t:' + Math.floor(new Date(result.backupCreatedAt).getTime() / 1000) + ':F>'
          : 'unknown';

        const summary = [
          'Using backup from ' + backupTime + ' (' + result.channelsInBackup + ' saved channels).',
          'Restored or matched ' + result.channelsRestored + ' of ' + result.channelsInBackup + ' saved channels.',
          'Restored or matched ' + result.rolesRestored + ' saved roles.',
          ...channelErrors.slice(0, 5),
          ...roleErrors.slice(0, 3),
        ];

        const errorCount = channelErrors.length + roleErrors.length;
        if (errorCount > 8) summary.push('And ' + (errorCount - 8) + ' more restore error(s).');

        await interaction.editReply(summary.join('\n').slice(0, 1900));
      } catch (error) {
        console.error(`Server ${interaction.commandName} failed:`, error);

        await interaction.editReply(
          interaction.commandName === 'build'
            ? 'Could not restore the server structure. Run /backup first and check the bot permissions.'
            : 'Could not save the server backup. Check the host storage and try again.',
        );
      }

      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'rizz-ai') {
      const line = RIZZ_LINES[Math.floor(Math.random() * RIZZ_LINES.length)];

      const card = createFlowEmbed('💘 A little rizz', '_' + line + '_')
        .setFooter({ text: 'Keep it kind  •  Glow Vanilla Community' });

      await interaction.reply({ embeds: [card] });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'honeypot') {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        )
      ) {
        await interaction.reply({
          content: 'Only server administrators can post the honeypot panel.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        const honeypotChannel = await client.channels.fetch(HONEYPOT_CHANNEL_ID);

        if (!honeypotChannel?.isTextBased()) {
          throw new Error('Configured honeypot channel is not a text channel.');
        }

        const data = readHoneypotData();
        const panelMessage = await honeypotChannel.send(buildHoneypotPanel(data.count));

        data.messageId = panelMessage.id;
        writeHoneypotData(data);

        await interaction.editReply(`Honeypot panel posted in <#${HONEYPOT_CHANNEL_ID}>.`);
      } catch (error) {
        console.error('Could not post honeypot panel:', error);

        await interaction.editReply(
          'Could not post the honeypot panel. Check the bot permissions in the honeypot channel.'
        );
      }

      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'rules') {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        )
      ) {
        await interaction.reply({
          content: 'Only server administrators can post the rules panel.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      try {
        const rulesChannel = await client.channels.fetch(RULES_CHANNEL_ID);

        if (!rulesChannel?.isTextBased()) {
          throw new Error('Configured rules channel is not a text channel.');
        }

        const rulesPanel = new ContainerBuilder()
          .setAccentColor(BRAND_BLUE)
          .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
              `## 📜 Server Rules

**1. Do Not Abuse Bugs or Glitches**
Do not exploit bugs or glitches in the bot or server. If you are caught abusing them, you will be punished accordingly.

**2. Respect Staff's Time**
Before opening a ticket, ask the community for help. Only open a ticket if the community cannot assist you.

**3. No Advertising**
Do not advertise items or services you are selling. Advertising other servers, websites, or social media accounts is also prohibited.

**4. Follow Staff Decisions**
Listen to moderators and staff members. If you disagree with a decision, discuss it respectfully instead of causing drama or arguments.

**5. Be Respectful**
Treat everyone with respect. Do not be rude, disrespectful, or excessively use swear words.

**6. No Racial Slurs**
Do not use or attempt to bypass filters to say the N-word or any other racial slurs. This will not be tolerated.

**7. No Spamming**
Do not spam messages or repeatedly ping members or staff. If you ask a question and receive no response, wait before asking again. Sending the same message more than twice is considered spam.

> ⚠️ Breaking these rules may result in warnings, mutes, kicks, bans, or other punishments depending on the severity of the violation.`,
            ),
          );

        await rulesChannel.send({
          components: [rulesPanel],
          flags: MessageFlags.IsComponentsV2,
        });

        await interaction.editReply(`Rules panel posted in <#${RULES_CHANNEL_ID}>.`);
      } catch (error) {
        console.error('Could not post the rules panel:', error);

        await interaction.editReply(
          'Could not post the rules panel. Check the bot permissions in the rules channel.'
        );
      }

      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'ticket-panel') {
      if (
        !interaction.inGuild() ||
        (
          interaction.user.id !== BOT_OWNER_ID &&
          !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
        )
      ) {
        await interaction.reply({
          content: 'Only server administrators can post the ticket panel.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      const staffRole = interaction.options.getRole('staff_role');

      const panel = new ContainerBuilder()
        .setAccentColor(BRAND_BLUE)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            '## 🔷 GLOW VANILLA  /  SUPPORT CENTER\nChoose the category that best matches your request. Our team will help as soon as possible.\n\n🔒 Tickets are private. Please open one ticket at a time.',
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
                .setCustomId(`ticket:open:${type.id}:${staffRole?.id || 'none'}`)
                .setLabel(type.buttonLabel)
                .setEmoji(type.emoji)
                .setStyle(ButtonStyle.Primary),
            ),
          );
      }

      panel.addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('*Glow Vanilla Community Support  •  Private tickets*'),
        );

      await interaction.channel.send({
        components: [panel],
        flags: MessageFlags.IsComponentsV2,
      });

      await interaction.reply({
        content: 'The ticket panel has been posted.',
        flags: MessageFlags.Ephemeral
      });

      return;
    }

    if (interaction.isButton() && interaction.inGuild()) {
      const openMatch = /^ticket:open:(general|bug|media):(\d+|none)$/.exec(interaction.customId);

      if (openMatch) {
        const [, typeId, staffRoleId] = openMatch;
        const ticketType = TICKET_TYPES.find(type => type.id === typeId);

        const problemInput = new TextInputBuilder()
          .setCustomId('problem')
          .setLabel(ticketType.questionLabel)
          .setPlaceholder(ticketType.placeholder)
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(10)
          .setMaxLength(1000)
          .setRequired(true);

        const form = new ModalBuilder()
          .setCustomId(`ticket:create:${typeId}:${staffRoleId}`)
          .setTitle(ticketType.title)
          .addComponents(new ActionRowBuilder().addComponents(problemInput));

        await interaction.showModal(form);
        return;
      }
    }

    if (interaction.isModalSubmit() && interaction.inGuild()) {
      const createMatch = /^ticket:create:(general|bug|media):(\d+|none)$/.exec(interaction.customId);

      if (createMatch) {
        const [, typeId, staffRoleId] = createMatch;
        const answer = interaction.fields.getTextInputValue('problem').trim();
        const ticketType = TICKET_TYPES.find(type => type.id === typeId);
        const lockKey = `${interaction.guildId}:${interaction.user.id}`;

        if (creatingTickets.has(lockKey)) {
          await interaction.reply({
            content: 'Your ticket is being created. Please wait a moment.',
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        creatingTickets.add(lockKey);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
          const existing = interaction.guild.channels.cache.find(channel =>
            channel.type === ChannelType.GuildText &&
            (
              channel.topic === `ticket-owner:${interaction.user.id}` ||
              channel.topic?.startsWith(`ticket-owner:${interaction.user.id}:`)
            ),
          );

          if (existing) {
            await interaction.editReply(`You already have an open ticket: ${existing}`);
            return;
          }

          const ticketNumber = getNextTicketNumber(interaction.guild);
          const ticketNumberLabel = String(ticketNumber).padStart(4, '0');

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
            name: `${ticketType.slug}-${ticketNumberLabel}`,
            type: ChannelType.GuildText,
            topic: `ticket-owner:${interaction.user.id}`,
            parent: TICKET_CATEGORY_ID,
            permissionOverwrites,
            reason: `${ticketType.title} ticket opened by ${interaction.user.tag}`,
          });

          const claimButton = new ButtonBuilder()
            .setCustomId(`ticket:claim:${typeId}:${interaction.user.id}:${staffRoleId}`)
            .setLabel('Claim')
            .setEmoji('🙋')
            .setStyle(ButtonStyle.Success);

          const closeButton = new ButtonBuilder()
            .setCustomId(`ticket:close:${typeId}:${interaction.user.id}:${staffRoleId}`)
            .setLabel('Close ticket')
            .setEmoji('🔒')
            .setStyle(ButtonStyle.Danger);

          const welcome = createFlowEmbed(
            `${ticketType.emoji} ${ticketType.title}`,
            `**${ticketType.questionLabel}**\n${answer}`,
          )
            .addFields(
              { name: 'Ticket', value: '`' + ticket.name + '`', inline: true },
              { name: 'Opened by', value: interaction.user.toString(), inline: true },
            )
            .setFooter({ text: 'Keep all details in this private channel.' });

          const openingMessage = await ticket.send({
            content: `${interaction.user}${staffRoleId !== 'none' ? ` <@&${staffRoleId}>` : ''}`,
            embeds: [welcome],
            components: [new ActionRowBuilder().addComponents(claimButton, closeButton)],
            allowedMentions: {
              users: [interaction.user.id],
              roles: staffRoleId === 'none' ? [] : [staffRoleId],
            },
          });

          await ticket.setTopic(`ticket-owner:${interaction.user.id}:opening:${openingMessage.id}`);

          const readyEmbed = createFlowEmbed(
            'Your ticket is ready',
            `${ticketType.title} has been opened. Use the button below to jump to your private ticket.`
          );

          await interaction.editReply({
            embeds: [readyEmbed],
            components: [
              new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                  .setLabel('View ticket')
                  .setEmoji('🎫')
                  .setStyle(ButtonStyle.Link)
                  .setURL('https://discord.com/channels/' + interaction.guildId + '/' + ticket.id),
              ),
            ],
          });
        } catch (error) {
          console.error('Ticket creation failed:', error);

          await interaction.editReply(
            'Could not create your ticket. Please contact a server administrator.'
          );
        } finally {
          creatingTickets.delete(lockKey);
        }

        return;
      }
    }

    if (interaction.isButton()) {
      const ratingMatch = /^ticket:rate:(\d+):(\d+):([1-5])$/.exec(interaction.customId);

      if (ratingMatch) {
        const [, ticketChannelId, ownerId, rating] = ratingMatch;

        if (interaction.user.id !== ownerId) {
          await interaction.reply({
            content: 'This rating form belongs to another member.'
          });
          return;
        }

        if (submittedTicketRatings.has(ticketChannelId)) {
          await interaction.reply({
            content: 'A rating has already been submitted for this ticket.'
          });
          return;
        }

        submittedTicketRatings.add(ticketChannelId);

        let ratingSaved = false;
        let source;

        try {
          await interaction.deferUpdate();

          source = interaction.message.embeds[0];
          const fields = source?.fields || [];

          const fieldValue = name =>
            fields.find(field => field.name === name)?.value || 'Not available';

          const ticketName = fieldValue('Ticket').replace(/`/g, '');
          const request = fieldValue('Your request');

          const logChannel = await client.channels.fetch(TICKET_RATINGS_CHANNEL_ID);

          if (!logChannel?.isTextBased() || !logChannel.send) {
            throw new Error('Configured ticket rating channel is unavailable or not text based.');
          }

          const ratingLog = createFlowEmbed(
            '⭐ New support rating',
            'A member has shared feedback about their support ticket.',
          )
            .addFields(
              { name: 'Rating', value: rating + '/5  ' + '⭐'.repeat(Number(rating)), inline: true },
              { name: 'Category', value: fieldValue('Category'), inline: true },
              { name: 'Ticket request', value: request.slice(0, 1024), inline: false },
              { name: 'Opened by', value: fieldValue('Opened by'), inline: true },
              { name: 'Closed by', value: fieldValue('Closed by'), inline: true },
            )
            .setFooter({ text: ticketName + '  •  Ticket ID ' + ticketChannelId });

          await logChannel.send({ embeds: [ratingLog] });
          ratingSaved = true;

          const thankYou = createFlowEmbed(
            'Thank you for your feedback!',
            'Your rating has been recorded and shared with the Glow Vanilla support team.',
          ).setFooter({ text: 'We appreciate you helping us improve.' });

          await interaction.message.edit({
            embeds: [thankYou],
            components: []
          }).catch(error => {
            console.error('Rating was saved, but the DM could not be updated:', error);
          });
        } catch (error) {
          if (!ratingSaved) {
            submittedTicketRatings.delete(ticketChannelId);

            if (source) {
              const retryCard = new EmbedBuilder(source.toJSON())
                .setDescription('We could not save your rating. Please choose a score again in a moment.');

              await interaction.message.edit({
                embeds: [retryCard],
                components: interaction.message.components,
              }).catch(() => {});
            }
          }

          console.error('Could not record ticket rating:', error);
        }

        return;
      }
    }

    if (!interaction.isButton() || !interaction.inGuild()) return;

    // CLAIM
    const claimMatch = /^ticket:claim:(general|bug|media):(\d+):(\d+|none)$/.exec(interaction.customId);

    if (claimMatch) {
      const [, typeId, ownerId, staffRoleId] = claimMatch;
      const isStaff = staffRoleId !== 'none' && interactionHasRole(interaction, staffRoleId);
      const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

      if (!isStaff && !isAdmin && interaction.user.id !== BOT_OWNER_ID) {
        await safeReply(interaction, 'Only ticket staff or administrators can claim this ticket.');
        return;
      }

      await interaction.deferUpdate();

      await runTicketUpdate(interaction.channelId, async () => {
        const ticketChannel = await interaction.guild.channels
          .fetch(interaction.channelId)
          .catch(() => null);

        if (!ticketChannel) {
          await safeReply(interaction, 'This ticket channel no longer exists.');
          return;
        }

        const ticketTopic = /^ticket-owner:(\d+)(?::claimed:(\d+))?(?::opening:(\d+))?$/.exec(
          ticketChannel.topic || ''
        );

        if (!ticketTopic || ticketTopic[1] !== ownerId) {
          await safeReply(interaction, 'This ticket is already closed or is no longer valid.');
          return;
        }

        if (ticketTopic[2]) {
          await safeReply(interaction, 'This ticket has already been claimed.');
          return;
        }

        try {
          await ticketChannel.permissionOverwrites.edit(interaction.user.id, {
            ViewChannel: true,
            ReadMessageHistory: true,
            SendMessages: true,
            AttachFiles: true,
            EmbedLinks: true,
          });

          if (staffRoleId !== 'none') {
            await ticketChannel.permissionOverwrites.edit(staffRoleId, {
              ViewChannel: true,
              ReadMessageHistory: true,
              SendMessages: false,
              AttachFiles: false,
              EmbedLinks: false,
            });
          }

          await ticketChannel.setTopic(
            `ticket-owner:${ownerId}:claimed:${interaction.user.id}${ticketTopic[3] ? ':opening:' + ticketTopic[3] : ''}`
          );

          const unclaimButton = new ButtonBuilder()
            .setCustomId(`ticket:unclaim:${typeId}:${ownerId}:${staffRoleId}`)
            .setLabel('Unclaim')
            .setEmoji('↩️')
            .setStyle(ButtonStyle.Secondary);

          await ticketChannel.send({
            content: `✅ This ticket was claimed by ${interaction.user}.`,
            components: [
              new ActionRowBuilder().addComponents(unclaimButton)
            ],
            allowedMentions: {
              users: [interaction.user.id],
            },
          });
        } catch (error) {
          console.error('Ticket claim failed:', error);
          await safeReply(interaction, 'Could not claim this ticket.');
        }
      });

      return;
    }

    // UNCLAIM
    const unclaimMatch = /^ticket:unclaim:(general|bug|media):(\d+):(\d+|none)$/.exec(interaction.customId);

    if (unclaimMatch) {
      const [, typeId, ownerId, staffRoleId] = unclaimMatch;

      await interaction.deferUpdate();

      await runTicketUpdate(interaction.channelId, async () => {
        const ticketChannel = await interaction.guild.channels
          .fetch(interaction.channelId)
          .catch(() => null);

        if (!ticketChannel) {
          await safeReply(interaction, 'This ticket channel no longer exists.');
          return;
        }

        const ticketTopic = /^ticket-owner:(\d+):claimed:(\d+)(?::opening:(\d+))?$/.exec(
          ticketChannel.topic || ''
        );

        if (!ticketTopic || ticketTopic[1] !== ownerId) {
          await safeReply(interaction, 'This ticket is not currently claimed.');
          return;
        }

        const claimerId = ticketTopic[2];
        const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

        if (
          interaction.user.id !== claimerId &&
          !isAdmin &&
          interaction.user.id !== BOT_OWNER_ID
        ) {
          await safeReply(interaction, 'Only the staff member who claimed this ticket or an administrator can unclaim it.');
          return;
        }

        try {
          // Obnoví oprávnění staff role do původního stavu.
          if (staffRoleId !== 'none') {
            await ticketChannel.permissionOverwrites.edit(staffRoleId, {
              ViewChannel: true,
              ReadMessageHistory: true,
              SendMessages: true,
              AttachFiles: null,
              EmbedLinks: null,
            });
          }

          // Odstraní individuální oprávnění claimujícího,
          // ale pouze pokud jeho overwrite skutečně existuje.
          if (claimerId !== ownerId) {
            const claimerOverwrite = ticketChannel.permissionOverwrites.cache.get(claimerId);

            if (claimerOverwrite) {
              await ticketChannel.permissionOverwrites.delete(claimerId);
            }
          }

          // Topic se změní až po úspěšném obnovení oprávnění.
          await ticketChannel.setTopic(
            `ticket-owner:${ownerId}${ticketTopic[3] ? ':opening:' + ticketTopic[3] : ''}`
          );

          await ticketChannel.send({
            content: `↩️ This ticket was unclaimed by ${interaction.user}.`,
            allowedMentions: {
              users: [interaction.user.id],
            },
          });
        } catch (error) {
          console.error('Ticket unclaim failed:', error);
          await safeReply(interaction, 'Could not unclaim this ticket. Check the bot permissions and try again.');
        }
      });

      return;
    }

    // CLOSE
    const closeMatch = /^ticket:close:(general|bug|media):(\d+):(\d+|none)$/.exec(interaction.customId);

    if (closeMatch) {
      const [, typeId, ownerId, staffRoleId] = closeMatch;

      await interaction.deferUpdate();

      await runTicketUpdate(interaction.channelId, async () => {
        const ticketChannel = await interaction.guild.channels
          .fetch(interaction.channelId)
          .catch(() => null);

        if (!ticketChannel) {
          await safeReply(interaction, 'This ticket channel no longer exists.');
          return;
        }

        const ticketTopic = /^ticket-owner:(\d+)(?::claimed:(\d+))?(?::opening:(\d+))?$/.exec(
          ticketChannel.topic || ''
        );

        if (!ticketTopic || ticketTopic[1] !== ownerId) {
          await safeReply(interaction, 'This ticket is already closed or is no longer valid.');
          return;
        }

        const claimerId = ticketTopic[2];
        const ticketType = TICKET_TYPES.find(type => type.id === typeId);

        try {
          await ticketChannel.permissionOverwrites.edit(ownerId, {
            ViewChannel: true,
            ReadMessageHistory: true,
            SendMessages: false,
            AttachFiles: false,
            EmbedLinks: false,
          });

          if (staffRoleId !== 'none') {
            await ticketChannel.permissionOverwrites.edit(staffRoleId, {
              ViewChannel: true,
              ReadMessageHistory: true,
              SendMessages: false,
              AttachFiles: false,
              EmbedLinks: false,
            });
          }

          if (claimerId && claimerId !== ownerId) {
            await ticketChannel.permissionOverwrites.edit(claimerId, {
              ViewChannel: true,
              ReadMessageHistory: true,
              SendMessages: false,
              AttachFiles: false,
              EmbedLinks: false,
            });
          }

          const closedName = 'closed-' +
            ticketChannel.name.replace(/^closed-/, '').slice(0, 93);

          await ticketChannel.setName(closedName);

          await ticketChannel.setTopic(
            'ticket-closed:' + ownerId +
            (claimerId ? ':claimed:' + claimerId : '') +
            (ticketTopic[3] ? ':opening:' + ticketTopic[3] : '')
          );

          const deleteButton = new ButtonBuilder()
            .setCustomId('ticket:delete:' + ownerId + ':' + staffRoleId)
            .setLabel('Delete Channel')
            .setEmoji('🗑️')
            .setStyle(ButtonStyle.Danger);

          const closedPanel = new EmbedBuilder()
            .setColor(TICKET_CLOSED_RED)
            .setTitle('🔒 Ticket Closed')
            .setDescription(
              'This ticket has been closed and is now locked.\n\nOnly staff members and administrators can delete this channel.'
            )
            .addFields(
              {
                name: 'Status',
                value: 'Closed by ' + interaction.user.toString(),
                inline: true
              },
              {
                name: 'Channel',
                value: '`' + ticketChannel.name + '`',
                inline: true
              },
            )
            .setFooter({
              text: 'Glow Vanilla Support  •  Ticket closed'
            })
            .setTimestamp();

          await ticketChannel.send({
            embeds: [closedPanel],
            components: [
              new ActionRowBuilder().addComponents(deleteButton)
            ],
          });

          void sendTicketRatingRequest(
            ticketChannel,
            ownerId,
            interaction.user,
            ticketType,
            ticketTopic[3]
          ).catch(error => {
            console.error('Could not send ticket rating DM:', error);
          });
        } catch (error) {
          console.error('Ticket close failed:', error);
          await safeReply(interaction, 'Could not close this ticket. Check the bot permissions and try again.');
        }
      });

      return;
    }

    // DELETE
    const deleteMatch = /^ticket:delete:(\d+):(\d+|none)$/.exec(interaction.customId);

    if (deleteMatch) {
      const [, ownerId, staffRoleId] = deleteMatch;
      const isStaff = staffRoleId !== 'none' && interactionHasRole(interaction, staffRoleId);
      const isAdmin = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

      if (!isStaff && !isAdmin && interaction.user.id !== BOT_OWNER_ID) {
        await safeReply(interaction, 'Only ticket staff or administrators can delete this channel.');
        return;
      }

      if (!isClosedTicketChannel(interaction.channel, ownerId)) {
        await safeReply(interaction, 'Close this ticket before deleting its channel.');
        return;
      }

      const channel = interaction.channel;

      await interaction.deferUpdate();

      await channel.delete(
        'Ticket deleted by ' + interaction.user.tag
      ).catch(error => {
        console.error('Ticket channel deletion failed:', error);
      });

      return;
    }

  } catch (error) {
    console.error('Interaction handler failed:', error);

    await safeReply(
      interaction,
      'Something went wrong while handling that interaction. Please try again.'
    );
  }
});

client.login(token).catch(error => {
  console.error('Could not log in to Discord:', error);
  process.exitCode = 1;
});
