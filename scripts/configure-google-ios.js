"use strict";
const fs = require("node:fs");
const path = require("node:path");
const plistPath = path.join(process.cwd(), "ios", "App", "App", "Info.plist");
const reversedClientId = "com.googleusercontent.apps.1308266942-otl82gbe4jfoglce472aqobn0492clbt";
if (!fs.existsSync(plistPath)) throw new Error("Generated iOS Info.plist was not found.");
let plist = fs.readFileSync(plistPath, "utf8");
const escapeXml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
if (!plist.includes(reversedClientId)) {
  const urlType = ["", "    <dict>", "      <key>CFBundleURLSchemes</key>", "      <array>", "        <string>" + escapeXml(reversedClientId) + "</string>", "      </array>", "    </dict>", ""].join("\n");
  const keyIndex = plist.indexOf("<key>CFBundleURLTypes</key>");
  if (keyIndex >= 0) {
    const arrayStart = plist.indexOf("<array>", keyIndex);
    if (arrayStart < 0) throw new Error("Malformed CFBundleURLTypes array in Info.plist.");
    const tags = /<\/?array>/g;
    tags.lastIndex = arrayStart;
    let depth = 0;
    let arrayEnd = -1;
    let match;
    while ((match = tags.exec(plist))) {
      if (match[0] === "<array>") depth++; else depth--;
      if (depth === 0) { arrayEnd = match.index; break; }
    }
    if (arrayEnd < 0) throw new Error("Unclosed CFBundleURLTypes array in Info.plist.");
    plist = plist.slice(0, arrayEnd) + urlType + plist.slice(arrayEnd);
  } else {
    const dictEnd = plist.lastIndexOf("</dict>");
    if (dictEnd < 0) throw new Error("Malformed Info.plist: closing dict not found.");
    const block = ["", "  <key>CFBundleURLTypes</key>", "  <array>" + urlType + "  </array>", ""].join("\n");
    plist = plist.slice(0, dictEnd) + block + plist.slice(dictEnd);
  }
  fs.writeFileSync(plistPath, plist);
}
if (!plist.includes(reversedClientId)) throw new Error("Google iOS URL scheme was not installed.");
const appDelegatePath = path.join(process.cwd(), "ios", "App", "App", "AppDelegate.swift");
if (!fs.existsSync(appDelegatePath)) throw new Error("Generated iOS AppDelegate.swift was not found.");
let appDelegate = fs.readFileSync(appDelegatePath, "utf8");
if (!appDelegate.includes("import GoogleSignIn")) {
  if (appDelegate.includes("import Capacitor")) appDelegate = appDelegate.replace("import Capacitor", "import Capacitor\nimport GoogleSignIn");
  else appDelegate = "import GoogleSignIn\n" + appDelegate;
}
const openUrlSignature = "func application(_ app: UIApplication, open url: URL";
const openUrlStart = appDelegate.indexOf(openUrlSignature);
const openUrlReplacement = "func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {\n    if GIDSignIn.sharedInstance.handle(url) {\n      return true\n    }\n    return ApplicationDelegateProxy.shared.application(app, open: url, options: options)\n  }";
if (openUrlStart >= 0) {
  const bodyStart = appDelegate.indexOf("{", openUrlStart);
  if (bodyStart < 0) throw new Error("Malformed AppDelegate openURL method.");
  let depth = 0;
  let methodEnd = -1;
  for (let index = bodyStart; index < appDelegate.length; index++) {
    if (appDelegate[index] === "{") depth++;
    if (appDelegate[index] === "}") { depth--; if (depth === 0) { methodEnd = index + 1; break; } }
  }
  if (methodEnd < 0) throw new Error("Unclosed AppDelegate openURL method.");
  appDelegate = appDelegate.slice(0, openUrlStart) + openUrlReplacement + appDelegate.slice(methodEnd);
} else {
  const classEnd = appDelegate.lastIndexOf("}");
  if (classEnd < 0) throw new Error("Could not locate AppDelegate class end.");
  appDelegate = appDelegate.slice(0, classEnd) + "\n  " + openUrlReplacement + "\n" + appDelegate.slice(classEnd);
}
fs.writeFileSync(appDelegatePath, appDelegate);
if (!appDelegate.includes("GIDSignIn.sharedInstance.handle(url)") || !appDelegate.includes("ApplicationDelegateProxy.shared.application(app, open: url, options: options)")) throw new Error("Google Sign-In URL callback forwarding was not configured.");
console.log("Configured Google Sign-In URL scheme in iOS Info.plist.");
