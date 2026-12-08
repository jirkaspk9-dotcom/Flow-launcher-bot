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
4. Optionally set `DISCORD_GUILD_ID` to register commands instantly in one development server.
5. In the Discord Developer Portal, enable **Message Content Intent** under **Bot → Privileged Gateway Intents**.
6. Run `npm start`.

The bot registers its slash command when it starts. Alternatively, run `npm run deploy`.

## Ticket setup

A server administrator runs `/ticket-panel` in the channel where the panel should appear. Optionally select a category for new ticket channels and a staff role.

The blue panel has three choices: **General Support** for help with the launcher or hack client, **Bug Report**, and **Media**. Each creates a private channel labeled for that category. The ticket creator and selected staff role can view it. The creator, staff, or an administrator can close it with **Close ticket**. Closed channels remain available to staff so they can review or remove them.

The bot needs permission to manage channels and create channels in the chosen category.
