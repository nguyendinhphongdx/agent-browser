// Where the extension connects to the local native host.
// User can override via chrome.storage.local key "bridge_config".

export interface BridgeConfig {
  host: string;
  port: number;
  token: string;
}

const DEFAULTS: Omit<BridgeConfig, "token"> = {
  host: "127.0.0.1",
  port: 8421,
};

const STORAGE_KEY = "bridge_config";

export async function getBridgeConfig(): Promise<BridgeConfig | null> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const cfg = stored[STORAGE_KEY] as Partial<BridgeConfig> | undefined;
  if (!cfg?.token) return null;
  return {
    host: cfg.host ?? DEFAULTS.host,
    port: cfg.port ?? DEFAULTS.port,
    token: cfg.token,
  };
}

export async function setBridgeConfig(cfg: BridgeConfig): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: cfg });
}

export function bridgeUrl(cfg: BridgeConfig): string {
  return `ws://${cfg.host}:${cfg.port}/bridge?token=${encodeURIComponent(cfg.token)}`;
}
