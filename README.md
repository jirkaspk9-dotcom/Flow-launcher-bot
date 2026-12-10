# Flow Launcher Bot

A polished Discord bot for Flow Launcher community support, moderation, and server utilities. Built with Node.js 20+ and discord.js 14.

## Features

- Private support tickets for General Support, Bug Reports, and Media
- Staff claim and unclaim controls, close and reopen actions, and confirmed channel deletion
- Link moderation with a role allowlist
- Welcome messages with invite attribution
- Server rules and honeypot panels
- Server layout backup and restore
- Owner-only invite link and emergency leave tools
- Useful member, server, and connection status commands

## Requirements

- Node.js 20 or newer
- A Discord application and bot
- The bot invited with the `bot` and `applications.commands` scopes
- Bot permissions: Manage Channels, Manage Roles, View Audit Log, Ban Members, Manage Messages, View Channels, Send Messages, Embed Links, and Read Message History
- Message Content Intent enabled in **Developer Portal → Bot → Privileged Gateway Intents**

## Setup

1. Run `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`. Optionally set `DISCORD_GUILD_ID` for command registration in a specific server.
4. Run `npm start`; or run `npm run deploy` to register slash commands separately.

Keep `.env` private and never commit your bot token. The bot uses persistent files in `data/` for ticket numbering, honeypot state, and server backups. Configure persistent storage on your hosting provider so these survive redeployments.

## Commands

| Command | Purpose |
| --- | --- |
| `/help` | Show the command guide |
| `/ping` | Check WebSocket and interaction latency |
| `/server-info` | Show server details |
| `/user-info [user]` | Show account, join, and role information |
| `/clear amount` | Delete 1–99 recent messages; requires Manage Messages |
| `/ticket-panel [staff_role]` | Post the ticket panel |
| `/rules` | Post the rules panel |
| `/honeypot` | Post the honeypot panel |
| `/rizz-ai` | Get a friendly pickup line |
| `/backup` | Save the server layout |
| `/build` | Restore the saved server layout |
| `/add` | Get the server invite button (bot owner only) |
| `?delete <number>` | Prefix alternative for deleting up to 99 recent messages |
| `?leave` | Owner-only emergency cleanup and leave action |

Owner ID `1512070602394177675` can use owner tools without Administrator permission. The bot also sends this owner an **Add Bot** invite button by DM on startup if it cannot find a recent copy of that invite message. If DMs are closed, the bot logs the delivery failure.

## Tickets

Run `/ticket-panel` where members should open tickets. Optionally select the staff role. Clicking a category opens a private form with a question tailored to General Support, Bug Report, or Media. The member's response is shown at the top of the ticket. Tickets are created in category `1563684117890076722` and named by type and sequence, for example `general-0001`.

Members can close their ticket. Staff can claim it; while claimed, the selected staff role is read-only and the claimer can reply. The claimer or an administrator can unclaim. Closing posts a separate panel to reopen or delete the ticket; deletion requires confirmation. After closing, the bot DMs the ticket opener a 1–5 star survey. Once submitted, a compact feedback card with the original request, opener, closer, ticket, and rating is posted in channel `1573498937061412947`. The bot needs permission to DM members, and the feedback channel must be accessible to it.

The bot needs Manage Channels permission and access to the configured ticket category.

## Moderation and server panels

- Links are removed and the author receives a temporary warning, except for members with the configured allowed-link role `1574689652278038548`.
- `/clear` and `?delete` remove up to 99 recent messages. Discord skips messages older than 14 days.
- `/rules` posts the rules panel in channel `1563677775045468302`.
- `/honeypot` posts the warning panel in channel `1573806151403835605`. Sending a message there results in a ban; the count is stored in `data/honeypot-count.json`.
- New members are welcomed in channel `1563677773514539108`, with updates linked to `1563677772545663076`.

Configure the bot's role above roles it needs to manage. For moderation actions, Discord also requires the bot's role to be higher than the affected member's roles.

## Server backup

Administrators and the bot owner can run `/backup` to save supported roles and channel structure to `data/server-backup-<server-id>.json`. Supported channels include categories, text, announcement, voice, stage, and forum channels. Run `/build` to restore missing roles and channels and reapply saved channel settings and permissions. The restore prefers original channel IDs and avoids matching one live channel to multiple saved entries. Its response shows the snapshot time, saved channel count, and channel restore errors.

Backups include supported server structure and permission overwrites. They do not include messages, members, bans, integrations, webhooks, or the server itself. Keep persistent `data/` storage and verify a backup exists before attempting a restore. If a channel was deleted before the latest backup, it cannot be recreated from that snapshot.

## Owner emergency leave

The bot owner can type `?leave` in a server. It attempts to remove the bot's messages from accessible channels and threads, sends a cleanup summary by DM, and then leaves the server. It is an irreversible server action.
