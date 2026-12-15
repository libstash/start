#!/usr/bin/env node

// Generates the favicon files in public/ from src/assets/favicon.svg.
// Run with: npm run favicon

import { spawn } from "child_process";
import { mkdtemp, readFile, rm, unlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const sourcePath = path.join(__dirname, "src", "assets", "favicon.svg");
const assetsPath = path.join(__dirname, "public");

const faviconSettings = {
  icon: {
    desktop: {
      regularIconTransformation: {
        type: "none",
      },
      darkIconType: "none",
    },
    touch: {
      transformation: {
        type: "none",
      },
      appTitle: null,
    },
    webAppManifest: {
      transformation: {
        type: "none",
      },
      backgroundColor: "#ffffff",
      name: "start-app",
      shortName: "start-app",
      themeColor: "#ffffff",
    },
  },
  path: "/",
};

/**
 * Runs a command with live stdout/stderr, without a shell.
 * @param {string} command - The program to run.
 * @param {string[]} args - Its arguments.
 * @returns {Promise<void>} Rejects if the command fails.
 */
function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit" });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} exited with code ${code}`));
      }
    });

    child.on("error", reject);
  });
}

async function favicon() {
  console.log("🖼️ Generating favicon...");

  const tempPath = await mkdtemp(path.join(tmpdir(), "favicon-"));
  const settingsPath = path.join(tempPath, "favicon-settings.json");
  const outputPath = path.join(tempPath, "favicon-output.json");

  try {
    await writeFile(settingsPath, JSON.stringify(faviconSettings, null, 2));

    await runCommand("npx", ["--yes", "realfavicon", "generate", sourcePath, settingsPath, outputPath, assetsPath]);

    const output = JSON.parse(await readFile(outputPath, "utf8"));

    console.log(output);

    // The app is not a PWA: drop the manifest the generator always writes.
    await unlink(path.join(assetsPath, "site.webmanifest"));
  } catch (error) {
    console.error("❌ Favicon generation failed:", error.message);
    process.exitCode = 1;
  } finally {
    await rm(tempPath, { recursive: true, force: true });
  }
}

favicon();
