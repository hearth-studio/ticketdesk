import { readdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import type { Command } from "../types.js";

/** Loads every command file in this folder (except this index). */
export async function loadCommands(): Promise<Command[]> {
  const dir = dirname(fileURLToPath(import.meta.url));
  const files = (await readdir(dir)).filter(
    (f) => /\.(ts|js)$/.test(f) && !f.startsWith("index.") && !f.endsWith(".d.ts"),
  );
  const commands: Command[] = [];
  for (const file of files) {
    const mod = await import(pathToFileURL(join(dir, file)).href);
    const cmd: Command | undefined = mod.default;
    if (cmd && "data" in cmd && typeof cmd.execute === "function") commands.push(cmd);
    else console.warn(`[commands] ${file} has no default { data, execute } export, skipped`);
  }
  return commands;
}
