import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { getSettings, saveSettings, ticketByThread } from "../db.js";
import {
  BRAND_COLOR,
  MAX_OPEN,
  canManageTicket,
  isGone,
  isStaff,
  logProblem,
  panelMessage,
  panelProblem,
  reconcile,
  staffProblem,
  ticketLine,
} from "../tickets.js";
import type { Command } from "../types.js";

const command: Command = {
  data: new SlashCommandBuilder()
    .setName("tickets")
    .setDescription("Support tickets.")
    .setDMPermission(false)
    .addSubcommand((s) =>
      s
        .setName("setup")
        .setDescription("Post the ticket panel in a channel (Manage Server).")
        .addChannelOption((o) =>
          o.setName("channel").setDescription("Where the panel goes. Tickets open as private threads here.").addChannelTypes(ChannelType.GuildText).setRequired(true),
        )
        .addRoleOption((o) => o.setName("staff_role").setDescription("The role that handles tickets.").setRequired(true))
        .addChannelOption((o) =>
          o.setName("log_channel").setDescription("Optional: where to log closed tickets.").addChannelTypes(ChannelType.GuildText),
        )
        .addStringOption((o) => o.setName("message").setDescription("Optional: text shown on the panel.").setMaxLength(1000)),
    )
    .addSubcommand((s) => s.setName("list").setDescription("Open tickets, who claimed them, and how long they've waited (staff)."))
    .addSubcommand((s) =>
      s
        .setName("add")
        .setDescription("Add someone to this ticket.")
        .addUserOption((o) => o.setName("user").setDescription("Who to add.").setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName("remove")
        .setDescription("Remove someone from this ticket.")
        .addUserOption((o) => o.setName("user").setDescription("Who to remove.").setRequired(true)),
    ),

  async execute(interaction) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply({ content: "Use this in a server.", flags: MessageFlags.Ephemeral });
      return;
    }
    const sub = interaction.options.getSubcommand();
    if (sub === "setup") return setup(interaction);
    if (sub === "list") return list(interaction);
    return addOrRemove(interaction, sub === "add");
  },
};

async function setup(interaction: ChatInputCommandInteraction<"cached">) {
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: "You need **Manage Server** to set up tickets.", flags: MessageFlags.Ephemeral });
    return;
  }
  const channel = interaction.options.getChannel("channel", true);
  const role = interaction.options.getRole("staff_role", true);
  const log = interaction.options.getChannel("log_channel");
  const text = interaction.options.getString("message");
  const me = interaction.guild.members.me!;

  const problem = panelProblem(channel, me) ?? staffProblem(role, channel, me) ?? (log ? logProblem(log, me) : null);
  if (problem) {
    await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
    return;
  }
  if (!channel.isSendable()) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const old = getSettings(interaction.guildId);
  const panel = await channel.send(panelMessage(text));
  saveSettings({
    guild_id: interaction.guildId,
    panel_channel_id: channel.id,
    panel_message_id: panel.id,
    staff_role_id: role.id,
    log_channel_id: log?.id ?? null,
  });

  // Remove the previous panel so there's only one button to open tickets.
  if (old.panel_channel_id && old.panel_message_id && old.panel_message_id !== panel.id) {
    const oldChannel = interaction.guild.channels.cache.get(old.panel_channel_id);
    if (oldChannel?.isTextBased()) await oldChannel.messages.delete(old.panel_message_id).catch(() => {});
  }

  await interaction.editReply(
    [
      `Ticket panel posted in ${channel}. Tickets open as private threads there, and ${role} is added to each one.`,
      log ? `Closed tickets are logged in ${log}.` : "Tip: add `log_channel` to keep a record of closed tickets.",
    ].join("\n"),
  );
}

async function list(interaction: ChatInputCommandInteraction<"cached">) {
  if (!isStaff(interaction.member, getSettings(interaction.guildId))) {
    await interaction.reply({ content: "Only staff can list tickets.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const open = await reconcile(interaction.guild);
  const unclaimed = open.filter((t) => !t.claimed_by).length;
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`Open tickets (${open.length}/${MAX_OPEN})`)
    .setDescription(open.length ? open.map(ticketLine).join("\n").slice(0, 4096) : "No open tickets. 🎉")
    .setFooter({ text: open.length ? `${unclaimed} unclaimed` : "All caught up" });
  await interaction.editReply({ embeds: [embed] });
}

async function addOrRemove(interaction: ChatInputCommandInteraction<"cached">, add: boolean) {
  const thread = interaction.channel;
  const ticket = thread?.isThread() ? ticketByThread(thread.id) : undefined;
  if (!thread?.isThread() || !ticket) {
    await interaction.reply({ content: "Use this inside a ticket.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (!canManageTicket(interaction.member, ticket)) {
    await interaction.reply({ content: "Only the person who opened this ticket or staff can do that.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (ticket.status !== "open") {
    await interaction.reply({ content: "This ticket is closed. Reopen it first.", flags: MessageFlags.Ephemeral });
    return;
  }
  const user = interaction.options.getUser("user", true);
  if (user.bot) {
    await interaction.reply({ content: "Bots can't be added to tickets.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (!add && user.id === ticket.opener_id) {
    await interaction.reply({ content: "You can't remove the person who opened the ticket. Close it instead.", flags: MessageFlags.Ephemeral });
    return;
  }

  try {
    if (add) await thread.members.add(user.id);
    else await thread.members.remove(user.id);
  } catch (err) {
    if (!isGone(err)) console.warn(`[tickets ${add ? "add" : "remove"}]`, (err as Error).message);
    await interaction.reply({ content: `I couldn't ${add ? "add" : "remove"} ${user}.`, flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.reply({
    content: add ? `➕ ${interaction.user} added ${user} to this ticket.` : `➖ ${interaction.user} removed ${user} from this ticket.`,
    allowedMentions: { parse: [] },
  });
}

export default command;
