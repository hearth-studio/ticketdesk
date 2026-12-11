import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import { BRAND_COLOR, KEEP_CLOSED_DAYS, MAX_OPEN } from "../tickets.js";
import type { Command } from "../types.js";

const command: Command = {
  data: new SlashCommandBuilder().setName("help").setDescription("How to use ticketdesk."),
  async execute(interaction) {
    const embed = new EmbedBuilder()
      .setColor(BRAND_COLOR)
      .setTitle("ticketdesk: support tickets for your server")
      .setDescription(
        [
          "**`/tickets setup`** (Manage Server) posts a panel with an **Open a ticket** button. Pick the channel, the staff role, and optionally a log channel.",
          "",
          "**Members** click the button and fill in a short form. A private thread opens with them and the staff role.",
          "**In a ticket:** **Claim** (staff) shows who's handling it. **Close** asks for an optional reason, then locks the thread. **Reopen** brings it back.",
          "**`/tickets add`** / **`remove`** pull someone into a ticket or take them out.",
          "**`/tickets list`** (staff) shows open tickets, who claimed them, and how long they've been open.",
          "",
          "Staff means the staff role, or anyone with Manage Server or Manage Threads.",
          `One open ticket per member, up to ${MAX_OPEN} open per server. Closed tickets are forgotten after ${KEEP_CLOSED_DAYS} days (the threads stay).`,
        ].join("\n"),
      );
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};

export default command;
