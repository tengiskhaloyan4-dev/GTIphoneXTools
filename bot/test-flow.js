"use strict";
// End-to-end flow test of bot/index.js with discord.js and GitHub stubbed.
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const OWNER = "1000", REVIEWER = "2000", STRANGER = "3000";
const NEWS = "news-channel", ROLE = "role-reviewers";
process.env.DISCORD_BOT_TOKEN = "x"; process.env.DISCORD_CLIENT_ID = "y"; process.env.BOT_OWNER_ID = OWNER;
process.env.GITHUB_TOKEN = "t"; process.env.GITHUB_REPOSITORY = "bkiki7784-ux/Tools"; // legacy value must be remapped
process.env.RUN_POLL_MS = "10"; process.env.BOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "bot-"));
process.env.PORT = "0";

// ---- discord.js stub
let registered = null; const handlers = {}; const sent = [];
const chain = () => new Proxy(function () {}, { get: (t, k) => k === "toJSON" ? () => ({}) : chain(), apply: () => chain() });
class Cmd { setName(n) { this.n = n; return this; } toJSON() { return { name: this.n }; } }
for (const k of ["setDescription", "addIntegerOption", "addBooleanOption"]) Cmd.prototype[k] = function () { return this; };
const channel = { isTextBased: () => true, guild: {}, send: async m => { sent.push(m); return { id: "m" }; }, messages: { fetch: async () => null } };
const stub = {
  ActionRowBuilder: class { constructor() { this.components = []; } addComponents(...c) { this.components.push(...c); return this; } },
  ButtonBuilder: class { constructor() { this.d = {}; } setCustomId(i) { this.d.id = i; return this; } setLabel(l) { this.d.label = l; return this; } setStyle() { return this; } setEmoji() { return this; } setDisabled() { return this; } },
  EmbedBuilder: class { constructor() { return chain(); } },
  ModalBuilder: class { constructor() { return chain(); } }, TextInputBuilder: class { constructor() { return chain(); } },
  ChannelSelectMenuBuilder: class { constructor() { return chain(); } }, RoleSelectMenuBuilder: class { constructor() { return chain(); } },
  ButtonStyle: new Proxy({}, { get: () => 1 }), ChannelType: { GuildText: 0 }, TextInputStyle: { Short: 1, Paragraph: 2 },
  GatewayIntentBits: { Guilds: 1 }, PermissionsBitField: {}, Routes: { applicationCommands: () => "/cmds" },
  SlashCommandBuilder: Cmd,
  REST: class { setToken() { return this; } async put(_r, { body }) { registered = body.map(c => c.name); } },
  Client: class { constructor() { this.user = { tag: "bot#1" }; this.channels = { fetch: async id => (id === NEWS ? channel : null) }; }
    once(e, f) { handlers[e] = f; } on(e, f) { handlers[e] = f; } async login() {} }
};
const orig = Module._load;
Module._load = function (req, ...rest) {
  if (req === "discord.js") return stub; if (req === "dotenv") return { config() {} }; if (req === "./account-api") return {};
  return orig.call(this, req, ...rest);
};

// ---- GitHub stub
const calls = []; const state = { runDone: false, releases: [], released: false };
const R = (id, tag) => ({ id, tag_name: tag, name: tag, body: "• изменение A\n• изменение B", draft: false, prerelease: false, published_at: new Date(1700000000000 + id * 1000).toISOString(), html_url: "https://github.com/r/" + tag,
  assets: [{ name: "GTIphoneXTools.ipa", state: "uploaded", browser_download_url: "https://github.com/dl/" + tag + ".ipa" }, { name: "update-manifest.json", state: "uploaded", browser_download_url: "https://github.com/dl/manifest-" + tag }] });
state.releases = [R(1, "build-1")];
const json = (b, st = 200) => ({ ok: st < 400, status: st, text: async () => JSON.stringify(b), json: async () => b });
global.fetch = async (url, o = {}) => {
  const u = String(url); calls.push((o.method || "GET") + " " + u);
  assert.ok(!u.includes("bkiki7784"), "legacy repo must never be used");
  if (u.includes("manifest-")) return json({ sha256: "ab".repeat(32), build: 500 });
  if (u.includes("/releases/tags/build-500")) return state.released ? json(R(500, "build-500")) : json({ message: "Not Found" }, 404);
  if (u.includes("/releases?")) return json(state.releases);
  if (u.includes("/compare/")) return json({ commits: [{ sha: "abcdef1234", commit: { message: "feat: x" } }], files: [{ filename: "index.html" }] });
  if (u.includes("/dispatches")) { state.dispatched = true; state.released = true; state.releases = [R(500, "build-500"), R(1, "build-1")]; return { ok: true, status: 204, text: async () => "" }; }
  if (u.includes("/runs/77")) return json({ id: 77, run_number: 500, status: "completed", conclusion: "success", html_url: "https://github.com/actions/runs/77" });
  if (u.includes("/runs?")) return json({ workflow_runs: state.dispatched && !u.includes("status=") ? [{ id: 77, created_at: new Date().toISOString(), run_number: 500 }] : [] });
  throw new Error("unexpected fetch " + u);
};

// ---- helpers
const fake = (userId, extra = {}) => {
  const i = { user: { id: userId }, inGuild: () => true, guildId: "g", member: { roles: userId === REVIEWER ? [ROLE] : [] }, replied: false, deferred: false,
    out: [], isRepliable: () => true, isChatInputCommand: () => false, isButton: () => false, isChannelSelectMenu: () => false, isRoleSelectMenu: () => false, isModalSubmit: () => false, ...extra };
  for (const m of ["reply", "update", "editReply"]) i[m] = async p => { i.out.push(p); i.replied = true; };
  i.deferReply = async () => { i.deferred = true; };
  return i;
};
const cmd = (user, name, opts = {}) => fake(user, { isChatInputCommand: () => true, commandName: name, options: { getBoolean: k => opts[k] || false, getInteger: () => 1 } });
const btn = (user, customId) => fake(user, { isButton: () => true, customId });
const text = i => i.out.map(o => typeof o === "string" ? o : o.content || "").join("\n");
const fire = async i => { await handlers.interactionCreate(i); return i; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  require("./index.js");
  await sleep(200);
  assert.deepEqual(registered.sort(), ["menu", "test_announcement", "update"].sort(), "commands registered, no duplicates");

  // channel + reviewer role config
  const cfgFile = path.join(process.env.BOT_DATA_DIR, "config.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ channelId: NEWS, reviewerRoleIds: [ROLE], releasesInitialised: true, seenReleaseIds: [1] }));
  // the module caches config in memory: set via the settings handlers
  const ch = fake(OWNER, { isChannelSelectMenu: () => true, customId: "settings:channel", values: [NEWS] }); await fire(ch);
  const rl = fake(OWNER, { isRoleSelectMenu: () => true, customId: "settings:roles", values: [ROLE] }); await fire(rl);
  const bad = fake(STRANGER, { isChannelSelectMenu: () => true, customId: "settings:channel", values: ["evil"] }); await fire(bad);
  assert.match(text(bad), /Недостаточно прав/);

  // /menu works for everyone, /update only for owner
  assert.ok((await fire(cmd(STRANGER, "menu"))).out.length === 1);
  assert.match(text(await fire(cmd(STRANGER, "update"))), /только создателю/);
  assert.match(text(await fire(cmd(REVIEWER, "update"))), /только создателю/);

  // /update by owner: compare → dispatch → run success → release found → request queued
  const up = await fire(cmd(OWNER, "update"));
    // flip: release appears once the run is done
  const finalText = text(up);
  assert.ok(calls.some(c => c.startsWith("POST") && c.includes("/actions/workflows/build-ipa.yml/dispatches")), "workflow dispatched");
  assert.match(finalText, /build-500/); assert.match(finalText, /Заявка создана/);

  // reviewer sees request; stranger does not
  assert.match(text(await fire(btn(STRANGER, "menu:bot-requests"))), /нет выбранной роли/);
  const view = await fire(btn(REVIEWER, "menu:bot-requests"));
  assert.match(text(view), /build-500/); assert.match(text(view), /изменение A/);
  const id = view.out[0].components[0].components[1].d.id.split(":")[2];

  // stranger cannot approve/reject; nothing published
  assert.match(text(await fire(btn(STRANGER, `review:approve:${id}`))), /нет выбранной роли/);
  assert.match(text(await fire(btn(STRANGER, `review:reject:${id}`))), /нет выбранной роли/);
  assert.equal(sent.length, 0, "nothing public before approval");

  // toggle notify, then double-click approve concurrently → exactly one publication
  await fire(btn(REVIEWER, `review:notify:${id}`));
  const [a, b] = await Promise.all([fire(btn(REVIEWER, `review:approve:${id}`)), fire(btn(OWNER, `review:approve:${id}`))]);
  await fire(btn(OWNER, `review:approve:${id}`));
  assert.equal(sent.length, 1, "published exactly once");
  assert.ok(sent[0].content.includes("build-500") && sent[0].content.includes("https://github.com/dl/build-500.ipa"));
  assert.ok(!sent[0].content.includes("@everyone"), "notify toggled OFF → no @everyone");
  assert.deepEqual(sent[0].allowedMentions.parse, []);

  // poller (ready) must not re-queue or re-publish the approved release
  await handlers.ready(); await sleep(300);
  assert.match(text(await fire(btn(OWNER, "menu:bot-requests"))), /нет новых заявок/);

  // new release → auto-queued without /update, reject path publishes nothing
  state.releases = [R(501, "build-501"), R(500, "build-500")];
  await handlers.ready(); await sleep(300);
  const v2 = await fire(btn(OWNER, "menu:bot-requests"));
  assert.match(text(v2), /build-501/);
  const id2 = v2.out[0].components[0].components[2].d.id.split(":")[2];
  assert.match(text(await fire(btn(REVIEWER, `review:reject:${id2}`))), /отклонено/);
  assert.equal(sent.length, 1);
  await handlers.ready(); await sleep(300);
  assert.match(text(await fire(btn(OWNER, "menu:bot-requests"))), /нет новых заявок/, "rejected release is not re-queued");

  const sha = JSON.parse(fs.readFileSync(path.join(process.env.BOT_DATA_DIR, "pending.json"), "utf8"));
  assert.ok(Object.values(sha).every(p => /^[0-9a-f]{64}$/.test(p.sha256 || "")), "sha256 recorded from manifest asset");
  console.log("bot flow tests passed");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
