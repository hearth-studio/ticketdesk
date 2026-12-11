import { Client, Collection, Events, GatewayIntentBits, MessageFlags, type Interaction } from "discord.js";
import { loadCommands } from "./commands/index.js";
import { deleteGuildData, pruneClosed, setClosed, storedGuildIds, ticketByThread } from "./db.js";
import {
  handleClaim,
  handleCloseButton,
  handleCloseModal,
  handleOpenButton,
  handleOpenModal,
  handleReopen,
} from "./interactions/ticket.js";
import { KEEP_CLOSED_DAYS } from "./tickets.js";
import type { Command } from "./types.js";

const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error("DISCORD_TOKEN is missing. Copy .env.example to .env and fill it in.");

// Guilds is the only intent needed: slash commands, buttons, modals, threads, and permission lookups.
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const commands = new Collection<string, Command>();
for (const cmd of await loadCommands()) commands.set(cmd.data.name, cmd);

client.once(Events.ClientReady, (c) => {
  console.log(`Ready as ${c.user.tag} in ${c.guilds.cache.size} server(s) with ${commands.size} command(s)`);
  // Catch removals that happened while the bot was offline. Single-process only (no sharding).
  const gone = storedGuildIds().filter((id) => !c.guilds.cache.has(id));
  for (const id of gone) deleteGuildData(id);
  if (gone.length) console.log(`Deleted data for ${gone.length} server(s) ticketdesk was removed from while offline`);

  const prune = () => {
    const n = pruneClosed(KEEP_CLOSED_DAYS);
    if (n) console.log(`Forgot ${n} ticket(s) closed more than ${KEEP_CLOSED_DAYS} days ago`);
  };
  prune();
  setInterval(prune, 6 * 3600 * 1000).unref();
});

client.on(Events.GuildCreate, () => {
  console.log(`Joined a server (now in ${client.guilds.cache.size})`);
});

// Delete a server's tickets and settings when the bot is removed from it.
client.on(Events.GuildDelete, (guild) => {
  if (!guild.available) return;
  deleteGuildData(guild.id);
  console.log(`Removed from a server (now in ${client.guilds.cache.size}); its data was deleted`);
});

// A deleted ticket thread no longer counts as open.
client.on(Events.ThreadDelete, (thread) => {
  const ticket = ticketByThread(thread.id);
  if (ticket?.status === "open") setClosed(ticket.id);
});

async function replyError(interaction: Interaction, label: string, err: unknown) {
  console.error(`[${label}]`, err);
  if (!interaction.isRepliable()) return;
  const msg = { content: "Something went wrong. Please try again.", flags: MessageFlags.Ephemeral } as const;
  if (interaction.replied || interaction.deferred) await interaction.followUp(msg).catch(() => {});
  else await interaction.reply(msg).catch(() => {});
}

const buttons: Record<string, (i: never) => Promise<void>> = {
  "td:open": handleOpenButton,
  "td:claim": handleClaim,
  "td:close": handleCloseButton,
  "td:reopen": handleReopen,
};
const modals: Record<string, (i: never) => Promise<void>> = {
  "td:openm": handleOpenModal,
  "td:closem": handleCloseModal,
};

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton() || interaction.isModalSubmit()) {
    const handler = (interaction.isButton() ? buttons : modals)[interaction.customId] as ((i: Interaction) => Promise<void>) | undefined;
    await handler?.(interaction).catch((err) => replyError(interaction, interaction.customId, err));
    return;
  }

  if (!interaction.isChatInputCommand()) return;
  const command = commands.get(interaction.commandName);
  if (!command) return;
  try {
    await command.execute(interaction);
  } catch (err) {
    await replyError(interaction, `/${interaction.commandName}`, err);
  }
});

await client.login(token);
