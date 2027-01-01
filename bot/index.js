require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  ModalBuilder,
  PermissionsBitField,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const OWNER_ID = process.env.BOT_OWNER_ID || "1424314972795830282";
const DATA_DIR = process.env.BOT_DATA_DIR || path.join(__dirname, "data");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const PENDING_FILE = path.join(DATA_DIR, "pending.json");
const updates = require("./updates");
const rolePanel = require("./role-panel");
const applications = require("./applications");
const recruitment = require("./recruitment");
const interview = require("./auto-interview");
// A stale GITHUB_REPOSITORY (e.g. the old bkiki7784-ux/Tools) is remapped to the target repo.
const GITHUB_REPO = updates.resolveRepo(process.env.GITHUB_REPOSITORY || process.env.GITHUB_REPO);
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
const github = updates.makeGitHub({ repo: GITHUB_REPO, token: GITHUB_TOKEN });
const RELEASE_POLL_MS = 90_000;
const RUN_POLL_MS = Number(process.env.RUN_POLL_MS || 15_000);
const RUN_MAX_MS = 75 * 60_000;
const publishing = new Set();
const pendingNews = new Map();
let updateInProgress = false;

if (!TOKEN || !CLIENT_ID) {
  console.error("Missing DISCORD_BOT_TOKEN or DISCORD_CLIENT_ID in environment.");
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  const temp = file + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
}

let config = readJson(CONFIG_FILE, { guildId: null, channelId: null, reviewerRoleIds: [] });
let pending = readJson(PENDING_FILE, {});

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates],
  partials: [Partials.Channel]
});

const commands = [
  new SlashCommandBuilder().setName("help").setDescription("Show all bot commands and how to use them").toJSON(),
  new SlashCommandBuilder().setName("menu").setDescription("Open the bot management menu").toJSON(),
  new SlashCommandBuilder().setName("update").setDescription("Build and track the latest app release").addBooleanOption(option => option.setName("force").setDescription("Build even if no app changes were detected").setRequired(false)).toJSON(),
  new SlashCommandBuilder().setName("test-announcement").setDescription("Preview an update announcement").addIntegerOption(option => option.setName("variant").setDescription("Announcement style, from 1 to 6").setMinValue(1).setMaxValue(6).setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName("news").setDescription("Создать официальную новость XenoCore | HQ").addStringOption(option => option.setName("title").setDescription("Заголовок новости").setMaxLength(100).setRequired(true)).addStringOption(option => option.setName("text").setDescription("Что обновлено и что важно знать пользователям").setMaxLength(3500).setRequired(true)).addChannelOption(option => option.setName("channel").setDescription("Канал публикации (необязательно)").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(false)).toJSON(),
  ...rolePanel.commands,
  ...applications.commands
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  const names = commands.map(command => command.name);
  if (new Set(names).size !== names.length) throw new Error("Duplicate Discord slash command names: " + names.join(", "));
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  const guildIds = [...client.guilds.cache.keys()];
  for (const guildId of guildIds) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, guildId), { body: commands });
  }
  console.log("Registered " + commands.length + " slash commands globally and in " + guildIds.length + " guild(s): " + names.map(name => "/" + name).join(", "));
}

function isOwner(userId) {
  return userId === OWNER_ID;
}

function isReviewer(interaction) {
  if (isOwner(interaction.user.id)) return true;
  if (!interaction.inGuild() || !config.reviewerRoleIds?.length) return false;
  const member = interaction.member;
  const roles = member?.roles;
  if (Array.isArray(roles)) return config.reviewerRoleIds.some(id => roles.includes(id));
  const roleCache = roles?.cache;
  return Boolean(roleCache && config.reviewerRoleIds.some(id => roleCache.has(id)));
}

function menuPayload() {
  const embed = new EmbedBuilder()
    .setColor(0xD71920)
    .setTitle("GTIphoneXTools • Панель управления")
    .setDescription("Выберите действие ниже.")
    .addFields(
      { name: "⚙️ Настройка", value: "Канал публикации и роли проверяющих", inline: true },
      { name: "🤖 Заявки на обновления от бота", value: "Просмотреть автоматические обновления и принять решение", inline: true }
    )
    .setFooter({ text: "Доступ к одобрению имеют владелец и выбранные роли." });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("menu:settings").setLabel("Настройка").setStyle(ButtonStyle.Secondary).setEmoji("⚙️"),
    new ButtonBuilder().setCustomId("menu:bot-requests").setLabel("Заявки на обновления от бота").setStyle(ButtonStyle.Primary).setEmoji("🤖"),
    new ButtonBuilder().setCustomId("menu:interview").setLabel("Auto Interview").setStyle(ButtonStyle.Success).setEmoji("🎙️")
  );
  return { embeds: [embed], components: [row], ephemeral: true };
}

function settingsPayload() {
  const channelSelect = new ChannelSelectMenuBuilder()
    .setCustomId("settings:channel")
    .setPlaceholder("Выберите канал для обновлений")
    .setChannelTypes(ChannelType.GuildText)
    .setMinValues(1)
    .setMaxValues(1);

  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId("settings:roles")
    .setPlaceholder("Выберите роли, которым разрешена проверка")
    .setMinValues(0)
    .setMaxValues(10);

  const status = [
    config.channelId ? `Канал: <#${config.channelId}>` : "Канал: не выбран",
    config.reviewerRoleIds?.length
      ? `Роли проверяющих: ${config.reviewerRoleIds.map(id => `<@&${id}>`).join(", ")}`
      : "Роли проверяющих: не выбраны (одобрять может только владелец)"
  ].join("\n");

  const embed = new EmbedBuilder()
    .setColor(0xD71920)
    .setTitle("⚙️ Настройка публикаций")
    .setDescription(status)
    .setFooter({ text: "Изменения сохраняются автоматически." });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(channelSelect),
      new ActionRowBuilder().addComponents(roleSelect),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("settings:back").setLabel("Назад в меню").setStyle(ButtonStyle.Secondary)
      )
    ],
    ephemeral: true
  };
}

function buildReviewEmbed(item, status = "pending") {
  const color = status === "approved" ? 0x2ECC71 : status === "rejected" ? 0xE74C3C : 0xF1C40F;
  const label = status === "approved" ? "Опубликовано" : status === "rejected" ? "Отклонено" : "Ожидает проверки";
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(item.title)
    .setDescription(item.body)
    .addFields(
      { name: "Версия / сборка", value: item.version || "Не указана", inline: true },
      { name: "Источник", value: item.source === "github-actions" ? "Автоматически: GitHub Actions" : `<@${item.submitterId}>`, inline: true },
      { name: "Статус", value: label, inline: true }
    )
    .setTimestamp(new Date(item.createdAt));
  if (item.downloadUrl) {
    embed.addFields({ name: "Файл IPA", value: `[Скачать IPA](${item.downloadUrl})` });
  }
  if (item.runUrl) embed.addFields({ name: "Сборка GitHub Actions", value: `[Открыть успешную сборку](${item.runUrl})` });
  if (status !== "pending" && item.reviewedBy) {
    embed.addFields({ name: "Проверил", value: `<@${item.reviewedBy}>`, inline: true });
  }
  return embed;
}

function announcementText(item, includeMention = false, forcedStyleIndex = null) {
  // Select a different announcement voice for each release, but keep it stable
  // if Discord retries the same publication.
  const changelog = (item.changelog || item.body || "").trim()
    || "Подробный список изменений для этой версии пока не опубликован.";
  const version = item.version || "Последняя версия";
  const date = item.createdAt
    ? new Date(item.createdAt).toLocaleDateString("ru-RU", { timeZone: "Europe/Berlin" })
    : new Date().toLocaleDateString("ru-RU", { timeZone: "Europe/Berlin" });
  const download = item.downloadUrl ? `[Загрузить IPA](${item.downloadUrl})` : "Файл IPA пока недоступен.";
  const mention = includeMention && item.notifyEveryone !== false ? "\n@everyone" : "";

  const styles = [
    { heading: "🚀 GTIphoneXTools получил обновление!", intro: "Команда подготовила новую сборку. Ниже — изменения именно этой версии.", notes: "🧩 **Что вошло в сборку**", closing: "Спасибо, что остаётесь с GTIphoneXTools!" },
    { heading: "✨ Новая сборка уже доступна", intro: "Есть повод заглянуть в обновления: опубликована следующая версия приложения.", notes: "📋 **Список изменений**", closing: "Обновляйтесь и пользуйтесь новыми возможностями!" },
    { heading: "📦 Обновление GTIphoneXTools опубликовано", intro: "Свежая версия готова. Собрали для вас информацию о выпуске:", notes: "🔧 **Изменения этой версии**", closing: "Благодарим за поддержку проекта ❤️" },
    { heading: "🔥 GTIphoneXTools: встречайте новую версию", intro: "Вышла очередная сборка приложения — подробности выпуска ниже.", notes: "📝 **Что изменилось**", closing: "До встречи в следующем обновлении!" },
    { heading: "🎉 Для GTIphoneXTools вышел апдейт", intro: "Обновление опубликовано. Проверьте номер сборки и ознакомьтесь с заметками:", notes: "⚙️ **Содержание обновления**", closing: "Спасибо, что используете наше приложение!" },
    { heading: "📣 Новости GTIphoneXTools", intro: "Публикуем информацию о новом выпуске приложения.", notes: "🔍 **Главные изменения**", closing: "Следите за новостями проекта — до скорых встреч!" }
  ];
  const identity = String(item.releaseId || item.id || item.version || item.title || "release");
  const digest = crypto.createHash("sha256").update(identity).digest();
  const styleIndex = Number.isInteger(forcedStyleIndex) && forcedStyleIndex >= 0 && forcedStyleIndex < styles.length
    ? forcedStyleIndex
    : digest.readUInt32BE(0) % styles.length;
  const style = styles[styleIndex];

  return `${style.heading}

${style.intro}

🏷️ **Версия:** ${version}
📅 **Дата выпуска:** ${date}

${style.notes}
${changelog}

⬇️ **Скачать обновление**
${download}

${style.closing}${mention}`;
}
function publishedRelease(item) {
  return Object.values(pending).some(p => p.id !== item.id && p.status === "approved" && String(p.releaseId) === String(item.releaseId));
}

function reviewButtons(id, disabled = false, notifyEveryone = true) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`review:notify:${id}`).setLabel(`Оповестить всех: ${notifyEveryone ? "ВКЛ" : "ВЫКЛ"}`).setStyle(notifyEveryone ? ButtonStyle.Success : ButtonStyle.Secondary).setEmoji("📢").setDisabled(disabled),
    new ButtonBuilder().setCustomId(`review:approve:${id}`).setLabel("Одобрить").setStyle(ButtonStyle.Success).setEmoji("✅").setDisabled(disabled),
    new ButtonBuilder().setCustomId(`review:reject:${id}`).setLabel("Отказать").setStyle(ButtonStyle.Danger).setEmoji("❌").setDisabled(disabled)
  );
}

async function openSubmissionModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId("submission:modal")
    .setTitle("Подача обновления");

  const title = new TextInputBuilder()
    .setCustomId("title")
    .setLabel("Заголовок публикации")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(100)
    .setPlaceholder("Например: GTIphoneXTools — обновление")
    .setRequired(true);

  const body = new TextInputBuilder()
    .setCustomId("body")
    .setLabel("Что изменилось?")
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(3500)
    .setPlaceholder("Перечислите только реальные изменения...")
    .setRequired(true);

  const version = new TextInputBuilder()
    .setCustomId("version")
    .setLabel("Версия или номер сборки (необязательно)")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(80)
    .setRequired(false);

  const download = new TextInputBuilder()
    .setCustomId("download")
    .setLabel("Ссылка на IPA (необязательно)")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(500)
    .setPlaceholder("https://...")
    .setRequired(false);

  modal.addComponents(
    new ActionRowBuilder().addComponents(title),
    new ActionRowBuilder().addComponents(body),
    new ActionRowBuilder().addComponents(version),
    new ActionRowBuilder().addComponents(download)
  );
  await interaction.showModal(modal);
}

// Queue every new publishable release (with an IPA) as a review request.
// Safe to call concurrently / repeatedly: dedupes by release id.
let releaseCheckRunning = false;
async function checkGitHubReleases() {
  if (releaseCheckRunning) return [];
  releaseCheckRunning = true;
  const queued = [];
  try {
    const releases = await github.listReleases();
    const plan = updates.planReleaseIntake(
      releases,
      { seen: config.seenReleaseIds || [], initialised: Boolean(config.releasesInitialised) },
      Object.values(pending)
    );
    for (const release of plan.toQueue) {
      const item = updates.releaseToRequest(release);
      item.channelId = config.channelId || null;
      item.submitterId = OWNER_ID;
      pending[item.id] = item;
      config.seenReleaseIds = [...(config.seenReleaseIds || []), release.id].slice(-100);
      writeJson(PENDING_FILE, pending);
      writeJson(CONFIG_FILE, config);
      queued.push(item);
      console.log(`New GitHub release queued in /menu for review: ${release.tag_name}`);
      fillChecksum(item, release).catch(e => console.error("Checksum failed:", e.message));
    }
    if (plan.markSeen.length) config.seenReleaseIds = [...(config.seenReleaseIds || []), ...plan.markSeen].slice(-100);
    if (!config.releasesInitialised || plan.markSeen.length) {
      config.releasesInitialised = true;
      writeJson(CONFIG_FILE, config);
    }
  } catch (error) {
    console.error("GitHub release check failed:", error.message);
  } finally {
    releaseCheckRunning = false;
  }
  return queued;
}

// SHA-256 comes from the release's update-manifest.json asset when present;
// otherwise it is computed by downloading the IPA.
async function fillChecksum(item, release) {
  try {
    const asset = updates.findManifestAsset(release);
    if (asset) {
      const res = await fetch(asset.browser_download_url, { headers: { "User-Agent": "GTIphoneXTools-Discord-Bot" } });
      if (res.ok) {
        const manifest = await res.json();
        if (manifest.sha256) { item.sha256 = String(manifest.sha256).toLowerCase(); writeJson(PENDING_FILE, pending); return; }
      }
    }
    const { sha256 } = await updates.sha256OfUrl(item.downloadUrl);
    item.sha256 = sha256;
    writeJson(PENDING_FILE, pending);
  } catch (error) {
    console.error("Could not determine IPA SHA-256:", error.message);
  }
}

function runLine(run) {
  return `${updates.describeRun(run)}${run?.html_url ? `\n[GitHub Actions](${run.html_url})` : ""}`;
}

async function handleUpdateCommand(interaction) {
  if (!isOwner(interaction.user.id)) {
    await interaction.reply({ content: "Команда /update доступна только создателю бота.", ephemeral: true });
    return;
  }
  if (!GITHUB_TOKEN) {
    await interaction.reply({ content: "❌ Не задан `GITHUB_TOKEN` в переменных Railway (нужны права Actions: write и Contents: write для репозитория " + GITHUB_REPO + ").", ephemeral: true });
    return;
  }
  if (updateInProgress) {
    await interaction.reply({ content: "Сборка уже отслеживается. Дождитесь её завершения.", ephemeral: true });
    return;
  }
  updateInProgress = true;
  await interaction.deferReply({ ephemeral: true });
  const edit = content => interaction.editReply({ content, allowedMentions: { parse: [] } }).catch(() => {});
  try {
    const force = interaction.options.getBoolean("force") || false;
    const releases = await github.listReleases();
    const latest = releases.find(r => !r.draft && !r.prerelease);
    let changesText = "Опубликованных релизов ещё нет — это будет первая сборка.";
    if (latest) {
      const cmp = await github.compare(latest.tag_name, updates.DEFAULT_BRANCH);
      const sum = updates.summariseCompare(cmp);
      if (!force && (!sum.count || !updates.touchesApp(cmp))) {
        await edit(`ℹ️ После релиза **${latest.tag_name}** нет изменений, влияющих на приложение. Сборка не запущена (используйте \`force: true\`, чтобы собрать всё равно).`);
        return;
      }
      changesText = `Изменения после **${latest.tag_name}** (${sum.count} коммит.):\n${sum.text || "—"}`;
    }

    // Reuse an already running build rather than starting a duplicate.
    let run = (await github.listRuns("&status=in_progress")).workflow_runs?.[0]
      || (await github.listRuns("&status=queued")).workflow_runs?.[0];
    const startedAt = Date.now();
    if (!run) {
      await github.dispatchBuild(updates.DEFAULT_BRANCH);
      await edit(`${changesText}\n\n🚀 Сборка запущена, ждём GitHub Actions…`);
      for (let i = 0; i < 20 && !run; i++) {
        await new Promise(r => setTimeout(r, 3000));
        const list = (await github.listRuns("&event=workflow_dispatch")).workflow_runs || [];
        run = list.find(r => new Date(r.created_at).getTime() >= startedAt - 60_000);
      }
      if (!run) throw new Error("GitHub не создал запуск workflow за 60 секунд. Проверьте права Actions у токена.");
    }

    let lastText = "";
    while (Date.now() - startedAt < RUN_MAX_MS) {
      run = await github.getRun(run.id);
      const text = `${changesText}\n\n${runLine(run)}`;
      if (text !== lastText) { await edit(text.slice(0, 1900)); lastText = text; }
      if (run.status === "completed") break;
      await new Promise(r => setTimeout(r, RUN_POLL_MS));
    }
    if (run.status !== "completed") { await edit(`${changesText}\n\n⌛ Сборка идёт дольше 75 минут, слежение остановлено. Новый релиз всё равно попадёт в /menu автоматически.\n[GitHub Actions](${run.html_url})`.slice(0, 1900)); return; }
    if (run.conclusion !== "success") return;

    // The workflow creates release build-<run_number>; wait for its IPA asset.
    let queued = [];
    let tagFound = null;
    for (let i = 0; i < 20; i++) {
      queued = await checkGitHubReleases();
      const rel = await github.getRelease(`build-${run.run_number}`).catch(() => null);
      if (rel && updates.isReleasePublishable(rel)) { tagFound = rel; break; }
      await new Promise(r => setTimeout(r, 6000));
    }
    if (!tagFound) {
      await edit(`${changesText}\n\n${runLine(run)}\n\n⚠️ Сборка успешна, но релиз с IPA пока не найден. Он появится в /menu автоматически, как только будет опубликован.`.slice(0, 1900));
      return;
    }
    const inQueue = Object.values(pending).find(p => String(p.releaseId) === String(tagFound.id));
    await edit(`${runLine(run)}\n\n📦 Версия **${tagFound.tag_name}**, IPA: [скачать](${updates.findIpa(tagFound).browser_download_url})\n${inQueue ? (inQueue.status === "pending" ? "Заявка создана — откройте /menu → «Заявки на обновления от бота»." : `Заявка уже обработана: ${inQueue.status}.`) : "Заявка не создана, повторите проверку позже."}`.slice(0, 1900));
  } catch (error) {
    console.error("/update failed:", error);
    await edit(`❌ Ошибка: ${error.message}`.slice(0, 1900));
  } finally {
    updateInProgress = false;
  }
}

async function refreshPendingBotRequests() {
  // Older bot versions placed review cards directly in the public news channel.
  // Remove those unapproved cards; new review requests live only in ephemeral /menu.
  for (const item of Object.values(pending)) {
    if (item.source !== "github-actions" || item.status !== "pending" || !item.messageId) continue;
    try {
      const channel = await client.channels.fetch(item.channelId).catch(() => null);
      const oldMessage = channel?.isTextBased()
        ? await channel.messages.fetch(item.messageId).catch(() => null)
        : null;
      if (oldMessage) await oldMessage.delete().catch(() => {});
      item.messageId = null;
    } catch (error) {
      console.error("Could not clean up an old public review card:", error.message);
    }
  }
  writeJson(PENDING_FILE, pending);
}

client.once("ready", () => {
  console.log(`Logged in as ${client.user.tag}`);
  registerCommands().catch(error => console.error("Slash command registration failed:", error));
  applications.notifyExpired(client, config).catch(error => console.error("Blacklist expiry check failed:", error));
  recruitment.start(client, config);
  interview.start(client, { isReviewer, reviewerRoleIds: config.reviewerRoleIds || [] });
  setInterval(() => applications.notifyExpired(client, config).catch(error => console.error("Blacklist expiry check failed:", error)), 60_000);
  refreshPendingBotRequests();
  checkGitHubReleases();
  setInterval(checkGitHubReleases, RELEASE_POLL_MS);
});

rolePanel.start(client);

client.on("interactionCreate", async interaction => {
  try {
    // All slash commands are reserved for the bot creator. Public panel buttons
    // and select menus remain available according to their own permission checks.
    if (interaction.isChatInputCommand() && !isOwner(interaction.user.id)) {
      await interaction.reply({ content: "⛔ Команды бота доступны только Создателю.", ephemeral: true });
      return;
    }
    if (await applications.handle(interaction, client, config, () => writeJson(CONFIG_FILE, config))) return;
    if (await interview.handle(interaction)) return;
    if (await applications.handleBlacklist(interaction, client, config, () => writeJson(CONFIG_FILE, config))) return;
    if (interaction.isButton() && interaction.customId?.startsWith("dm:delete:")) {
      const ownerId = interaction.customId.split(":")[2];
      if (interaction.user.id !== ownerId || interaction.message.author.id !== client.user.id) {
        await interaction.reply({ content: "Эту кнопку может использовать только получатель сообщения.", ephemeral: true });
        return;
      }
      await interaction.message.delete().catch(() => {});
      return;
    }
    if (await rolePanel.handle(interaction, client)) return;
    if (interaction.isChatInputCommand() && interaction.commandName === "test-announcement") {
      if (!isOwner(interaction.user.id)) {
        await interaction.reply({ content: "Тестировать объявления может только владелец бота.", ephemeral: true });
        return;
      }
      const variant = interaction.options.getInteger("variant", true) - 1;
      const sample = {
        releaseId: `preview-${variant + 1}`,
        title: "Тестовое обновление GTIphoneXTools",
        version: "ТЕСТ-132",
        createdAt: new Date().toISOString(),
        changelog: "• Проверка оформления объявления\n• Проверка отображения версии и даты\n• Проверка ссылки на загрузку",
        downloadUrl: "https://github.com/tengiskhaloyan4-dev/GTIphoneXTools/releases",
        notifyEveryone: false
      };
      await interaction.reply({
        content: `🧪 **Предпросмотр варианта ${variant + 1} из 6**\n\n${announcementText(sample, false, variant)}`,
        allowedMentions: { parse: [] },
        ephemeral: true
      });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === "help") {
      const help = new EmbedBuilder()
        .setColor(0xD4AF37)
        .setTitle("📖 GTIphoneXTools | Справка по командам")
        .setDescription("Здесь собраны все slash-команды бота и краткая инструкция. Введите команду через **/** в чате Discord.")
        .addFields(
          { name: "👤 Общие команды", value: [
            "`/help` — показать эту справку.",
            "`/menu` — открыть панель управления публикациями, настройками и Auto Interview."
          ].join("\n") },
          { name: "📦 Обновления", value: [
            "`/update` — запустить сборку приложения и отслеживать GitHub Actions. Только Создатель.",
            "`/update force:true` — запустить сборку принудительно, даже если новых изменений приложения не найдено. Только Создатель.",
            "`/test-announcement variant:<1–6>` — посмотреть тестовый вариант объявления. Выберите номер стиля от 1 до 6. Только Создатель.",
            "`/news title:<заголовок> text:<описание> channel:<канал>` — подготовить и опубликовать официальную новость после предпросмотра. Только Создатель."
          ].join("\n") },
          { name: "🎭 Панель ролей", value: [
            "`/panel` — отправить или открыть панель выбора ролей для участников сервера.",
            "`/setuppanel` — настроить канал панели, роли и параметры заявок. Используйте интерактивные меню, которые покажет бот."
          ].join("\n") },
          { name: "📰 Новости", value: "`/news` — создать официальную новость о новых функциях, изменениях и правилах. Бот показывает предпросмотр и публикует только после подтверждения. Только Создатель." },
          { name: "📝 Заявки", value: [
            "`/assistant-application` — настроить форум заявок на должность ассистента.",
            "`/media-application` — настроить форум заявок в Media Team.",
            "Для настройки выберите форум и следуйте дальнейшим подсказкам бота. Только Создатель."
          ].join("\n") },
          { name: "🎙️ Auto Interview", value: [
            "В /menu → Auto Interview настраиваются голосовые каналы ожидания, обзвона и результата, канал отчётов и три роли.",
            "После включения бот проводит отдельное 15-вопросное голосовое собеседование для Assistant или Media, сохраняет ответы и отправляет руководству отчёт с оценкой ИИ.",
            "Кандидат должен дать согласие на преобразование голоса в текст; аудиофайлы не сохраняются. Решение об одобрении, отказе или повторном собеседовании принимает руководство."
           ].join("\n") },
          { name: "🤖 Автоматический набор", value: [
            "В панели `/blacklist` откройте кнопку «Автоматический набор». Создатель настраивает порог 0–100, роль для обзвона, канал журнала и период повторной подачи.",
            "После поступления заявления бот ждёт 15 минут. Если до этого вынесено окончательное ручное решение, автоматическая проверка отменяется.",
            "Кандидатам нужно заполнять форму самостоятельно, подробно и по существу. Полное подтверждённое копирование содержательных ответов может привести к отказу.",
            "Подозрение на использование ИИ само по себе не является доказательством и не вызывает автоматический отказ. Одобренному кандидату выдаётся только роль для обзвона, не должность."
          ].join("\n") },
          { name: "🚫 Панель управления", value: [
            "`/blacklist` — открыть панель ЧС, должностей, заявлений и автоматического набора.",
            "Настройки ЧС и автоматического набора доступны только Создателю; рассмотрение заявлений — пользователям с правами проверяющего."
          ].join("\n") }
        )
        .setFooter({ text: "Если команда не отображается, попробуйте перезапустить Discord или подождать обновления списка команд." });
      await interaction.reply({ embeds: [help], ephemeral: true });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === "news") {
      const title = interaction.options.getString("title", true).trim();
      const body = interaction.options.getString("text", true).trim();
      const selected = interaction.options.getChannel("channel");
      const channelId = selected?.id || config.newsChannelId || config.channelId;
      const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
      if (!channel?.isTextBased() || !channel.guild || channel.guild.id !== interaction.guildId) {
        await interaction.reply({ content: "Не найден канал новостей. Укажите канал через параметр channel.", ephemeral: true }); return;
      }
      pendingNews.set(interaction.user.id, { title, body, channelId, guildId: interaction.guildId, createdAt: new Date().toISOString() });
      const preview = new EmbedBuilder().setColor(0xD4AF37).setTitle("📣 " + title).setDescription(body).setFooter({ text: "XenoCore | HQ • Официальные новости" }).setTimestamp();
      await interaction.reply({ content: "Предпросмотр новости. Проверьте текст перед публикацией в <#" + channelId + ">.", embeds: [preview], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("news:publish").setLabel("Опубликовать").setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId("news:cancel").setLabel("Отменить").setStyle(ButtonStyle.Secondary))], ephemeral: true, allowedMentions: { parse: [] } }); return;
    }
    if (interaction.isButton() && ["news:publish", "news:cancel"].includes(interaction.customId)) {
      if (!isOwner(interaction.user.id)) { await interaction.reply({ content: "Публиковать новости может только Создатель.", ephemeral: true }); return; }
      const item = pendingNews.get(interaction.user.id);
      if (!item) { await interaction.reply({ content: "Черновик новости не найден. Создайте /news заново.", ephemeral: true }); return; }
      if (interaction.customId === "news:cancel") { pendingNews.delete(interaction.user.id); await interaction.update({ content: "Публикация отменена.", embeds: [], components: [] }); return; }
      const target = await client.channels.fetch(item.channelId).catch(() => null);
      if (!target?.isTextBased() || !target.guild || target.guild.id !== item.guildId) { await interaction.reply({ content: "Канал новостей недоступен. Создайте новость заново.", ephemeral: true }); return; }
      const embed = new EmbedBuilder().setColor(0xD4AF37).setTitle("📣 " + item.title).setDescription(item.body).setFooter({ text: "XenoCore | HQ • Официальные новости" }).setTimestamp(new Date(item.createdAt));
      await target.send({ embeds: [embed], allowedMentions: { parse: [] } }); pendingNews.delete(interaction.user.id);
      await interaction.update({ content: "✅ Новость опубликована в <#" + item.channelId + ">.", embeds: [], components: [] }); return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === "update") {
      await handleUpdateCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === "menu") {
      await interaction.reply(menuPayload());
      return;
    }

    if (interaction.isButton() && interaction.customId === "menu:interview") {
      if (!isOwner(interaction.user.id)) { await interaction.reply({ content: "Настраивать Auto Interview может только Создатель.", ephemeral: true }); return; }
      await interaction.reply(interview.panel());
      return;
    }

    if (interaction.isButton() && interaction.customId === "menu:settings") {
      if (!isOwner(interaction.user.id)) {
        await interaction.reply({ content: "Настраивать бота может только владелец.", ephemeral: true });
        return;
      }
      await interaction.update(settingsPayload());
      return;
    }

    if (interaction.isButton() && interaction.customId === "menu:bot-requests") {
      if (!isReviewer(interaction)) {
        await interaction.reply({ content: "У тебя нет выбранной роли для просмотра и проверки заявок от бота.", ephemeral: true });
        return;
      }
      const requests = Object.values(pending)
        .filter(item => item.source === "github-actions" && item.status === "pending")
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      const item = requests[0];
      if (!item) {
        await interaction.reply({ content: "Сейчас нет новых заявок на обновления от бота.", ephemeral: true });
        return;
      }
      if (item.notifyEveryone === undefined) item.notifyEveryone = true;
      await interaction.reply({
        content: (requests.length > 1 ? `Заявок в очереди: ${requests.length}. Показана самая новая.\n\n` : "")
          + announcementText(item, false)
          + (item.sha256 ? `\n\n🔐 SHA-256: \`${item.sha256}\`` : ""),
        components: [reviewButtons(item.id, false, item.notifyEveryone)],
        allowedMentions: { parse: [] },
        ephemeral: true
      });
      return;
    }

    if (interaction.isButton() && interaction.customId === "settings:back") {
      await interaction.update(menuPayload());
      return;
    }

    if (interaction.isChannelSelectMenu() && interaction.customId === "settings:channel") {
      if (!isOwner(interaction.user.id)) {
        await interaction.reply({ content: "Недостаточно прав.", ephemeral: true });
        return;
      }
      config.channelId = interaction.values[0];
      config.guildId = interaction.guildId;
      writeJson(CONFIG_FILE, config);
      await interaction.update(settingsPayload());
      return;
    }

    if (interaction.isRoleSelectMenu() && interaction.customId === "settings:roles") {
      if (!isOwner(interaction.user.id)) {
        await interaction.reply({ content: "Недостаточно прав.", ephemeral: true });
        return;
      }
      config.reviewerRoleIds = interaction.values;
      config.guildId = interaction.guildId;
      writeJson(CONFIG_FILE, config);
      await interaction.update(settingsPayload());
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === "submission:modal") {
      const title = interaction.fields.getTextInputValue("title").trim();
      const body = interaction.fields.getTextInputValue("body").trim();
      const version = interaction.fields.getTextInputValue("version").trim();
      const downloadUrl = interaction.fields.getTextInputValue("download").trim();

      if (downloadUrl && !/^https:\/\//i.test(downloadUrl)) {
        await interaction.reply({ content: "Ссылка на IPA должна начинаться с https://", ephemeral: true });
        return;
      }

      const channel = await client.channels.fetch(config.channelId).catch(() => null);
      if (!channel || !channel.isTextBased() || !channel.guild) {
        await interaction.reply({ content: "Не удалось найти настроенный канал. Попросите владельца проверить настройки.", ephemeral: true });
        return;
      }

      const id = crypto.randomUUID().slice(0, 8);
      const item = {
        id,
        title,
        body,
        version,
        downloadUrl,
        submitterId: interaction.user.id,
        createdAt: new Date().toISOString(),
        channelId: config.channelId,
        messageId: null,
        status: "pending"
      };

      const message = await channel.send({
        embeds: [buildReviewEmbed(item)],
        components: [reviewButtons(id)],
        allowedMentions: { parse: [] }
      });
      item.messageId = message.id;
      pending[id] = item;
      writeJson(PENDING_FILE, pending);

      await interaction.reply({
        content: `Заявка отправлена на проверку в <#${config.channelId}>. После решения проверяющих публикация будет одобрена или отклонена.`,
        ephemeral: true
      });
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("review:")) {
      const [, action, id] = interaction.customId.split(":");
      const item = pending[id];

      if (!item || item.status !== "pending") {
        await interaction.reply({ content: "Эта заявка уже обработана или больше не существует.", ephemeral: true });
        return;
      }
      if (!isReviewer(interaction)) {
        await interaction.reply({ content: "У тебя нет выбранной роли для проверки обновлений.", ephemeral: true });
        return;
      }

      // Automatically detected GitHub releases are reviewed privately in /menu.
      // Only after approval is a clean announcement sent to the configured news channel.
      if (item.source === "github-actions") {
        if (action === "notify") {
          item.notifyEveryone = item.notifyEveryone === false;
          pending[id] = item;
          writeJson(PENDING_FILE, pending);
          await interaction.update({
            content: announcementText(item, false),
            components: [reviewButtons(id, false, item.notifyEveryone)],
            allowedMentions: { parse: [] }
          });
          return;
        }

        if (action !== "approve" && action !== "reject") {
          await interaction.reply({ content: "Неизвестное действие.", ephemeral: true });
          return;
        }

        if (action === "approve") {
          // Guard against double-clicks / two reviewers: one publication per request and per release.
          if (publishing.has(id) || (item.releaseId !== undefined && publishedRelease(item))) {
            await interaction.reply({ content: "Этот релиз уже публикуется или опубликован.", ephemeral: true });
            return;
          }
          publishing.add(id);
          try {
            const newsChannel = await client.channels.fetch(config.channelId).catch(() => null);
            if (!newsChannel || !newsChannel.isTextBased() || !newsChannel.guild) {
              await interaction.reply({ content: "Заявка сохранена, но новостной канал ещё не настроен. Откройте /menu → Настройка, выберите канал и повторите одобрение.", ephemeral: true });
              return;
            }
            const content = announcementText(item, true);
            await newsChannel.send({
              content,
              allowedMentions: { parse: item.notifyEveryone === false ? [] : ["everyone"] }
            });
          } finally {
            publishing.delete(id);
          }
          item.status = "approved";
          item.reviewedBy = interaction.user.id;
          item.reviewedAt = new Date().toISOString();
          pending[id] = item;
          writeJson(PENDING_FILE, pending);
          await interaction.update({
            content: `✅ Обновление **${item.title}** одобрено и опубликовано в <#${config.channelId}>.`,
            components: []
          });
        } else {
          item.status = "rejected";
          item.reviewedBy = interaction.user.id;
          item.reviewedAt = new Date().toISOString();
          pending[id] = item;
          writeJson(PENDING_FILE, pending);
          await interaction.update({
            content: `❌ Обновление **${item.title}** отклонено. В новостной канал ничего не отправлено.`,
            components: []
          });
        }
        return;
      }

      // Manually submitted announcements keep their existing review flow.
      const channel = await client.channels.fetch(item.channelId).catch(() => null);
      const message = channel?.isTextBased() ? await channel.messages.fetch(item.messageId).catch(() => null) : null;
      if (!message) {
        await interaction.reply({ content: "Не удалось найти сообщение заявки в канале проверки.", ephemeral: true });
        return;
      }

      if (action === "notify") {
        item.notifyEveryone = item.notifyEveryone === false;
        pending[id] = item;
        writeJson(PENDING_FILE, pending);
        const publicContent = announcementText(item, false) + (message.attachments.size ? "" : (item.downloadUrl ? `\n\n[Скачать IPA](${item.downloadUrl})` : ""));
        await message.edit({
          content: publicContent,
          components: [reviewButtons(id, false, item.notifyEveryone)],
          allowedMentions: { parse: [] }
        });
        await interaction.update({
          content: announcementText(item, false),
          components: [reviewButtons(id, false, item.notifyEveryone)],
          allowedMentions: { parse: [] }
        });
        return;
      }

      item.status = action === "approve" ? "approved" : "rejected";
      item.reviewedBy = interaction.user.id;
      item.reviewedAt = new Date().toISOString();
      pending[id] = item;
      writeJson(PENDING_FILE, pending);

      if (action === "approve") {
        const editPayload = {
          content: announcementText(item, true),
          embeds: [],
          components: [],
          allowedMentions: { parse: item.notifyEveryone === false ? [] : ["everyone"] },
          attachments: message.attachments.map(a => ({ id: a.id, filename: a.name }))
        };
        if (!message.attachments.size && item.downloadUrl) editPayload.content += `\n\n[Скачать IPA](${item.downloadUrl})`;
        await message.edit(editPayload);
        await interaction.reply({ content: "Обновление одобрено и опубликовано.", ephemeral: true });
      } else {
        await message.delete().catch(() => {});
        await interaction.reply({ content: "Обновление отклонено. Черновик удалён, публикации не было.", ephemeral: true });
      }
      return;
    }
  } catch (error) {
    console.error("Interaction error:", error);
    const message = "Произошла ошибка. Проверьте права бота и настройки канала.";
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
    }
  }
});

process.on("unhandledRejection", error => console.error("Unhandled rejection:", error));
process.on("uncaughtException", error => {
  console.error("Uncaught exception:", error);
});

client.on("messageCreate", async message => {
  if (!message.author?.bot && message.channel?.isDMBased()) {
    try { await applications.handleMessage(message, client, config, () => writeJson(CONFIG_FILE, config)); }
    catch (error) { console.error("Application banner upload failed:", error); await message.reply({content:"Could not process the image. Please try again.",components:[applications.dmDeleteRow(message.author.id)]}).catch(() => {}); }
  }
});

client.on("threadCreate", thread => {
  applications.applyDefaultTag(thread, config, client).catch(error => console.error("Application auto-tag failed:", error));
});

require("./account-api");

(async () => {
  await client.login(TOKEN);
})();
