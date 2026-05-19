require('dotenv').config();
const fs = require('fs');
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');

const config = require('./config.json');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

const commands = [
  new SlashCommandBuilder()
    .setName('ticket-panel')
    .setDescription('Envoyer le panel de création de ticket')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .toJSON()
];

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  await rest.put(
    Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
    { body: commands }
  );
  console.log('✅ Commandes slash enregistrées');
}

function safeChannelName(text) {
  return text
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);
}

async function sendTicketPanel(channel) {
  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle(config.panelTitle)
    .setDescription(config.panelDescription)
    .setFooter({ text: config.serverName })
    .setTimestamp();

  const menu = new StringSelectMenuBuilder()
    .setCustomId('ticket_create')
    .setPlaceholder('Choisis le type de ticket')
    .addOptions(config.categories.map(cat => ({
      label: cat.label,
      value: cat.value,
      emoji: cat.emoji,
      description: cat.description
    })));

  await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] });
}

async function createTicket(interaction, categoryValue) {
  const guild = interaction.guild;
  const member = interaction.member;
  const category = config.categories.find(c => c.value === categoryValue);
  const ticketName = safeChannelName(`ticket-${categoryValue}-${member.user.username}`);

  const existing = guild.channels.cache.find(c =>
    c.name === ticketName && c.parentId === config.ticketCategoryId
  );

  if (existing) {
    return interaction.reply({ content: `Tu as déjà un ticket ouvert : ${existing}`, ephemeral: true });
  }

  const channel = await guild.channels.create({
    name: ticketName,
    type: ChannelType.GuildText,
    parent: config.ticketCategoryId,
    topic: `Ticket ${category.label} | Créé par ${member.user.tag} (${member.id})`,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: member.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles
        ]
      },
      {
        id: config.supportRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageMessages
        ]
      }
    ]
  });

  const embed = new EmbedBuilder()
    .setColor(config.embedColor)
    .setTitle(`${category.emoji} Ticket ouvert - ${category.label}`)
    .setDescription(`Bienvenue ${member}. Explique ton problème clairement, avec des preuves si nécessaire.\n\nUn membre du staff va te répondre.`)
    .addFields(
      { name: 'Créateur', value: `${member.user.tag}`, inline: true },
      { name: 'Catégorie', value: category.label, inline: true }
    )
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket_close')
      .setLabel('Fermer le ticket')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger)
  );

  await channel.send({ content: `<@&${config.supportRoleId}> ${member}`, embeds: [embed], components: [row] });
  await interaction.reply({ content: `Ton ticket a été créé : ${channel}`, ephemeral: true });

  const logChannel = guild.channels.cache.get(config.logChannelId);
  if (logChannel) {
    await logChannel.send({
      embeds: [new EmbedBuilder()
        .setColor(config.embedColor)
        .setTitle('📥 Nouveau ticket')
        .addFields(
          { name: 'Salon', value: `${channel}`, inline: true },
          { name: 'Créateur', value: `${member.user.tag}`, inline: true },
          { name: 'Catégorie', value: category.label, inline: true }
        )
        .setTimestamp()]
    });
  }
}

async function closeTicket(interaction) {
  const channel = interaction.channel;
  const logChannel = interaction.guild.channels.cache.get(config.logChannelId);

  await interaction.reply({ content: '🔒 Ticket fermé. Suppression du salon dans 5 secondes...', ephemeral: false });

  if (logChannel) {
    await logChannel.send({
      embeds: [new EmbedBuilder()
        .setColor('#ff4d4d')
        .setTitle('📤 Ticket fermé')
        .addFields(
          { name: 'Salon', value: channel.name, inline: true },
          { name: 'Fermé par', value: interaction.user.tag, inline: true }
        )
        .setTimestamp()]
    });
  }

  setTimeout(() => channel.delete().catch(() => {}), 5000);
}

client.once('ready', async () => {
  console.log(`✅ Connecté en tant que ${client.user.tag}`);
  await registerCommands();
});

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === 'ticket-panel') {
      const channel = interaction.guild.channels.cache.get(config.panelChannelId) || interaction.channel;
      await sendTicketPanel(channel);
      return interaction.reply({ content: 'Panel ticket envoyé ✅', ephemeral: true });
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'ticket_create') {
      return createTicket(interaction, interaction.values[0]);
    }

    if (interaction.isButton() && interaction.customId === 'ticket_close') {
      const hasStaffRole = interaction.member.roles.cache.has(config.supportRoleId);
      if (!hasStaffRole && !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: 'Tu n’as pas la permission de fermer ce ticket.', ephemeral: true });
      }
      return closeTicket(interaction);
    }
  } catch (error) {
    console.error(error);
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: 'Une erreur est arrivée. Vérifie la console du bot.', ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: 'Une erreur est arrivée. Vérifie la console du bot.', ephemeral: true }).catch(() => {});
    }
  }
});

process.on('unhandledRejection', console.error);

if (!process.env.DISCORD_TOKEN || !process.env.CLIENT_ID || !process.env.GUILD_ID) {
  console.log('❌ Remplis le fichier .env avant de lancer le bot.');
  process.exit(1);
}

client.login(process.env.DISCORD_TOKEN);
