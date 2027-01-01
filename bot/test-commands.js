"use strict";
const rolePanel = require("./role-panel");
const applications = require("./applications");
const recruitment = require("./recruitment");
const assert = require("node:assert/strict");
const { SlashCommandBuilder } = require("discord.js");
const commands = [
  new SlashCommandBuilder().setName("help").setDescription("Show bot help").toJSON(),
  new SlashCommandBuilder().setName("news").setDescription("Create official news").addStringOption(option => option.setName("title").setDescription("Title").setRequired(true)).addStringOption(option => option.setName("text").setDescription("Text").setRequired(true)).toJSON(),
  new SlashCommandBuilder().setName("menu").setDescription("Open the bot management menu").toJSON(),
  new SlashCommandBuilder().setName("update").setDescription("Build and track the latest app release").addBooleanOption(option => option.setName("force").setDescription("Build even if no app changes were detected").setRequired(false)).toJSON(),
  new SlashCommandBuilder().setName("test-announcement").setDescription("Preview an update announcement").addIntegerOption(option => option.setName("variant").setDescription("Announcement style, from 1 to 6").setMinValue(1).setMaxValue(6).setRequired(true)).toJSON(),
  ...rolePanel.commands,
  ...applications.commands
];
const names = commands.map(command => command.name);
if (new Set(names).size !== names.length) throw new Error("Duplicate command names: " + names.join(", "));
for (const name of names) if (!/^[a-z0-9_-]{1,32}$/.test(name)) throw new Error("Invalid Discord command name: " + name);
const required = ["help","news","menu","update","test-announcement","panel","setuppanel","assistant-application","media-application","blacklist"];
for (const name of required) if (!names.includes(name)) throw new Error("Missing required command: " + name);
assert.equal(applications.blacklistAnnouncement("123456789012345","Admin","Причина теста","7 дней"),"**<@123456789012345> был снят с поста Admin и получил(а) чёрный список по причине** ```Причина теста``` **, чёрный список на** ```7 дней```");
const detailed = ["1. Дата: 31.12.2026", "2. Ваш тег: Test_User", "3. Ваш возраст: 18", ...Array.from({ length: 5 }, (_, i) => (i + 4) + ". I understand the responsibilities, will communicate clearly, answer requests carefully, follow team rules and complete assigned tasks on time with the rest of the team.")];
assert.equal(recruitment.evaluateApplication(detailed.join("\n"), "assistant").complete, true, "All eight numbered fields should be recognized as complete.");
assert.ok(recruitment.score(detailed.join("\n")) < 75, "Repeated generic answers should not pass the trust threshold solely because every field is filled.");
assert.ok(recruitment.score("Hi, please accept me.") < 75, "A very short application should score below the default threshold.");
console.log("Validated " + names.length + " unique Discord slash commands, recruitment scoring and blacklist message format: " + names.map(name => "/" + name).join(", "));
