import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const dataDir = resolve(process.env.DATA_DIR || "data");
mkdirSync(dataDir, { recursive: true });

const db = new Database(join(dataDir, "ticketdesk.db"));
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS tickets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id   TEXT    NOT NULL,
    number     INTEGER NOT NULL, -- per-server ticket number shown to users (#1, #2, ...)
    thread_id  TEXT,             -- set right after the thread is created
    card_id    TEXT,             -- the first message in the thread, edited when the ticket changes
    opener_id  TEXT    NOT NULL,
    subject    TEXT    NOT NULL,
    status     TEXT    NOT NULL CHECK (status IN ('open', 'closed')),
    claimed_by TEXT,
    opened_at  INTEGER NOT NULL,
    closed_at  INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS tickets_number ON tickets(guild_id, number);
  CREATE INDEX IF NOT EXISTS tickets_thread ON tickets(thread_id);

  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id         TEXT PRIMARY KEY,
    panel_channel_id TEXT,
    panel_message_id TEXT,
    staff_role_id    TEXT,
    log_channel_id   TEXT
  );
`);

export interface TicketRow {
  id: number;
  guild_id: string;
  number: number;
  thread_id: string | null;
  card_id: string | null;
  opener_id: string;
  subject: string;
  status: "open" | "closed";
  claimed_by: string | null;
  opened_at: number;
  closed_at: number | null;
}

export interface GuildSettings {
  guild_id: string;
  panel_channel_id: string | null;
  panel_message_id: string | null;
  staff_role_id: string | null;
  log_channel_id: string | null;
}

export const now = () => Math.floor(Date.now() / 1000);

/** Reserves the next ticket number. The thread id is filled in once the thread exists. */
export function createTicket(guildId: string, openerId: string, subject: string): TicketRow {
  return db.transaction(() => {
    const { n } = db.prepare(`SELECT COALESCE(MAX(number), 0) + 1 AS n FROM tickets WHERE guild_id = ?`).get(guildId) as { n: number };
    const res = db
      .prepare(`INSERT INTO tickets (guild_id, number, opener_id, subject, status, opened_at) VALUES (?, ?, ?, ?, 'open', ?)`)
      .run(guildId, n, openerId, subject, now());
    return db.prepare(`SELECT * FROM tickets WHERE id = ?`).get(res.lastInsertRowid) as TicketRow;
  })();
}

export function attachThread(id: number, threadId: string, cardId: string) {
  db.prepare(`UPDATE tickets SET thread_id = ?, card_id = ? WHERE id = ?`).run(threadId, cardId, id);
}

/** Used when creating the thread failed, so the number isn't held by a ticket that doesn't exist. */
export function deleteTicket(id: number) {
  db.prepare(`DELETE FROM tickets WHERE id = ?`).run(id);
}

export function ticketByThread(threadId: string): TicketRow | undefined {
  return db.prepare(`SELECT * FROM tickets WHERE thread_id = ?`).get(threadId) as TicketRow | undefined;
}

export function openTickets(guildId: string): TicketRow[] {
  return db.prepare(`SELECT * FROM tickets WHERE guild_id = ? AND status = 'open' ORDER BY number`).all(guildId) as TicketRow[];
}

export function countOpen(guildId: string): number {
  return (db.prepare(`SELECT COUNT(*) AS c FROM tickets WHERE guild_id = ? AND status = 'open'`).get(guildId) as { c: number }).c;
}

export function openTicketFor(guildId: string, openerId: string): TicketRow | undefined {
  return db
    .prepare(`SELECT * FROM tickets WHERE guild_id = ? AND opener_id = ? AND status = 'open' ORDER BY number DESC LIMIT 1`)
    .get(guildId, openerId) as TicketRow | undefined;
}

export function setClaimed(id: number, userId: string | null) {
  db.prepare(`UPDATE tickets SET claimed_by = ? WHERE id = ?`).run(userId, id);
}

export function setClosed(id: number) {
  db.prepare(`UPDATE tickets SET status = 'closed', closed_at = ? WHERE id = ?`).run(now(), id);
}

export function setReopened(id: number) {
  db.prepare(`UPDATE tickets SET status = 'open', closed_at = NULL WHERE id = ?`).run(id);
}

/** Deletes closed tickets older than `days`. Returns how many were removed. */
export function pruneClosed(days: number): number {
  return db.prepare(`DELETE FROM tickets WHERE status = 'closed' AND closed_at < ?`).run(now() - days * 86400).changes;
}

export function getSettings(guildId: string): GuildSettings {
  return (
    (db.prepare(`SELECT * FROM guild_settings WHERE guild_id = ?`).get(guildId) as GuildSettings | undefined) ?? {
      guild_id: guildId,
      panel_channel_id: null,
      panel_message_id: null,
      staff_role_id: null,
      log_channel_id: null,
    }
  );
}

export function saveSettings(s: GuildSettings) {
  db.prepare(
    `INSERT INTO guild_settings (guild_id, panel_channel_id, panel_message_id, staff_role_id, log_channel_id)
     VALUES (@guild_id, @panel_channel_id, @panel_message_id, @staff_role_id, @log_channel_id)
     ON CONFLICT(guild_id) DO UPDATE SET panel_channel_id = excluded.panel_channel_id,
       panel_message_id = excluded.panel_message_id, staff_role_id = excluded.staff_role_id,
       log_channel_id = excluded.log_channel_id`,
  ).run(s);
}

export function storedGuildIds(): string[] {
  const rows = db.prepare(`SELECT guild_id FROM tickets UNION SELECT guild_id FROM guild_settings`).all() as { guild_id: string }[];
  return rows.map((r) => r.guild_id);
}

export function deleteGuildData(guildId: string) {
  db.transaction(() => {
    db.prepare(`DELETE FROM tickets WHERE guild_id = ?`).run(guildId);
    db.prepare(`DELETE FROM guild_settings WHERE guild_id = ?`).run(guildId);
  })();
}
