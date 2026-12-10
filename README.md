# Flow Launcher Bot

A Discord support ticket bot built with Node.js and discord.js.

## Requirements

- Node.js 20 or newer
- A Discord application and bot
- The bot invited with the `bot` and `applications.commands` scopes
- Bot permissions: Manage Channels, Manage Messages, View Channels, Send Messages, Embed Links, and Read Message History

## Setup

1. Run `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`.
4. Optionally set `DISCORD_GUILD_ID` to register commands in a specific server; otherwise the bot uses the server containing its configured welcome channel for instant updates.
5. In the Discord Developer Portal, enable **Message Content Intent** under **Bot → Privileged Gateway Intents**.
6. Run `npm start`.

The bot registers its slash command when it starts. Alternatively, run `npm run deploy`.

## Owner leave command

The bot owner (user ID `1512070602394177675`) can type `?leave` in a server to delete the bot's messages from channels and accessible active or archived threads, then make the bot leave that server. It sends a cleanup summary by DM. Channels or threads the bot cannot access are listed as skipped. This is a destructive, owner-only emergency command.

## Server backup

Server administrators and the bot owner (user ID `1512070602394177675`) can run `/backup` to save the current roles and supported channel structure (categories, text, announcement, voice, and stage channels), including permission overwrites, in `data/server-backup-<server-id>.json`. Run `/build` to recreate missing roles and channels from that snapshot; existing matching channels also have their saved permissions restored. The restore is designed to be repeatable.

Keep the host's `data` folder on persistent storage. This backup does not include messages, members, bans, integrations, webhooks, or the server itself. If the bot is removed or loses Manage Roles/Manage Channels permissions, it cannot restore the structure. The bot owner ID can run every bot command without having server administrator permissions. The bot itself still needs **Manage Roles** and **Manage Channels**; its highest role must be above roles it needs to create or edit.

## Message deletion

Moderators with **Manage Messages** can run `?delete <number>` to delete up to 99 recent messages in the current channel. The command message is deleted too; its confirmation disappears after five seconds.

## Honeypot

An administrator can run `/honeypot` to post the warning panel in channel `1573806151403835605`. Members who send a message there are banned, and the panel counter increments after a successful ban. The count and panel message ID are saved in `data/honeypot-count.json`; keep the `data` folder on persistent storage to preserve them across restarts. The bot needs **Ban Members** permission.

## Rules panel

A server administrator can run `/rules` to post the blue server rules panel in channel `1563677775045468302`. The command is registered when the bot starts.

## Ticket setup

A server administrator runs `/ticket-panel` in the channel where the panel should appear and optionally selects the staff role. New tickets are created under category `1563684117890076722`.

The blue panel has three choices: **General Support** for help with the launcher or hack client, **Bug Report**, and **Media**. Each creates a private channel named with a sequence number and category, such as `general-001`. The counter is stored in `data/ticket-counters.json`; keep the `data` folder on persistent storage so numbering continues after restarts. Staff can claim a ticket; after claiming, the staff role becomes read-only while the claimer and server administrators can write. The claimer or an administrator can use **Unclaim** to release it and restore staff write access. Anyone who can access the ticket can close it. Closing posts a separate **CLOSED TICKET** panel with **Delete channel** and **Reopen ticket**; deleting then asks for confirmation. Staff or administrators can delete channels.

The bot needs permission to manage channels and create channels in category `1563684117890076722`.
