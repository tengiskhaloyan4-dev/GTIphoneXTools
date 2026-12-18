"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("ios-keyboard/KeyboardViewController.swift", "utf8");
const info = fs.readFileSync("ios-keyboard/Info.plist", "utf8");
assert.match(info, /<key>IsASCIICapable<\/key>\s*<true\/>/, "the English letter and number keyboard must declare ASCII capability");
assert.match(info, /<key>RequestsOpenAccess<\/key>\s*<true\/>/, "the keyboard must request its configured App Group access");

assert.match(source, /private var keyActions: \[ObjectIdentifier: \(\) -> Void\]/);
assert.match(source, /private func registerKeyAction\(_ action: @escaping \(\) -> Void, for button: UIButton\)/);
assert.match(source, /@objc private func handleRegisteredKeyAction\(_ sender: UIButton\)/);
assert.equal((source.match(/registerKeyAction\(action, for: button\)/g) || []).length, 2,
  "both keyboard button factories must use the shared target/action dispatcher");
assert.doesNotMatch(source, /UIAction \{ _ in action\(\) \}/,
  "generic keyboard keys must not use the previous per-button UIAction route");
assert.match(source, /keyActions\.removeAll\(keepingCapacity: true\)/,
  "rebuilding the keyboard must discard callbacks for removed buttons");

const inputHandler = source.match(/private func handle\(_ key: String\) \{([\s\S]*?)\n    \}\n\}/);
assert.ok(inputHandler, "the keyboard input handler must exist");
assert.match(inputHandler[1], /textDocumentProxy\.insertText\(/,
  "normal keys must insert text through UITextDocumentProxy");
assert.match(inputHandler[1], /textDocumentProxy\.deleteBackward\(\)/,
  "backspace must use UITextDocumentProxy");

const smartModeHandler = inputHandler[1].split("if smartMode {")[1]?.split("if activeQuickField")[0] || "";
assert.match(smartModeHandler, /isShifted \? key\.uppercased\(\) : key\.lowercased\(\)/,
  "smart parameter entry must use the same shift/case behavior as normal typing");

console.log("Keyboard input action contract passed.");
