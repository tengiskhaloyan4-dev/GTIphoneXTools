"use strict";
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const root = process.cwd();
const output = path.join(root, "www", "google-auth.js");
fs.mkdirSync(path.dirname(output), { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(root, "scripts", "google-auth-entry.js")],
  outfile: output,
  bundle: true,
  platform: "browser",
  format: "iife",
  target: ["es2020"],
  minify: true,
  legalComments: "none"
});
if (!fs.existsSync(output) || fs.statSync(output).size < 1000) throw new Error("Google auth bundle was not generated.");
console.log("Built native Google Sign-In bridge.");
