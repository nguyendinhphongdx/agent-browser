import { defineBackground } from "wxt/sandbox";
import { hostClient } from "@/lib/ws-client";
import { executeTool } from "@/lib/executors";
import { getBridgeConfig } from "@/lib/bridge-config";
import type { ExecuteParams } from "@agent-browser/shared";

export default defineBackground(() => {
  console.log("[agent-browser] background started");

  // Enable side panel to open on action click.
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((e) => console.warn("[agent-browser] sidePanel.setPanelBehavior failed", e));

  hostClient.setRequestHandler(async (req) => {
    if (req.method === "execute") {
      return await executeTool(req.params as ExecuteParams);
    }
    throw { code: "method_not_found", message: `Unknown method: ${req.method}` };
  });

  hostClient.on("state", (s) => {
    chrome.runtime
      .sendMessage({ type: "host_state", state: s })
      .catch(() => {});
  });
  hostClient.on("log", (m) => {
    console.log("[host-bridge]", m);
  });

  // Hotkey to open side panel.
  chrome.commands?.onCommand.addListener(async (command) => {
    if (command !== "open-sidepanel") return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tab?.windowId !== undefined) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      }
    } catch (e) {
      console.warn("[agent-browser] open sidepanel failed", e);
    }
  });

  // Try to connect on startup.
  void connect();

  // Keep-alive: re-poke storage every 25s so MV3 SW does not idle out
  // while the WS connection is active.
  chrome.alarms.create("keepalive", { periodInMinutes: 0.4 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "keepalive") {
      // Reading storage prevents idle suspension.
      void chrome.storage.local.get("bridge_config");
      if (hostClient.getState() === "disconnected") void connect();
    }
  });

  // Messages from side panel / popup.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    void handlePopupMessage(msg).then(sendResponse).catch((e) => {
      sendResponse({ error: { code: "internal", message: String(e) } });
    });
    return true; // async response
  });
});

async function connect() {
  const cfg = await getBridgeConfig();
  if (!cfg) {
    console.warn(
      "[agent-browser] no bridge config. Open side panel → Setup to paste token.",
    );
    return;
  }
  hostClient.connect(cfg);
}

async function handlePopupMessage(msg: unknown): Promise<unknown> {
  if (!msg || typeof msg !== "object") return { error: "bad message" };
  const m = msg as Record<string, unknown>;
  switch (m.type) {
    case "get_state":
      return { state: hostClient.getState() };
    case "reconnect":
      hostClient.disconnect();
      await connect();
      return { ok: true };
    case "set_config": {
      const cfg = m.config as Parameters<typeof import("@/lib/bridge-config").setBridgeConfig>[0];
      const { setBridgeConfig } = await import("@/lib/bridge-config");
      await setBridgeConfig(cfg);
      hostClient.disconnect();
      await connect();
      return { ok: true };
    }
    case "test_read_page": {
      // Test path: run executor directly (simulates host calling us).
      const result = await executeTool({ tool: "read_page", args: {} });
      return { ok: true, result };
    }
    default:
      return { error: `unknown type: ${String(m.type)}` };
  }
}
