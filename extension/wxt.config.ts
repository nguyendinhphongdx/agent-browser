import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "agent-browser",
    description: "Personal browser agent — controls Chrome via local native host",
    permissions: [
      "sidePanel",
      "tabs",
      "activeTab",
      "scripting",
      "storage",
      "alarms",
      "debugger",
    ],
    host_permissions: ["<all_urls>"],
    side_panel: {
      default_path: "sidepanel.html",
    },
    action: {
      default_title: "agent-browser",
    },
    commands: {
      "open-sidepanel": {
        suggested_key: {
          default: "Ctrl+Shift+J",
          mac: "Command+J",
        },
        description: "Mở side panel agent-browser",
      },
    },
    minimum_chrome_version: "116",
  },
});
