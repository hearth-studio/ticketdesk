import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  DiscordAPIError,
  EmbedBuilder,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type Embed,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type Role,
  type ThreadChannel,
} from "discord.js";
import { getSettings, now, openTickets, setClosed, type GuildSettings, type TicketRow } from "./db.js";

export const BRAND_COLOR = 0x2f80ed;
export const MAX_OPEN = 25;
export const MAX_SUBJECT = 100;
export const MAX_DETAILS = 1000;
export const MAX_REASON = 300;
export const KEEP_CLOSED_DAYS = 30;

/** Thrown for problems the user should see as-is. */
export class Denied extends Error {}

/** Staff: the configured staff role, or anyone who can manage the server or threads. */
export function isStaff(member: GuildMember, settings: GuildSettings): boolean {
  if (settings.staff_role_id && member.roles.cache.has(settings.staff_role_id)) return true;
  return member.permissions.has(PermissionFlagsBits.ManageGuild) || member.permissions.has(PermissionFlagsBits.ManageThreads);
}

export function canManageTicket(member: GuildMember, ticket: TicketRow): boolean {
  return member.id === ticket.opener_id || isStaff(member, getSettings(ticket.guild_id));
}

const PANEL_PERMS = [
  [PermissionFlagsBits.ViewChannel, "View Channel"],
  [PermissionFlagsBits.SendMessages, "Send Messages"],
  [PermissionFlagsBits.EmbedLinks, "Embed Links"],
  [PermissionFlagsBits.CreatePrivateThreads, "Create Private Threads"],
  [PermissionFlagsBits.SendMessagesInThreads, "Send Messages in Threads"],
  [PermissionFlagsBits.ManageThreads, "Manage Threads"],
] as const;

/** Why tickets can't be opened from this channel, or null if they can. */
export function panelProblem(channel: GuildBasedChannel, me: GuildMember): string | null {
  if (channel.type !== ChannelType.GuildText) return `${channel} must be a regular text channel (tickets are private threads in it).`;
  const perms = channel.permissionsFor(me);
  const missing = PANEL_PERMS.filter(([flag]) => !perms.has(flag)).map(([, name]) => name);
  return missing.length ? `I'm missing ${missing.join(", ")} in ${channel}.` : null;
}

/**
 * Staff are pulled into a new private thread by mentioning their role, which only works if the
 * role is mentionable or I can mention every role. Staff who can manage threads see every ticket anyway.
 */
export function staffProblem(role: Role, channel: GuildBasedChannel, me: GuildMember): string | null {
  if (role.id === role.guild.id) return "Pick a staff role other than @everyone.";
  if (role.managed) return `${role} belongs to a bot or integration. Pick your staff role.`;
  if (role.mentionable) return null;
  if (channel.permissionsFor(me).has(PermissionFlagsBits.MentionEveryone)) return null;
  if (channel.permissionsFor(role).has(PermissionFlagsBits.ManageThreads)) return null;
  return (
    `I can't add ${role} to new tickets. Do one of these, then run this again:\n` +
    `• Server Settings → Roles → ${role.name} → turn on **Allow anyone to @mention this role**\n` +
    `• or give me **Mention @everyone, @here, and All Roles** in ${channel}`
  );
}

export function logProblem(channel: GuildBasedChannel, me: GuildMember): string | null {
  if (!channel.isTextBased() || channel.isThread() || channel.isVoiceBased()) return `${channel} must be a text channel.`;
  const perms = channel.permissionsFor(me);
  const need = [
    [PermissionFlagsBits.ViewChannel, "View Channel"],
    [PermissionFlagsBits.SendMessages, "Send Messages"],
    [PermissionFlagsBits.EmbedLinks, "Embed Links"],
  ] as const;
  const missing = need.filter(([flag]) => !perms.has(flag)).map(([, name]) => name);
  return missing.length ? `I'm missing ${missing.join(", ")} in ${channel}.` : null;
}

export function panelMessage(text: string | null) {
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle("Need help?")
    .setDescription(text || "Click the button below to open a private ticket with the staff team. Only you and staff can see it.");
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("td:open").setLabel("Open a ticket").setEmoji("🎫").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [embed], components: [row] };
}

export function threadName(ticket: TicketRow): string {
  return `#${ticket.number} ${ticket.subject}`.slice(0, 100);
}

/** "3d 4h", "2h 5m", "12m", "<1m" */
export function formatDuration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return m ? `${m}m` : "<1m";
}

/**
 * The first message in a ticket. Details aren't stored in the database, so when the card is
 * re-rendered they're carried over from the existing embed.
 */
export function ticketCard(ticket: TicketRow, details: string | null) {
  const open = ticket.status === "open";
  const embed = new EmbedBuilder()
    .setColor(open ? BRAND_COLOR : 0x80848e)
    .setTitle(`#${ticket.number} ${ticket.subject}`.slice(0, 256))
    .addFields(
      { name: "Opened by", value: `<@${ticket.opener_id}>`, inline: true },
      { name: "Claimed by", value: ticket.claimed_by ? `<@${ticket.claimed_by}>` : "Nobody yet", inline: true },
      { name: "Status", value: open ? "🟢 Open" : "⚫ Closed", inline: true },
    )
    .setTimestamp(ticket.opened_at * 1000);
  if (details) embed.setDescription(details);

  const components = open
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId("td:claim")
            .setLabel(ticket.claimed_by ? "Unclaim" : "Claim")
            .setEmoji("🙋")
            .setStyle(ticket.claimed_by ? ButtonStyle.Secondary : ButtonStyle.Success),
          new ButtonBuilder().setCustomId("td:close").setLabel("Close").setEmoji("🔒").setStyle(ButtonStyle.Danger),
        ),
      ]
    : [];
  return { embeds: [embed], components };
}

export function detailsFrom(embeds: Embed[]): string | null {
  return embeds[0]?.description ?? null;
}

export function reopenRow() {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("td:reopen").setLabel("Reopen").setEmoji("🔓").setStyle(ButtonStyle.Secondary),
  );
}

/** Re-renders the card in an (unarchived) ticket thread. Failures are logged, not thrown. */
export async function refreshCard(thread: ThreadChannel, ticket: TicketRow) {
  if (!ticket.card_id) return;
  try {
    const card = await thread.messages.fetch(ticket.card_id);
    await card.edit(ticketCard(ticket, detailsFrom(card.embeds)));
  } catch (err) {
    console.warn(`[card] couldn't update ticket #${ticket.number}:`, (err as Error).message);
  }
}

export function isGone(err: unknown): boolean {
  return (
    err instanceof DiscordAPIError &&
    (err.code === RESTJSONErrorCodes.UnknownChannel || err.code === RESTJSONErrorCodes.UnknownMessage)
  );
}

/** Fetches a ticket's thread, or null if it was deleted. */
export async function fetchThread(guild: Guild, threadId: string | null): Promise<ThreadChannel | null> {
  if (!threadId) return null;
  try {
    const ch = await guild.channels.fetch(threadId);
    return ch?.isThread() ? ch : null;
  } catch (err) {
    if (isGone(err)) return null;
    throw err;
  }
}

/** Closes open tickets whose threads were deleted (e.g. the whole channel went). */
export async function reconcile(guild: Guild): Promise<TicketRow[]> {
  const live: TicketRow[] = [];
  for (const t of openTickets(guild.id)) {
    if (await fetchThread(guild, t.thread_id)) live.push(t);
    else setClosed(t.id);
  }
  return live;
}

export function ticketLine(t: TicketRow): string {
  const claimed = t.claimed_by ? `claimed by <@${t.claimed_by}>` : "**unclaimed**";
  return `**#${t.number}** <#${t.thread_id}> · <@${t.opener_id}> · opened <t:${t.opened_at}:R> · ${claimed}`;
}

