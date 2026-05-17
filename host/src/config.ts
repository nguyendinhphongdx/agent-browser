import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";

const CONFIG_DIR = join(homedir(), ".agent-browser");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

export interface Config {
  bridge: {
    host: string;
    port: number;
    token: string;
  };
}

export const defaultConfig: Omit<Config, "bridge"> & { bridge: Omit<Config["bridge"], "token"> } = {
  bridge: {
    host: "127.0.0.1",
    port: 8421,
  },
};

export async function loadConfig(): Promise<Config> {
  try {
    const raw = await readFile(CONFIG_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<Config>;
    if (!parsed.bridge?.token) {
      throw new Error("Token missing in config — run `npm run setup` to generate one.");
    }
    return {
      bridge: {
        host: parsed.bridge.host ?? defaultConfig.bridge.host,
        port: parsed.bridge.port ?? defaultConfig.bridge.port,
        token: parsed.bridge.token,
      },
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        `Config not found at ${CONFIG_FILE}. Run \`npm run setup\` first.`,
      );
    }
    throw e;
  }
}

export async function saveConfig(cfg: Config): Promise<void> {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

export async function configExists(): Promise<boolean> {
  try {
    await stat(CONFIG_FILE);
    return true;
  } catch {
    return false;
  }
}

export { CONFIG_DIR, CONFIG_FILE };
