import {
  ActionRowBuilder,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type ThreadChannel,
} from "discord.js";
import {
  attachThread,
  countOpen,
  createTicket,
  deleteTicket,
  getSettings,
  now,
  openTicketFor,
  saveSettings,
  setClaimed,
  setClosed,
  setReopened,
  ticketByThread,
  type TicketRow,
} from "../db.js";
import {
  BRAND_COLOR,
  MAX_DETAILS,
  MAX_OPEN,
  MAX_REASON,
  MAX_SUBJECT,
  canManageTicket,
  fetchThread,
  formatDuration,
  isGone,
  isStaff,
  panelProblem,
  reconcile,
  refreshCard,
  reopenRow,
  threadName,
  ticketCard,
} from "../tickets.js";

const ephemeral = (content: string) => ({ content, flags: MessageFlags.Ephemeral }) as const;

// ── Opening ────────────────────────────────────────────────────────────────

/** "Open a ticket" on the panel: point to an existing ticket, or show the form. */
export async function handleOpenButton(interaction: ButtonInteraction) {
  if (!interaction.inCachedGuild()) return;
  const existing = openTicketFor(interaction.guildId, interaction.user.id);
  if (existing?.thread_id && interaction.guild.channels.cache.has(existing.thread_id)) {
    await interaction.reply(ephemeral(`You already have an open ticket: <#${existing.thread_id}>`));
    return;
  }
  const modal = new ModalBuilder()
    .setCustomId("td:openm")
    .setTitle("Open a ticket")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("subject")
          .setLabel("What do you need help with?")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(MAX_SUBJECT)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("details")
          .setLabel("Details (optional)")
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(MAX_DETAILS)
          .setRequired(false),
      ),
    );
  await interaction.showModal(modal);
}

export async function handleOpenModal(interaction: ModalSubmitInteraction) {
  if (!interaction.inCachedGuild()) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const settings = getSettings(guild.id);
  const subject = interaction.fields.getTextInputValue("subject").trim().replace(/\s+/g, " ");
  const details = interaction.fields.getTextInputValue("details").trim() || null;
  if (!subject) return void (await interaction.editReply("Give your ticket a subject."));

  const channel = settings.panel_channel_id ? guild.channels.cache.get(settings.panel_channel_id) : undefined;
  const staff = settings.staff_role_id ? guild.roles.cache.get(settings.staff_role_id) : undefined;
  if (!channel || channel.type !== ChannelType.GuildText || !staff) {
    return void (await interaction.editReply("Tickets aren't set up right now. Ask a server admin to run `/tickets setup`."));
  }
  const problem = panelProblem(channel, guild.members.me!);
  if (problem) return void (await interaction.editReply(`I can't open tickets: ${problem} Let a server admin know.`));

  const existing = openTicketFor(guild.id, interaction.user.id);
  if (existing) {
    if (await fetchThread(guild, existing.thread_id)) {
      return void (await interaction.editReply(`You already have an open ticket: <#${existing.thread_id}>`));
    }
    setClosed(existing.id);
  }
  if (countOpen(guild.id) >= MAX_OPEN && (await reconcile(guild)).length >= MAX_OPEN) {
    return void (await interaction.editReply(`This server has ${MAX_OPEN} open tickets, the most allowed. Try again once staff close some.`));
  }

  const ticket = createTicket(guild.id, interaction.user.id, subject);
  let thread: ThreadChannel | null = null;
  try {
    thread = await channel.threads.create({
      name: threadName(ticket),
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: 10080,
      reason: `Ticket #${ticket.number}`,
    });
    await thread.members.add(interaction.user.id);
    const card = await thread.send({
      content: `<@${interaction.user.id}> opened a ticket. ${staff} will be with you soon.`,
      allowedMentions: { users: [interaction.user.id], roles: [staff.id] },
      ...ticketCard(ticket, details),
    });
    attachThread(ticket.id, thread.id, card.id);
  } catch (err) {
    deleteTicket(ticket.id);
    await thread?.delete().catch(() => {});
    throw err;
  }
  await interaction.editReply(`Your ticket is open: ${thread}`);
}

// ── Buttons inside a ticket ────────────────────────────────────────────────

/** The ticket for the thread this interaction happened in, or null after telling the user why. */
async function ticketHere(interaction: ButtonInteraction<"cached"> | ModalSubmitInteraction<"cached">): Promise<{
  ticket: TicketRow;
  thread: ThreadChannel;
} | null> {
  const thread = interaction.channel;
  const ticket = thread?.isThread() ? ticketByThread(thread.id) : undefined;
  if (!thread?.isThread() || !ticket) {
    await interaction.reply(ephemeral("This ticket isn't tracked anymore."));
    return null;
  }
  return { ticket, thread };
}

export async function handleClaim(interaction: ButtonInteraction) {
  if (!interaction.inCachedGuild()) return;
  const here = await ticketHere(interaction);
  if (!here) return;
  const { ticket, thread } = here;
  if (!isStaff(interaction.member, getSettings(interaction.guildId))) {
    return void (await interaction.reply(ephemeral("Only staff can claim tickets.")));
  }
  if (ticket.status !== "open") return void (await interaction.reply(ephemeral("This ticket is closed.")));

  if (ticket.claimed_by && ticket.claimed_by !== interaction.user.id) {
    return void (await interaction.reply(ephemeral(`<@${ticket.claimed_by}> already claimed this ticket.`)));
  }
  const claiming = !ticket.claimed_by;
  setClaimed(ticket.id, claiming ? interaction.user.id : null);
  const updated = { ...ticket, claimed_by: claiming ? interaction.user.id : null };
  await interaction.update(ticketCard(updated, interaction.message.embeds[0]?.description ?? null));
  await thread.send({
    content: claiming ? `🙋 ${interaction.user} claimed this ticket.` : `${interaction.user} unclaimed this ticket.`,
    allowedMentions: { parse: [] },
  });
}

export async function handleCloseButton(interaction: ButtonInteraction) {
  if (!interaction.inCachedGuild()) return;
  const here = await ticketHere(interaction);
  if (!here) return;
  if (here.ticket.status !== "open") return void (await interaction.reply(ephemeral("This ticket is already closed.")));
  if (!canManageTicket(interaction.member, here.ticket)) {
    return void (await interaction.reply(ephemeral("Only the person who opened this ticket or staff can close it.")));
  }
  const modal = new ModalBuilder()
    .setCustomId("td:closem")
    .setTitle(`Close ticket #${here.ticket.number}`)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("reason")
          .setLabel("Reason (optional)")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(MAX_REASON)
          .setRequired(false),
      ),
    );
  await interaction.showModal(modal);
}

export async function handleCloseModal(interaction: ModalSubmitInteraction) {
  if (!interaction.inCachedGuild()) return;
  const here = await ticketHere(interaction);
  if (!here) return;
  const { thread } = here;
  // Re-read: someone may have closed it while the form was open.
  const ticket = ticketByThread(thread.id)!;
  if (ticket.status !== "open") return void (await interaction.reply(ephemeral("This ticket is already closed.")));
  if (!canManageTicket(interaction.member, ticket)) {
    return void (await interaction.reply(ephemeral("Only the person who opened this ticket or staff can close it.")));
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reason = interaction.fields.getTextInputValue("reason").trim() || null;

  setClosed(ticket.id);
  const closed: TicketRow = { ...ticket, status: "closed", closed_at: now() };
  await refreshCard(thread, closed);
  await thread.send({
    content: `🔒 ${interaction.user} closed this ticket${reason ? `: ${reason}` : "."}`,
    components: [reopenRow()],
    allowedMentions: { parse: [] },
  });
  await logClose(interaction, closed, reason);
  await thread.edit({ archived: true, locked: true, reason: `Ticket #${ticket.number} closed` });
  await interaction.editReply("Ticket closed.");
}

export async function handleReopen(interaction: ButtonInteraction) {
  if (!interaction.inCachedGuild()) return;
  const here = await ticketHere(interaction);
  if (!here) return;
  const { ticket, thread } = here;
  if (ticket.status === "open") return void (await interaction.reply(ephemeral("This ticket is already open.")));
  if (!canManageTicket(interaction.member, ticket)) {
    return void (await interaction.reply(ephemeral("Only the person who opened this ticket or staff can reopen it.")));
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (countOpen(interaction.guildId) >= MAX_OPEN && (await reconcile(interaction.guild)).length >= MAX_OPEN) {
    return void (await interaction.editReply(`This server already has ${MAX_OPEN} open tickets, the most allowed.`));
  }
  const other = openTicketFor(interaction.guildId, ticket.opener_id);
  if (other && other.id !== ticket.id && (await fetchThread(interaction.guild, other.thread_id))) {
    return void (await interaction.editReply(`<@${ticket.opener_id}> already has another open ticket: <#${other.thread_id}>`));
  }

  await thread.edit({ archived: false, locked: false, reason: `Ticket #${ticket.number} reopened` });
  setReopened(ticket.id);
  const reopened: TicketRow = { ...ticket, status: "open", closed_at: null };
  await refreshCard(thread, reopened);
  await interaction.message.edit({ components: [] }).catch(() => {});
  await thread.send({ content: `🔓 ${interaction.user} reopened this ticket.`, allowedMentions: { parse: [] } });
  await interaction.editReply("Ticket reopened.");
}

/** One line per closed ticket in the log channel, if one is set. */
async function logClose(interaction: ModalSubmitInteraction<"cached">, ticket: TicketRow, reason: string | null) {
  const settings = getSettings(interaction.guildId);
  if (!settings.log_channel_id) return;
  const channel = interaction.guild.channels.cache.get(settings.log_channel_id);
  if (!channel?.isTextBased()) {
    saveSettings({ ...settings, log_channel_id: null });
    return;
  }
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`Ticket #${ticket.number} closed`)
    .setDescription(`**${ticket.subject}**\n<#${ticket.thread_id}>`)
    .addFields(
      { name: "Opened by", value: `<@${ticket.opener_id}>`, inline: true },
      { name: "Closed by", value: `${interaction.user}`, inline: true },
      { name: "Claimed by", value: ticket.claimed_by ? `<@${ticket.claimed_by}>` : "Nobody", inline: true },
      { name: "Open for", value: formatDuration(now() - ticket.opened_at), inline: true },
      { name: "Reason", value: reason ?? "None given", inline: false },
    )
    .setTimestamp();
  try {
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    if (isGone(err)) saveSettings({ ...settings, log_channel_id: null });
    else console.warn("[log] couldn't post close log:", (err as Error).message);
  }
}
