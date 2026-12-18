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
const GITHUB_REPO = process.env.GITHUB_REPOSITORY || "tengiskhaloyan4-dev/GTIphoneXTools";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_PAT;
const RELEASE_POLL_MS = 90_000;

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
  intents: [GatewayIntentBits.Guilds]
});

const commands = [
  new SlashCommandBuilder()
    .setName("update")
    .setDescription("Проверить изменения GitHub и запустить выпуск обновления")
    .toJSON(),
  new SlashCommandBuilder()
    .setName("menu")
    .setDescription("Открыть панель управления обновлениями GTIphoneXTools")
    .toJSON(),
  new SlashCommandBuilder()
    .setName("test_announcement")
    .setDescription("Посмотреть тестовый вариант объявления об обновлении")
    .addIntegerOption(option => option.setName("variant").setDescription("Номер варианта от 1 до 6").setMinValue(1).setMaxValue(6).setRequired(true))
    .toJSON()
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  console.log("Slash command /menu registered.");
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
    new ButtonBuilder().setCustomId("menu:bot-requests").setLabel("Заявки на обновления от бота").setStyle(ButtonStyle.Primary).setEmoji("🤖")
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

async function checkGitHubReleases() {
  try {
    const response = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=5`, {
      headers: { "Accept": "application/vnd.github+json", "User-Agent": "GTIphoneXTools-Discord-Bot" }
    });
    if (!response.ok) throw new Error(`GitHub API returned ${response.status}`);
    const releases = await response.json();
    const release = releases.find(r => !r.draft && !r.prerelease);
    if (!release || String(config.lastReleaseId || "") === String(release.id)) return;

    const ipa = (release.assets || []).find(a => a.name.toLowerCase().endsWith(".ipa"));
    if (!ipa) {
      console.log(`Release ${release.tag_name} has no IPA asset yet.`);
      return;
    }
    const alreadyPending = Object.values(pending).some(p =>
      p.source === "github-actions" && String(p.releaseId) === String(release.id)
    );
    if (!alreadyPending) {
      const id = crypto.randomUUID().slice(0, 8);
      pending[id] = {
        id,
        title: release.name || `GTIphoneXTools — ${release.tag_name}`,
        body: (release.body || "").trim(),
        changelog: (release.body || "").trim(),
        version: release.tag_name,
        downloadUrl: ipa.browser_download_url,
        assetName: ipa.name,
        runUrl: release.html_url,
        releaseId: release.id,
        source: "github-actions",
        submitterId: OWNER_ID,
        notifyEveryone: true,
        createdAt: release.published_at || new Date().toISOString(),
        channelId: config.channelId || null,
        messageId: null,
        status: "pending"
      };
      writeJson(PENDING_FILE, pending);
      console.log(`New GitHub release queued in /menu for review: ${release.tag_name}`);
    }
    config.lastReleaseId = release.id;
    writeJson(CONFIG_FILE, config);
  } catch (error) {
    console.error("GitHub release check failed:", error.message);
  }
}

async function githubRequest(url, options = {}) {
  if (!GITHUB_TOKEN) throw new Error("На сервере бота не настроен GITHUB_TOKEN (нужны права Actions: write и Contents: write).");
  const response = await fetch(url, {
    ...options,
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "GTIphoneXTools-Discord-Bot",
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`GitHub API ${response.status}: ${detail.slice(0, 500)}`);
  }
  return response.status === 204 ? null : response.json();
}

function changelogFromCommits(commits) {
  const ignored = /^(merge pull request|merge branch|chore\b|ci\b|build\b|release\b)/i;
  const lines = [];
  for (const entry of commits || []) {
    const subject = String(entry.commit?.message || "").split("\n")[0].trim();
    if (!subject || ignored.test(subject)) continue;
    const clean = subject.replace(/^\w+\([^)]*\):\s*/i, "").replace(/^\w+:\s*/i, "");
    if (clean && !lines.includes(clean)) lines.push(clean);
    if (lines.length >= 12) break;
  }
  return lines.length
    ? lines.map(line => `• ${line}`).join("\n")
    : "Изменения кода обнаружены, но в коммитах нет понятных описаний функций. Подробности необходимо проверить перед публикацией.";
}

async function startUpdateBuild(interaction) {
  if (!isOwner(interaction.user.id)) {
    await interaction.reply({ content: "Запуск обновления доступен только создателю.", ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const releases = await githubRequest(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`);
    const previous = (releases || []).find(item => !item.draft && !item.prerelease);
    let changedCommits = [];
    let sourceSha = "";
    if (previous?.tag_name) {
      const compare = await githubRequest(
        `https://api.github.com/repos/${GITHUB_REPO}/compare/${encodeURIComponent(previous.tag_name)}...main`
      );
      if (!compare?.commits?.length || compare.ahead_by === 0) {
        await interaction.editReply(`Новых коммитов после ${previous.tag_name} не найдено. Сборка не запускалась.`);
        return;
      }
      changedCommits = compare.commits;
      sourceSha = compare.head_commit?.sha || "";
    } else {
      // First release in this repository: use recent main-branch commits as initial release notes.
      changedCommits = await githubRequest(`https://api.github.com/repos/${GITHUB_REPO}/commits?sha=main&per_page=20`);
      sourceSha = changedCommits?.[0]?.sha || "";
      if (!changedCommits?.length) {
        await interaction.editReply("Не удалось получить коммиты main для первого выпуска.");
        return;
      }
    }

    const changelog = changelogFromCommits(changedCommits);
    await githubRequest(
      `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/build-ipa.yml/dispatches`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ref: "main",
          inputs: { changelog, source_sha: sourceSha }
        })
      }
    );

    const shortSha = String(sourceSha || "").slice(0, 7);
    await interaction.editReply(
      `🚀 **Сборка обновления запущена!**\n\n` +
      `**Репозиторий:** ${GITHUB_REPO}\n` +
      `**Изменений-коммитов:** ${changedCommits.length}\n` +
      `**Последний commit:** ${shortSha}\n\n` +
      `**Предварительный список изменений:**\n${changelog}\n\n` +
      `Бот передал список изменений в GitHub Actions. Новость будет подготовлена после успешной сборки и появления релиза. Коммиты описывают изменения кода; перед публикацией проверьте, что формулировки действительно отражают пользовательские функции.\n` +
      `[Открыть GitHub Actions](https://github.com/${GITHUB_REPO}/actions/workflows/build-ipa.yml)`
    );
  } catch (error) {
    console.error("Could not start update build:", error);
    await interaction.editReply(`Не удалось запустить обновление: ${String(error.message || error).slice(0, 1200)}`);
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
  refreshPendingBotRequests();
  checkGitHubReleases();
  setInterval(checkGitHubReleases, RELEASE_POLL_MS);
});

client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === "test_announcement") {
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

    if (interaction.isChatInputCommand() && interaction.commandName === "update") {
      await startUpdateBuild(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === "menu") {
      await interaction.reply(menuPayload());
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
        content: announcementText(item, false),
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

require("./account-api");

(async () => {
  await registerCommands();
  await client.login(TOKEN);
})();
