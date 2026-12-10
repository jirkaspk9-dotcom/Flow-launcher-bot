const fs = require('node:fs');
const path = require('node:path');
const { ChannelType } = require('discord.js');

const DATA_DIR = path.join(__dirname, 'data');
const supportedChannelTypes = new Set([
  ChannelType.GuildCategory,
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.GuildForum,
]);

function backupPath(guildId) {
  return path.join(DATA_DIR, 'server-backup-' + guildId + '.json');
}

async function createServerBackup(guild) {
  const [roles, channels] = await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
  const roleList = [...roles.values()]
    .filter(role => role.id !== guild.id && !role.managed)
    .map(role => ({
      id: role.id,
      name: role.name,
      color: role.color,
      hoist: role.hoist,
      mentionable: role.mentionable,
      permissions: role.permissions.bitfield.toString(),
      position: role.position,
    }));

  const channelList = [...channels.values()]
    .filter(channel => supportedChannelTypes.has(channel.type))
    .map(channel => ({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      parentId: channel.parentId || null,
      parentName: channel.parent?.name || null,
      position: channel.position,
      topic: 'topic' in channel ? channel.topic : null,
      nsfw: 'nsfw' in channel ? channel.nsfw : false,
      rateLimitPerUser: 'rateLimitPerUser' in channel ? channel.rateLimitPerUser : 0,
      bitrate: 'bitrate' in channel ? channel.bitrate : null,
      userLimit: 'userLimit' in channel ? channel.userLimit : null,
      availableTags: 'availableTags' in channel
        ? channel.availableTags.map(tag => ({
            name: tag.name,
            moderated: tag.moderated,
            emojiId: tag.emojiId,
            emojiName: tag.emojiName,
          }))
        : null,
      defaultReactionEmoji: 'defaultReactionEmoji' in channel ? channel.defaultReactionEmoji : null,
      defaultSortOrder: 'defaultSortOrder' in channel ? channel.defaultSortOrder : null,
      defaultForumLayout: 'defaultForumLayout' in channel ? channel.defaultForumLayout : null,
      defaultThreadRateLimitPerUser: 'defaultThreadRateLimitPerUser' in channel
        ? channel.defaultThreadRateLimitPerUser
        : null,
      permissionOverwrites: channel.permissionOverwrites.cache.map(overwrite => ({
        id: overwrite.id,
        type: overwrite.type,
        roleName: overwrite.type === 0 ? roles.get(overwrite.id)?.name || null : null,
        allow: overwrite.allow.bitfield.toString(),
        deny: overwrite.deny.bitfield.toString(),
      })),
    }));

  const backup = {
    version: 1,
    guildId: guild.id,
    guildName: guild.name,
    createdAt: new Date().toISOString(),
    roles: roleList,
    channels: channelList,
  };

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(backupPath(guild.id), JSON.stringify(backup, null, 2));
  return {
    roles: roleList.length,
    channels: channelList.length,
    createdAt: backup.createdAt,
  };
}

async function buildServerFromBackup(guild) {
  const file = backupPath(guild.id);
  if (!fs.existsSync(file)) {
    throw new Error('No backup found. Run /backup first.');
  }

  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (backup.guildId !== guild.id || backup.version !== 1) {
    throw new Error('The saved backup does not match this server or has an unsupported version.');
  }

  const errors = [];
  const rolesByOldId = new Map([[guild.id, guild.id]]);
  const roles = await guild.roles.fetch();

  for (const savedRole of [...backup.roles].sort((a, b) => a.position - b.position)) {
    try {
      let role = roles.find(existing => existing.name === savedRole.name && !existing.managed);
      if (!role) {
        role = await guild.roles.create({
          name: savedRole.name,
          color: savedRole.color,
          hoist: savedRole.hoist,
          mentionable: savedRole.mentionable,
          permissions: savedRole.permissions,
          reason: 'Restore server structure from backup',
        });
      }
      rolesByOldId.set(savedRole.id, role.id);
      if (!role.managed && role.position !== savedRole.position) {
        await role.setPosition(savedRole.position).catch(error => {
          errors.push('Could not restore position for role ' + savedRole.name + ': ' + error.message);
        });
      }
    } catch (error) {
      errors.push('Could not restore role ' + savedRole.name + ': ' + error.message);
    }
  }

  const channels = await guild.channels.fetch();
  const channelsByOldId = new Map();
  const matchedChannelIds = new Set();
  const orderedChannels = [...backup.channels].sort((a, b) => {
    const categoryOrder = Number(b.type === ChannelType.GuildCategory) - Number(a.type === ChannelType.GuildCategory);
    return categoryOrder || a.position - b.position;
  });

  for (const savedChannel of orderedChannels) {
    try {
      const expectedParentName = savedChannel.parentName;
      const expectedParentId = savedChannel.parentId
        ? channelsByOldId.get(savedChannel.parentId)
        : null;
      let channel = channels.get(savedChannel.id);
      if (channel && channel.type !== savedChannel.type) channel = null;

      if (!channel) {
        channel = channels.find(existing =>
          !matchedChannelIds.has(existing.id) &&
          existing.type === savedChannel.type &&
          existing.name === savedChannel.name &&
          (expectedParentId
            ? existing.parentId === expectedParentId
            : (existing.parent?.name || null) === expectedParentName)
        );
      }

      const permissionOverwrites = savedChannel.permissionOverwrites.flatMap(overwrite => {
        let targetId = overwrite.id;
        if (overwrite.type === 0) {
          targetId = rolesByOldId.get(overwrite.id);
          if (!targetId && overwrite.roleName) {
            targetId = roles.find(role => role.name === overwrite.roleName)?.id;
          }
          if (!targetId) return [];
        }
        return [{
          id: targetId,
          type: overwrite.type,
          allow: overwrite.allow,
          deny: overwrite.deny,
        }];
      });

      if (!channel) {
        const options = {
          name: savedChannel.name,
          type: savedChannel.type,
          permissionOverwrites,
          reason: 'Restore server structure from backup',
        };
        if (savedChannel.parentId && channelsByOldId.has(savedChannel.parentId)) {
          options.parent = channelsByOldId.get(savedChannel.parentId);
        }
        options.position = savedChannel.position;
        if (savedChannel.topic) options.topic = savedChannel.topic;
        if (savedChannel.nsfw) options.nsfw = true;
        if (savedChannel.rateLimitPerUser) options.rateLimitPerUser = savedChannel.rateLimitPerUser;
        if (savedChannel.bitrate) options.bitrate = savedChannel.bitrate;
        if (savedChannel.userLimit) options.userLimit = savedChannel.userLimit;
        if (savedChannel.availableTags) options.availableTags = savedChannel.availableTags;
        if (savedChannel.defaultReactionEmoji) options.defaultReactionEmoji = savedChannel.defaultReactionEmoji;
        if (savedChannel.defaultSortOrder !== null && savedChannel.defaultSortOrder !== undefined) {
          options.defaultSortOrder = savedChannel.defaultSortOrder;
        }
        if (savedChannel.defaultForumLayout !== null && savedChannel.defaultForumLayout !== undefined) {
          options.defaultForumLayout = savedChannel.defaultForumLayout;
        }
        if (savedChannel.defaultThreadRateLimitPerUser) {
          options.defaultThreadRateLimitPerUser = savedChannel.defaultThreadRateLimitPerUser;
        }
        channel = await guild.channels.create(options);
        channels.set(channel.id, channel);
      } else {
        const existingCategory = savedChannel.parentId && channelsByOldId.get(savedChannel.parentId);
        if (existingCategory && channel.parentId !== existingCategory) {
          await channel.setParent(existingCategory, { lockPermissions: false });
        }

        const editOptions = {
          name: savedChannel.name,
          position: savedChannel.position,
        };
        if ('topic' in channel) editOptions.topic = savedChannel.topic;
        if ('nsfw' in channel) editOptions.nsfw = savedChannel.nsfw;
        if ('rateLimitPerUser' in channel) editOptions.rateLimitPerUser = savedChannel.rateLimitPerUser;
        if ('bitrate' in channel && savedChannel.bitrate) editOptions.bitrate = savedChannel.bitrate;
        if ('userLimit' in channel) editOptions.userLimit = savedChannel.userLimit;
        if ('availableTags' in channel && savedChannel.availableTags) {
          editOptions.availableTags = savedChannel.availableTags;
        }
        if ('defaultReactionEmoji' in channel && savedChannel.defaultReactionEmoji) {
          editOptions.defaultReactionEmoji = savedChannel.defaultReactionEmoji;
        }
        if ('defaultSortOrder' in channel && savedChannel.defaultSortOrder !== null) {
          editOptions.defaultSortOrder = savedChannel.defaultSortOrder;
        }
        if ('defaultForumLayout' in channel && savedChannel.defaultForumLayout !== null) {
          editOptions.defaultForumLayout = savedChannel.defaultForumLayout;
        }
        if ('defaultThreadRateLimitPerUser' in channel && savedChannel.defaultThreadRateLimitPerUser !== null) {
          editOptions.defaultThreadRateLimitPerUser = savedChannel.defaultThreadRateLimitPerUser;
        }
        await channel.edit(editOptions, 'Restore channel settings from backup');
        await channel.permissionOverwrites.set(permissionOverwrites, 'Restore permissions from backup');
      }

      matchedChannelIds.add(channel.id);
      channelsByOldId.set(savedChannel.id, channel.id);
    } catch (error) {
      errors.push('Could not restore channel ' + savedChannel.name + ': ' + error.message);
    }
  }

  return {
    rolesRestored: rolesByOldId.size - 1,
    channelsRestored: channelsByOldId.size,
    channelsInBackup: backup.channels.length,
    backupCreatedAt: backup.createdAt,
    errors,
  };
}

module.exports = { createServerBackup, buildServerFromBackup };
