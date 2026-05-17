import { useEffect, useRef, useState } from "react";
import { SidepanelControl } from "@/lib/control-ws";
import type { BridgeConfig } from "@/lib/bridge-config";

type Tab = "chat" | "agent" | "record" | "remote" | "sessions" | "config";
type Mode = "chat" | "agent";

interface SessionMeta {
  id: string;
  title: string;
  mode: "chat" | "agent";
  model?: string;
  created_at: number;
  updated_at: number;
  message_count: number;
}

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
}

const control = new SidepanelControl();

export function App() {
  const [tab, setTab] = useState<Tab>("chat");
  const [connState, setConnState] = useState<"disconnected" | "connecting" | "connected">(
    "disconnected",
  );
  const [cfg, setCfg] = useState<BridgeConfig | null>(null);
  const [remoteApproval, setRemoteApproval] = useState<RemoteApprovalReq | null>(null);

  useEffect(() => {
    const off = control.onState(setConnState);
    return () => off();
  }, []);

  useEffect(() => {
    chrome.storage.local.get("bridge_config").then((stored) => {
      const c = stored.bridge_config as BridgeConfig | undefined;
      if (c?.token) {
        setCfg(c);
        control.connect(c).catch((e) => console.warn("[sidepanel] connect failed", e));
      }
    });
    return () => control.disconnect();
  }, []);

  // Global listener for remote approval requests.
  useEffect(() => {
    const off = control.onEvent((method, params) => {
      if (method === "remote/approval_needed") {
        setRemoteApproval(params as RemoteApprovalReq);
      }
    });
    return () => off();
  }, []);

  async function respondRemote(approve: boolean) {
    if (!remoteApproval) return;
    await control.call("remote/respond", { request_id: remoteApproval.request_id, approve });
    setRemoteApproval(null);
  }

  return (
    <div className="app">
      <div className="header">
        <span className={`dot ${connState}`} />
        <span className="title">agent-browser</span>
        <span className="muted">{labelFor(connState)}</span>
      </div>

      <nav className="tabs">
        {(["chat", "agent", "sessions", "record", "remote", "config"] as Tab[]).map((t) => (
          <button
            key={t}
            className={`tab ${tab === t ? "active" : ""}`}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>

      <div className="body">
        {tab === "chat" && <ChatPanel mode="chat" />}
        {tab === "agent" && <ChatPanel mode="agent" />}
        {tab === "sessions" && <SessionsPanel onOpen={() => setTab("chat")} />}
        {tab === "record" && <RecordPanel />}
        {tab === "remote" && <RemotePanel />}
        {tab === "config" && <ConfigPanel cfg={cfg} onSave={setCfg} />}
      </div>

      {remoteApproval && (
        <div className="modal-backdrop">
          <div className="modal">
            <h3>Remote yêu cầu approval</h3>
            <p className="muted">Server từ xa muốn chạy:</p>
            <pre className="modal-pre">
              {remoteApproval.tool}
              {"\n"}
              {JSON.stringify(remoteApproval.args, null, 2)}
            </pre>
            <div className="modal-actions">
              <button onClick={() => respondRemote(false)}>Deny</button>
              <button className="primary" onClick={() => respondRemote(true)}>
                Approve
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface RemoteApprovalReq {
  request_id: string;
  tool: string;
  args: unknown;
}

function labelFor(s: "disconnected" | "connecting" | "connected") {
  if (s === "connected") return "Connected";
  if (s === "connecting") return "Connecting...";
  return "Disconnected";
}

// ─────────────────────────────────────────────────────────────────────
// Chat / Agent panel.

interface PlanRequest {
  plan_id: string;
  tool: string;
  args: unknown;
}

function ChatPanel({ mode }: { mode: Mode }) {
  const [history, setHistory] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [includeCtx, setIncludeCtx] = useState(true);
  const [dryRun, setDryRun] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PlanRequest | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [toolCalls, setToolCalls] = useState<
    Array<{ id: string; name: string; status: "running" | "ok" | "error" | "denied"; error?: string }>
  >([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Listen for "open session" events from SessionsPanel.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const ce = e as CustomEvent<{
        mode: Mode;
        id: string;
        messages: Array<{ role: "user" | "assistant"; content: string }>;
      }>;
      if (ce.detail.mode !== mode) return;
      setSessionId(ce.detail.id);
      setHistory(ce.detail.messages.map((m) => ({ role: m.role, content: m.content })));
      setStreaming("");
      setToolCalls([]);
      setError(null);
    };
    window.addEventListener("ab:open-session", onOpen as EventListener);
    return () => window.removeEventListener("ab:open-session", onOpen as EventListener);
  }, [mode]);

  function newSession() {
    setSessionId(null);
    setHistory([]);
    setStreaming("");
    setToolCalls([]);
    setError(null);
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [history, streaming, toolCalls, pendingPlan]);

  const startKey = mode === "chat" ? "chat/start" : "agent/start";
  const deltaKey = mode === "chat" ? "chat/delta" : "agent/delta";

  async function send() {
    if (!draft.trim() || busy) return;
    if (!control.isConnected()) {
      setError("Not connected. Check Config tab + that host is running.");
      return;
    }
    setError(null);
    const userMsg: ChatMsg = { role: "user", content: draft.trim() };
    const nextHistory = [...history, userMsg];
    setHistory(nextHistory);
    setDraft("");
    setStreaming("");
    setToolCalls([]);
    setPendingPlan(null);
    setBusy(true);

    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tabId = active?.id;

    const off = control.onEvent((method, params) => {
      const p = params as Record<string, unknown>;
      if (method === deltaKey) {
        setStreaming((s) => s + String(p.chunk ?? ""));
      } else if (method === "agent/tool_use_start") {
        const tc = { id: String(p.id), name: String(p.name), status: "running" as const };
        setToolCalls((arr) => [...arr, tc]);
      } else if (method === "agent/tool_use_end") {
        setToolCalls((arr) =>
          arr.map((t) =>
            t.id === String(p.id)
              ? { ...t, status: (p.status as "ok" | "error") ?? "ok", error: p.error as string | undefined }
              : t,
          ),
        );
      } else if (method === "agent/plan") {
        setPendingPlan(p as unknown as PlanRequest);
      } else if (method === "agent/denied") {
        const tc = {
          id: `denied-${Math.random().toString(36).slice(2)}`,
          name: `denied: ${String(p.tool)}`,
          status: "denied" as const,
        };
        setToolCalls((arr) => [...arr, tc]);
        setPendingPlan(null);
      } else if (method === "chat/context_loaded") {
        const tc = {
          id: `ctx-${Math.random().toString(36).slice(2)}`,
          name: `page context (${p.chars} chars)`,
          status: "ok" as const,
        };
        setToolCalls((arr) => [...arr, tc]);
      } else if (method === "chat/session" || method === "agent/session") {
        if (p.session_id) setSessionId(String(p.session_id));
      }
    });

    try {
      const result = await control.call<{ message: string; session_id?: string }>(startKey, {
        messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        include_page_context: includeCtx,
        tab_id: tabId,
        session_id: sessionId ?? undefined,
        ...(mode === "agent" ? { dry_run: dryRun } : {}),
      });
      if (result.session_id) setSessionId(result.session_id);
      setHistory((h) => [...h, { role: "assistant", content: result.message }]);
      setStreaming("");
    } catch (e) {
      const msg = (e as { message?: string }).message ?? String(e);
      setError(msg);
    } finally {
      off();
      setBusy(false);
      setPendingPlan(null);
    }
  }

  async function respondPlan(approve: boolean) {
    if (!pendingPlan) return;
    await control.call("agent/respond", { plan_id: pendingPlan.plan_id, approve });
    setPendingPlan(null);
  }

  async function cancelAgent() {
    try {
      await control.call("agent/cancel", {});
    } catch (e) {
      console.warn("[agent/cancel]", e);
    }
  }

  return (
    <>
      <div className="messages" ref={scrollRef}>
        {history.length === 0 && (
          <div className="muted center">
            {mode === "chat"
              ? "Hỏi về trang đang mở. Agent không tự click ở mode này."
              : "Mô tả task. Default dry-run: agent xin approve trước khi click/type."}
          </div>
        )}
        {history.map((m, i) => (
          <Message key={i} role={m.role} content={m.content} />
        ))}
        {streaming && <Message role="assistant" content={streaming} streaming />}
        {toolCalls.length > 0 && (
          <div className="tool-calls">
            {toolCalls.map((t) => (
              <div key={t.id} className={`tc tc-${t.status}`}>
                <span className="tc-icon">
                  {t.status === "running"
                    ? "⏳"
                    : t.status === "ok"
                      ? "✓"
                      : t.status === "denied"
                        ? "⛔"
                        : "✗"}
                </span>
                <span className="tc-name">{t.name}</span>
                {t.error && <span className="tc-err"> {t.error}</span>}
              </div>
            ))}
          </div>
        )}
        {pendingPlan && (
          <div className="approval">
            <div className="approval-head">
              <span className="approval-tag">PLAN</span>
              <strong>{pendingPlan.tool}</strong>
            </div>
            <pre>{JSON.stringify(pendingPlan.args, null, 2)}</pre>
            <div className="approval-actions">
              <button onClick={() => respondPlan(false)}>Deny</button>
              <button className="primary" onClick={() => respondPlan(true)}>
                Approve
              </button>
            </div>
          </div>
        )}
        {error && <div className="error">{error}</div>}
      </div>

      <div className="composer">
        <div className="composer-row">
          <label className="ctx-toggle">
            <input
              type="checkbox"
              checked={includeCtx}
              onChange={(e) => setIncludeCtx(e.target.checked)}
            />
            <span className="muted">Page context</span>
          </label>
          {mode === "agent" && (
            <label className="ctx-toggle">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
              />
              <span className="muted">Dry-run (approve each step)</span>
            </label>
          )}
          {busy && mode === "agent" && (
            <button onClick={cancelAgent} className="cancel">
              Cancel
            </button>
          )}
          {!busy && (history.length > 0 || streaming) && (
            <button onClick={newSession} className="new-session" style={{ marginLeft: "auto" }}>
              {sessionId ? "New" : "Clear"}
            </button>
          )}
        </div>
        <div className="input-row">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                void send();
              }
            }}
            placeholder={
              mode === "chat" ? "Hỏi về trang... (⌘↵ gửi)" : "Yêu cầu task... (⌘↵ gửi)"
            }
            rows={2}
          />
          <button className="primary" disabled={busy || !draft.trim()} onClick={send}>
            {busy ? "..." : "Send"}
          </button>
        </div>
      </div>
    </>
  );
}

function Message({
  role,
  content,
  streaming,
}: {
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
}) {
  return (
    <div className={`msg msg-${role}`}>
      <div className="msg-role">{role === "user" ? "🧑" : "🤖"}</div>
      <div className="msg-content">
        {content}
        {streaming && <span className="cursor">▍</span>}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Record panel — record + inline editor (param marking).

interface RecordedEv {
  type: string;
  selector: string;
  value?: string;
  text_snapshot?: string;
  url?: string;
}

interface EditableStep {
  type: string;
  selector: string;
  value?: string;
  url?: string;
  text_snapshot?: string;
  is_param?: boolean;
  param_name?: string;
}

function RecordPanel() {
  const [recording, setRecording] = useState(false);
  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [savedSkills, setSavedSkills] = useState<Array<{ id: string; name: string; description: string }>>([]);

  async function refreshSkills() {
    try {
      const r = await control.call<{ skills: Array<{ id: string; name: string; description: string }> }>(
        "skills/list",
        {},
      );
      setSavedSkills(r.skills);
    } catch {}
  }

  useEffect(() => {
    void refreshSkills();
  }, []);

  async function start() {
    setErr(null);
    setSaved(null);
    try {
      await control.call("tools/call", { name: "record_start", args: {} });
      setRecording(true);
      setSteps([]);
    } catch (e) {
      setErr((e as { message?: string }).message ?? String(e));
    }
  }

  async function stop() {
    try {
      const r = await control.call<{ events: RecordedEv[] }>("tools/call", {
        name: "record_stop",
        args: {},
      });
      setSteps(
        r.events.map((ev) => ({
          type: ev.type,
          selector: ev.selector,
          value: ev.value,
          url: ev.url,
          text_snapshot: ev.text_snapshot,
        })),
      );
      setRecording(false);
    } catch (e) {
      setErr((e as { message?: string }).message ?? String(e));
    }
  }

  function setStep(i: number, patch: Partial<EditableStep>) {
    setSteps((arr) => arr.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  }

  function deleteStep(i: number) {
    setSteps((arr) => arr.filter((_, idx) => idx !== i));
  }

  function toggleParam(i: number) {
    const s = steps[i];
    if (!s) return;
    if (s.is_param) {
      setStep(i, { is_param: false, param_name: undefined });
    } else {
      const fallback = `param_${i + 1}`;
      setStep(i, { is_param: true, param_name: fallback });
    }
  }

  async function save() {
    setErr(null);
    setSaved(null);
    if (!name.trim() || !/^[a-z][a-z0-9_]*$/.test(name)) {
      setErr("Name phải snake_case (vd: order_grab)");
      return;
    }

    // Convert editable steps → skill steps; collect params.
    const params: Array<{ name: string; type: "string"; required: boolean; default?: string }> = [];
    const skillSteps = steps.map((s) => {
      const args: Record<string, unknown> = {};
      if (s.type === "navigate" && s.url) {
        if (s.is_param && s.param_name) {
          params.push({
            name: s.param_name,
            type: "string",
            required: true,
            default: s.url,
          });
          args.url = `{{${s.param_name}}}`;
        } else {
          args.url = s.url;
        }
      } else if (s.type === "click") {
        args.target = { selector: s.selector };
      } else if (s.type === "input") {
        args.target = { selector: s.selector };
        if (s.is_param && s.param_name) {
          params.push({
            name: s.param_name,
            type: "string",
            required: true,
            default: s.value ?? "",
          });
          args.text = `{{${s.param_name}}}`;
        } else {
          args.text = s.value ?? "";
        }
        args.clear = true;
      } else if (s.type === "keydown") {
        args.target = { selector: s.selector };
        args.text = "";
        args.submit = true;
      }
      const stepType =
        s.type === "input" || s.type === "keydown" ? "type" : s.type === "click" ? "click" : "navigate";
      return { type: stepType, args, note: s.text_snapshot };
    });

    try {
      const result = await control.call<{ saved: true; skill: { id: string; name: string } }>(
        "skills/save",
        {
          skill: {
            name,
            description: description || `Recorded skill ${name}`,
            params,
            steps: skillSteps,
          },
        },
      );
      setSaved(`✓ Saved ${result.skill.id}. Tool: skill_${result.skill.name}`);
      setSteps([]);
      setName("");
      setDescription("");
      void refreshSkills();
    } catch (e) {
      setErr((e as { message?: string }).message ?? String(e));
    }
  }

  async function deleteSkill(id: string) {
    if (!confirm(`Delete ${id}?`)) return;
    try {
      await control.call("skills/delete", { id });
      void refreshSkills();
    } catch (e) {
      setErr((e as { message?: string }).message ?? String(e));
    }
  }

  return (
    <div style={{ padding: 10, overflowY: "auto" }}>
      <div className="card">
        <h3>Record</h3>
        <p className="muted" style={{ margin: "0 0 8px" }}>
          {recording
            ? "Đang record tab active. Thao tác bình thường, sau đó bấm Stop."
            : "Click/input/Enter sẽ được capture. Password tự skip."}
        </p>
        {recording ? (
          <button className="primary" onClick={stop}>
            Stop recording
          </button>
        ) : (
          <button className="primary" onClick={start}>
            Start recording (active tab)
          </button>
        )}
        {err && <pre className="err">{err}</pre>}
        {saved && <div className="muted" style={{ marginTop: 6 }}>{saved}</div>}
      </div>

      {steps.length > 0 && (
        <div className="card">
          <h3>Steps ({steps.length})</h3>
          <div className="steps">
            {steps.map((s, i) => (
              <div key={i} className="step">
                <div className="step-head">
                  <span className="step-num">{i + 1}.</span>
                  <span className="step-type">{s.type}</span>
                  <button className="step-del" onClick={() => deleteStep(i)}>
                    ×
                  </button>
                </div>
                <div className="step-body">
                  <code className="muted">{s.selector || s.url || ""}</code>
                  {s.text_snapshot && (
                    <span className="muted"> — {s.text_snapshot.slice(0, 40)}</span>
                  )}
                </div>
                {(s.type === "input" || s.type === "navigate") && (
                  <>
                    <input
                      value={s.type === "navigate" ? s.url ?? "" : s.value ?? ""}
                      onChange={(e) =>
                        setStep(i, s.type === "navigate" ? { url: e.target.value } : { value: e.target.value })
                      }
                    />
                    <div className="step-row">
                      <label className="ctx-toggle">
                        <input
                          type="checkbox"
                          checked={!!s.is_param}
                          onChange={() => toggleParam(i)}
                        />
                        <span className="muted">Param</span>
                      </label>
                      {s.is_param && (
                        <input
                          value={s.param_name ?? ""}
                          onChange={(e) => setStep(i, { param_name: e.target.value })}
                          placeholder="param_name"
                          style={{ flex: 1, marginLeft: 6 }}
                        />
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="form" style={{ marginTop: 10 }}>
            <label>
              <span className="muted">Skill name (snake_case)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="order_grab" />
            </label>
            <label>
              <span className="muted">Description</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Đặt Grab về địa chỉ"
              />
            </label>
            <button className="primary" onClick={save}>
              Save skill
            </button>
          </div>
        </div>
      )}

      {savedSkills.length > 0 && (
        <div className="card">
          <h3>Saved skills ({savedSkills.length})</h3>
          {savedSkills.map((s) => (
            <div key={s.id} className="skill-item">
              <div>
                <strong>skill_{s.name}</strong>
                <div className="muted" style={{ fontSize: 11 }}>{s.description}</div>
              </div>
              <button onClick={() => deleteSkill(s.id)}>Delete</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Remote panel.

function RemotePanel() {
  const [enabled, setEnabled] = useState(false);
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [allowed, setAllowed] = useState("read_page,list_tabs,screenshot,mark_elements");
  const [denied, setDenied] = useState("execute_js");
  const [approval, setApproval] = useState("click,type,navigate,open_tab,close_tab");
  const [status, setStatus] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setErr(null);
    setStatus(null);
    try {
      const r = await control.call<{ ok: true; connected: boolean }>("remote/config", {
        enabled,
        url: url || null,
        token: token || null,
        tools_allowed: allowed.split(",").map((s) => s.trim()).filter(Boolean),
        tools_denied: denied.split(",").map((s) => s.trim()).filter(Boolean),
        require_user_approval_for: approval.split(",").map((s) => s.trim()).filter(Boolean),
      });
      setStatus(r.connected ? "✓ Connected" : enabled ? "Connecting..." : "Disabled");
    } catch (e) {
      setErr((e as { message?: string }).message ?? String(e));
    }
  }

  return (
    <div style={{ padding: 10, overflowY: "auto" }}>
      <div className="card">
        <h3>Remote trigger</h3>
        <p className="muted" style={{ margin: "0 0 8px" }}>
          Outbound WS đến server bạn host. Server đẩy tool calls xuống browser.
        </p>
        <div className="form">
          <label className="ctx-toggle">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>Enabled</span>
          </label>
          <label>
            <span className="muted">WS URL</span>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="ws://localhost:7777/agent"
            />
          </label>
          <label>
            <span className="muted">Bearer token</span>
            <input value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
          <label>
            <span className="muted">Tools allowed (csv, wildcard *)</span>
            <input value={allowed} onChange={(e) => setAllowed(e.target.value)} />
          </label>
          <label>
            <span className="muted">Tools denied</span>
            <input value={denied} onChange={(e) => setDenied(e.target.value)} />
          </label>
          <label>
            <span className="muted">Need user approval for</span>
            <input value={approval} onChange={(e) => setApproval(e.target.value)} />
          </label>
          <button className="primary" onClick={save}>
            Save & reconnect
          </button>
          {status && <div className="muted">{status}</div>}
          {err && <pre className="err">{err}</pre>}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          Demo server: <code>examples/remote-server/</code>. Khi tool nằm trong allowlist NHƯNG
          cũng nằm trong "Need user approval" → modal popup chờ approve.
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Sessions panel — list previous chats / agent runs, open or delete.

function SessionsPanel({ onOpen }: { onOpen: () => void }) {
  const [sessions, setSessions] = useState<SessionMeta[]>([]);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    try {
      const r = await control.call<{ sessions: SessionMeta[] }>("sessions/list", {});
      setSessions(r.sessions);
    } catch (e) {
      setErr((e as { message?: string }).message ?? String(e));
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function del(id: string) {
    if (!confirm("Delete this session?")) return;
    await control.call("sessions/delete", { id });
    void refresh();
  }

  async function open(s: SessionMeta) {
    // Load and dispatch to the global session opener.
    const data = await control.call<{
      meta: SessionMeta;
      messages: Array<{ role: "user" | "assistant"; content: string; ts: number }>;
    }>("sessions/load", { id: s.id });
    window.dispatchEvent(
      new CustomEvent("ab:open-session", {
        detail: { mode: data.meta.mode, id: data.meta.id, messages: data.messages },
      }),
    );
    onOpen();
  }

  return (
    <div style={{ padding: 10, overflowY: "auto" }}>
      <div className="card">
        <h3>Sessions ({sessions.length})</h3>
        {err && <pre className="err">{err}</pre>}
        {sessions.length === 0 && <p className="muted">Chưa có session nào.</p>}
        {sessions.map((s) => (
          <div key={s.id} className="session-item">
            <div onClick={() => open(s)} className="session-clickable">
              <div className="session-title">{s.title || "(untitled)"}</div>
              <div className="muted" style={{ fontSize: 11 }}>
                {s.mode} · {s.message_count} msgs · {new Date(s.updated_at).toLocaleString()}
                {s.model && <> · {s.model.replace("claude-", "").slice(0, 12)}</>}
              </div>
            </div>
            <button onClick={() => del(s.id)}>×</button>
          </div>
        ))}
        <button onClick={refresh} style={{ marginTop: 6 }}>
          Refresh
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Config panel — bridge + model selection.

const MODEL_OPTIONS = [
  { label: "Haiku 4.5 (cheap/fast)", value: "claude-haiku-4-5-20251001" },
  { label: "Sonnet 4.6 (balanced)", value: "claude-sonnet-4-6" },
  { label: "Opus 4.7 (best)", value: "claude-opus-4-7" },
];

function ConfigPanel({ cfg, onSave }: { cfg: BridgeConfig | null; onSave: (c: BridgeConfig) => void }) {
  const [host, setHost] = useState(cfg?.host ?? "127.0.0.1");
  const [port, setPort] = useState(String(cfg?.port ?? 8421));
  const [token, setToken] = useState(cfg?.token ?? "");
  const [err, setErr] = useState<string | null>(null);

  const [chatModel, setChatModel] = useState("claude-haiku-4-5-20251001");
  const [agentModel, setAgentModel] = useState("claude-opus-4-7");
  const [modelStatus, setModelStatus] = useState<string | null>(null);

  useEffect(() => {
    if (cfg) {
      setHost(cfg.host);
      setPort(String(cfg.port));
      setToken(cfg.token);
    }
  }, [cfg]);

  useEffect(() => {
    if (!control.isConnected()) return;
    control
      .call<{ chat_model: string; agent_model: string }>("models/get", {})
      .then((r) => {
        setChatModel(r.chat_model);
        setAgentModel(r.agent_model);
      })
      .catch(() => {});
  }, []);

  async function saveBridge() {
    setErr(null);
    const p = Number(port);
    if (!Number.isFinite(p) || p <= 0 || p > 65535) {
      setErr("Port không hợp lệ");
      return;
    }
    if (!token.trim()) {
      setErr("Cần token");
      return;
    }
    const next: BridgeConfig = { host: host.trim(), port: p, token: token.trim() };
    await chrome.runtime.sendMessage({ type: "set_config", config: next });
    onSave(next);
    try {
      control.disconnect();
      await control.connect(next);
    } catch (e) {
      setErr(String(e));
    }
  }

  async function saveModels() {
    setModelStatus(null);
    try {
      await control.call("models/set", { chat_model: chatModel, agent_model: agentModel });
      setModelStatus("✓ Saved");
    } catch (e) {
      setModelStatus((e as { message?: string }).message ?? String(e));
    }
  }

  return (
    <div style={{ padding: 10, overflowY: "auto" }}>
      <div className="card">
        <h3>Bridge config</h3>
        <div className="form">
          <label>
            <span className="muted">Host</span>
            <input value={host} onChange={(e) => setHost(e.target.value)} />
          </label>
          <label>
            <span className="muted">Port</span>
            <input value={port} onChange={(e) => setPort(e.target.value)} />
          </label>
          <label>
            <span className="muted">Token</span>
            <input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="paste from `npm run setup`"
            />
          </label>
          <button onClick={saveBridge}>Save & reconnect</button>
          {err && <div className="err">{err}</div>}
        </div>
      </div>

      <div className="card">
        <h3>Models</h3>
        <div className="form">
          <label>
            <span className="muted">Chat (sidebar passive)</span>
            <select value={chatModel} onChange={(e) => setChatModel(e.target.value)}>
              {MODEL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="muted">Agent (tool use)</span>
            <select value={agentModel} onChange={(e) => setAgentModel(e.target.value)}>
              {MODEL_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <button onClick={saveModels}>Save</button>
          {modelStatus && <div className="muted">{modelStatus}</div>}
        </div>
      </div>
    </div>
  );
}
