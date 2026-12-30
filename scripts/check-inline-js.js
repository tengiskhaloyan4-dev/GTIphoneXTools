"use strict";

const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter((match) => !/\bsrc\s*=/.test(match[1]));

if (blocks.length === 0) {
  throw new Error("No inline JavaScript blocks were found in index.html");
}

blocks.forEach((match, index) => {
  new vm.Script(match[2], { filename: "index.html:inline-script-" + (index + 1) + ".js" });
});

console.log("Validated " + blocks.length + " inline JavaScript block(s) in index.html.");
