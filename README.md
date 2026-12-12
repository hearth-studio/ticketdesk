<p align="center"><img src="assets/icon.png" width="96" alt="ticketdesk icon"></p>

<h1 align="center">ticketdesk</h1>

<p align="center">by <a href="https://github.com/hearth-studio">Hearth</a></p>

Support tickets for Discord servers. Members click **Open a ticket**, fill in a short form, and get a private thread with your staff team. Staff claim it, sort it out, and close it with a reason. Closed tickets can be logged to a channel.

**[Add ticketdesk to your server](https://discord.com/oauth2/authorize?client_id=1581144349197213738)**

Built with discord.js v14 and TypeScript.

## Run it

1. `npm install`
2. Copy the bot token (Developer Portal → Bot → Reset Token), then run `scripts/setup-env.sh` to write `.env`. Or copy `.env.example` to `.env` and fill it in by hand.
3. `npm run deploy` registers commands.
4. `npm run dev` starts the bot with auto-reload.

## Commands

| Command | What it does |
| --- | --- |
| `/tickets setup` | Post the ticket panel in a channel, with the staff role and an optional log channel and panel text (Manage Server). |
| `/tickets list` | Open tickets, who claimed them, and how long they've been open (staff). |
| `/tickets add` · `remove` | Add someone to the current ticket, or remove them (the opener or staff). |
| `/help` | How it works. |

In a ticket: **Claim** / **Unclaim** (staff), **Close** (asks for an optional reason, then locks and archives the thread) and **Reopen**.

Staff means the staff role, or anyone with Manage Server or Manage Threads. The staff role is added to each new ticket by mentioning it, so it needs to be mentionable, or ticketdesk needs Mention All Roles in the panel channel. `/tickets setup` checks this for you.

Free tier: one open ticket per member, 25 open tickets per server.

## Data stored

Per ticket: server, number, thread and first message IDs, who opened it, the subject, who claimed it, and when it was opened and closed. Ticket details and close reasons are posted in Discord and not stored. Per server: the panel channel and message, staff role, and log channel. Closed tickets are forgotten after 30 days (the threads stay in Discord), and everything for a server is deleted when ticketdesk is removed from it.

## Permissions

View Channels, Send Messages, Embed Links, Create Private Threads, Send Messages in Threads and Manage Threads (to lock, archive and reopen tickets). Gateway intents: Guilds only.

Invite scopes: `bot applications.commands`, permissions integer `360777272320`.
