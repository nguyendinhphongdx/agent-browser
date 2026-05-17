/**
 * One-time setup: generate auth token, write ~/.agent-browser/config.json,
 * and print instructions for loading the extension.
 * Run with: `npm run setup`  (which calls `tsx scripts/setup.ts`)
 */
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, writeFile, readFile, stat } from "node:fs/promises";

const CONFIG_DIR = join(homedir(), ".agent-browser");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

interface Config {
  bridge: { host: string; port: number; token: string };
}

async function exists(p: string): Promise<boolean> {
  try { await stat(p); return true; } catch { return false; }
}

async function main() {
  const force = process.argv.includes("--force");

  let cfg: Config;
  if ((await exists(CONFIG_FILE)) && !force) {
    const raw = await readFile(CONFIG_FILE, "utf8");
    cfg = JSON.parse(raw) as Config;
    if (!cfg.bridge?.token) {
      cfg.bridge = { ...cfg.bridge, token: genToken() };
    }
    console.log(`✓ Config existed at ${CONFIG_FILE}`);
  } else {
    cfg = {
      bridge: {
        host: "127.0.0.1",
        port: 8421,
        token: genToken(),
      },
    };
    await mkdir(CONFIG_DIR, { recursive: true });
    await writeFile(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    console.log(`✓ Wrote ${CONFIG_FILE}`);
  }

  console.log("");
  console.log("════════════════════════════════════════════════════════════");
  console.log("  agent-browser setup complete");
  console.log("════════════════════════════════════════════════════════════");
  console.log("");
  console.log("  Bridge:    ws://" + cfg.bridge.host + ":" + cfg.bridge.port + "/bridge");
  console.log("  Token:     " + cfg.bridge.token);
  console.log("");
  console.log("  Next steps:");
  console.log("    1) Start native host:");
  console.log("         npm run host");
  console.log("");
  console.log("    2) Build & load extension (in another terminal):");
  console.log("         npm run extension");
  console.log("       Then in Chrome:");
  console.log("         chrome://extensions → enable Developer mode");
  console.log("         → Load unpacked → select:");
  console.log("           extension/.output/chrome-mv3-dev");
  console.log("");
  console.log("    3) Open the agent-browser side panel.");
  console.log("       Paste the token above into 'Bridge config' → Save & reconnect.");
  console.log("");
  console.log("    4) Smoke test:");
  console.log("       - In side panel: click 'Ping read_page'");
  console.log("       - In host terminal: type 'read_page {}' and press Enter.");
  console.log("");
  console.log("  Re-run with --force to regenerate token.");
  console.log("");
}

function genToken(): string {
  return randomBytes(24).toString("base64url");
}

main().catch((e) => {
  console.error("setup failed:", e);
  process.exit(1);
});
