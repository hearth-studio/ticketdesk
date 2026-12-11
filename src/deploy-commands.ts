import { REST, Routes } from "discord.js";
import { loadCommands } from "./commands/index.js";

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) throw new Error("DISCORD_TOKEN and CLIENT_ID must be set in .env");

// `--clear` registers an empty list, removing the commands (e.g. leftover test-server commands).
const clear = process.argv.includes("--clear");
const body = clear ? [] : (await loadCommands()).map((c) => c.data.toJSON());
const rest = new REST().setToken(DISCORD_TOKEN);

const route = GUILD_ID
  ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID) // instant, test server only
  : Routes.applicationCommands(CLIENT_ID); // global

await rest.put(route, { body });
console.log(`Registered ${body.length} command(s) ${GUILD_ID ? `to guild ${GUILD_ID}` : "globally"}.`);
