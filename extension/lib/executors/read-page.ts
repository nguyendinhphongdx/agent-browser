import type { ReadPageOutput } from "@agent-browser/shared";

export async function readPage(
  args: unknown,
  tabId: number | undefined,
): Promise<ReadPageOutput> {
  const a = (args ?? {}) as Record<string, unknown>;
  const tab = await resolveTab(tabId);
  if (!tab.id) {
    throw { code: "tab_not_found", message: "Could not resolve target tab" };
  }
  if (!tab.url) {
    throw { code: "tab_url_missing", message: "Target tab has no URL" };
  }

  const format = (a.format as string | undefined) ?? "markdown";
  const maxChars = (a.max_chars as number | undefined) ?? 50_000;

  // Inject script into the page and extract content.
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: extractInPage,
    args: [format, maxChars],
  });

  const extracted = result?.result as
    | { title: string; content: string; truncated: boolean }
    | undefined;

  if (!extracted) {
    throw { code: "extract_failed", message: "Script returned no result" };
  }

  return {
    tab_id: tab.id,
    url: tab.url,
    title: extracted.title || tab.title || "",
    content: extracted.content,
    truncated: extracted.truncated,
  };
}

async function resolveTab(tabId: number | undefined): Promise<chrome.tabs.Tab> {
  if (tabId !== undefined) {
    return await chrome.tabs.get(tabId);
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!active) {
    throw { code: "no_active_tab", message: "No active tab in last focused window" };
  }
  return active;
}

// Runs INSIDE the page context. No imports — must be self-contained.
function extractInPage(format: string, maxChars: number) {
  const title = document.title;

  function visibleText(root: Element | Document): string {
    const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"]);
    let out = "";
    const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = (node.parentElement?.tagName ?? "").toUpperCase();
        if (SKIP.has(parent)) return NodeFilter.FILTER_REJECT;
        const text = node.nodeValue?.trim();
        if (!text) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const t = n.nodeValue?.replace(/\s+/g, " ").trim();
      if (t) out += t + "\n";
    }
    return out.trim();
  }

  function naiveMarkdown(): string {
    const main = document.querySelector("main, article, [role=main]") ?? document.body;
    const headings = main.querySelectorAll("h1, h2, h3");
    const parts: string[] = [];
    if (headings.length > 0) {
      headings.forEach((h) => {
        const level = parseInt(h.tagName[1] ?? "1", 10);
        parts.push("\n" + "#".repeat(level) + " " + (h.textContent?.trim() ?? ""));
      });
    }
    parts.push("\n" + visibleText(main));
    return parts.join("\n");
  }

  let content: string;
  if (format === "text") {
    content = visibleText(document);
  } else if (format === "dom_snapshot") {
    content = document.documentElement.outerHTML;
  } else {
    content = naiveMarkdown();
  }

  let truncated = false;
  if (content.length > maxChars) {
    content = content.slice(0, maxChars);
    truncated = true;
  }

  return { title, content, truncated };
}
