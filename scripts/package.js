#!/usr/bin/env node

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "dist", "betterLD");

fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(path.join(root, "manifest.json"), path.join(output, "manifest.json"));
fs.copyFileSync(path.join(root, "betterld.config.js"), path.join(output, "betterld.config.js"));
fs.rmSync(path.join(output, "src"), { recursive: true, force: true });
fs.cpSync(path.join(root, "src"), path.join(output, "src"), { recursive: true });

function resolvePython3() {
  for (const [command, prefix] of [["python3", []], ["python", []], ["py", ["-3"]]]) {
    try {
      execFileSync(command, [...prefix, "-c", "import sys; assert sys.version_info[0] == 3"], { stdio: "ignore" });
      return [command, prefix];
    } catch {
      // try next Python 3 command
    }
  }
  throw new Error("Python 3 is required to package browser ZIPs (tried python3, python, py -3)");
}

console.log(`Packaged browser extension at ${path.relative(root, output)}`);
const [pythonCommand, pythonPrefix] = resolvePython3();
execFileSync(pythonCommand, [...pythonPrefix, path.join(__dirname, "package-browsers.py")], { stdio: "inherit" });
console.log("Reload the extension from its actual installed path, then refresh LinuxDo tabs; ZIP installations must first replace their extracted files.");
