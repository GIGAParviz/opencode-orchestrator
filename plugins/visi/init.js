const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const embedHtml = require("./embed-html.js");

const SUBAGENT_RETENTION_MS = 5000;
const MAX_TRACKED_SUBAGENTS = 24;
const MAX_MESSAGE_HISTORY = 50;

const FOOTER_ROW = Object.freeze({ align: "center", gap: 6, padY: 2 });
const FOOTER_TEXT = Object.freeze({ size: 11, color: "text-weak" });

function extractChildSessionId(output) {
  if (typeof output !== "string") return null;
  const match = output.match(/sessionID:\s*(ses[A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}

function formatFooterSummary(items) {
  if (!items || items.length === 0) return "";
  if (items.length <= 4) {
    return "Agents: " + items.map((it) => (it.task ? `${it.agent} (${it.task})` : it.agent)).join(" · ");
  }
  const counts = new Map();
  for (const it of items) {
    counts.set(it.agent, (counts.get(it.agent) || 0) + 1);
  }
  const parts = [];
  for (const [agent, count] of counts.entries()) {
    parts.push(count > 1 ? `${agent} ×${count}` : agent);
  }
  return `Agents (${items.length}): ${parts.join(" · ")}`;
}

module.exports = plugin.defineWindow((ctx) => {
  const Embeds = ctx.GetService("Embeds");
  const Sessions = ctx.GetService("Sessions");
  const Server = ctx.GetService("Server");
  const Layout = ctx.GetService("Layout");
  const Theme = ctx.GetService("Theme");
  const changed = ctx.CreateSignal();

  let currentSessionId = null;
  let lastBusy = false;
  let manualExpression = null;
  let pruneTask = null;

  const FEELING_NAMES = [
    "calm", "warm", "curious", "unsure", "delighted",
    "startled", "angry", "deflated", "docile", "disdainful", "neutral",
  ];
  const ACCENT_NAMES = [
    "up-nod", "hard-nod", "soft-nod", "small-beat", "eye-lead",
    "body-lift", "reverse", "gap", "hold", "take",
    "shake", "tilt", "look-away", "glance", "lean-in",
  ];

  // Track running tool parts per session (callId -> toolName) so Visi curls into a ball and shows the active tool
  const runningTools = new Map();
  // Track active and recently finished subagents by child sessionId (or tool callId)
  const trackedSubagents = new Map();
  // Track subagents spawned per assistant messageId for the native `session.message.footer` summary
  const messageSubagents = new Map();

  function createEmbedSlot(mode, title) {
    return { mode, title, id: null, creating: false, ready: false, error: null, lastKey: "" };
  }

  const panelEmbed = createEmbedSlot("panel", "Visi");
  const stripEmbed = createEmbedSlot("strip", "Visi Strip");
  const embedSlots = [panelEmbed, stripEmbed];

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function activeToolName(sessionId) {
    const map = runningTools.get(sessionId);
    if (!map || map.size === 0) return null;
    let last = null;
    for (const name of map.values()) last = name;
    return last || "tool";
  }

  function activeManualExpression() {
    if (!manualExpression) return null;
    if (manualExpression.expiresAt && Date.now() >= manualExpression.expiresAt) {
      manualExpression = null;
      return null;
    }
    return manualExpression;
  }

  function recordMessageSubagent(messageId, key, agent, taskDesc) {
    if (!messageId || !key) return;
    let list = messageSubagents.get(messageId);
    if (!list) {
      list = [];
      messageSubagents.set(messageId, list);
      if (messageSubagents.size > MAX_MESSAGE_HISTORY) {
        const oldestKey = messageSubagents.keys().next().value;
        if (oldestKey !== undefined) messageSubagents.delete(oldestKey);
      }
    }
    const existing = list.find((it) => it.key === key);
    if (existing) {
      if (agent) existing.agent = agent;
      if (taskDesc && !existing.task) existing.task = taskDesc;
    } else {
      list.push({ key, agent: agent || "lightweight", task: taskDesc || "" });
    }
  }

  function schedulePrune() {
    if (pruneTask) return;
    const now = Date.now();
    let minWaitMs = Infinity;
    for (const entry of trackedSubagents.values()) {
      if (!entry.busy && entry.finishedAt) {
        const remaining = SUBAGENT_RETENTION_MS - (now - entry.finishedAt);
        if (remaining < minWaitMs) minWaitMs = remaining;
      }
    }
    if (!Number.isFinite(minWaitMs)) return;
    const delaySec = Math.max(0.1, minWaitMs / 1000 + 0.15);
    pruneTask = task.delay(delaySec, () => {
      pruneTask = null;
      const t = Date.now();
      let removed = false;
      let hasMore = false;
      for (const [id, entry] of trackedSubagents.entries()) {
        if (!entry.busy && entry.finishedAt) {
          if (t - entry.finishedAt >= SUBAGENT_RETENTION_MS) {
            trackedSubagents.delete(id);
            removed = true;
          } else {
            hasMore = true;
          }
        }
      }
      if (removed) {
        pushState(false);
        changed.Fire();
      }
      if (hasMore) schedulePrune();
    });
  }

  function upsertSubagent(id, patch) {
    if (!id) return;
    const prev = trackedSubagents.get(id) || {
      id,
      parentId: null,
      agent: "lightweight",
      task: "",
      busy: true,
      status: "busy",
      detail: "Thinking",
      finishedAt: null,
    };
    const next = Object.assign({}, prev, patch, { id });
    if (!next.task && prev.task) next.task = prev.task;
    if (next.busy) {
      next.finishedAt = null;
    } else if (!next.finishedAt) {
      next.finishedAt = Date.now();
      schedulePrune();
    }
    trackedSubagents.set(id, next);
  }

  function syncSubagentsFromSessions(rootId) {
    if (!rootId) return;
    const all = Sessions.List({ server: "*" }) || Sessions.List() || [];
    for (const s of all) {
      if (!s || s.parentId !== rootId) continue;
      const isBusy = Boolean(s.busy || s.status === "busy");
      const prev = trackedSubagents.get(s.id);
      if (isBusy || prev) {
        upsertSubagent(s.id, {
          parentId: rootId,
          agent: s.agent || (prev ? prev.agent : "lightweight"),
          task: (prev && prev.task) || s.title || "",
          busy: isBusy,
          status: s.status || (isBusy ? "busy" : "idle"),
        });
      }
    }
  }

  function collectSubagents(rootId) {
    if (!rootId) return [];
    syncSubagentsFromSessions(rootId);
    const now = Date.now();
    const list = [];

    for (const [id, entry] of trackedSubagents.entries()) {
      if (entry.parentId && entry.parentId !== rootId) continue;
      if (!entry.busy && entry.finishedAt && now - entry.finishedAt >= SUBAGENT_RETENTION_MS) {
        trackedSubagents.delete(id);
        continue;
      }

      let activity = "idle";
      let feeling = null;
      let hold;
      let detail = "Idle";

      if (entry.status === "error") {
        activity = "idle";
        feeling = "unsure";
        hold = 4;
        detail = "Error";
      } else if (entry.busy) {
        const tool = activeToolName(id);
        if (tool) {
          activity = "working";
          detail = `Running ${tool}`;
        } else {
          activity = "thinking";
          feeling = "curious";
          detail = "Thinking";
        }
      } else {
        activity = "idle";
        feeling = "delighted";
        hold = 3;
        detail = "Done";
      }

      list.push({
        id,
        agent: entry.agent || "lightweight",
        task: entry.task || "",
        activity,
        feeling,
        hold,
        detail,
      });
    }

    return list.slice(0, MAX_TRACKED_SUBAGENTS);
  }

  function shouldShowStrip(sessionId) {
    if (activeManualExpression()) return true;
    const root = (sessionId ? Sessions.Get(sessionId) : null) || Sessions.Routed();
    if (!root) return false;
    const status = root.status;
    if (
      root.busy ||
      status === "busy" ||
      status === "waiting-permission" ||
      status === "waiting-question" ||
      status === "error"
    ) {
      return true;
    }
    return collectSubagents(root.id).length > 0;
  }

  function buildPayload(sessionId) {
    const root = (sessionId ? Sessions.Get(sessionId) : null) || Sessions.Routed();
    const dark = Theme.IsDark();
    const manual = activeManualExpression();
    if (!root) {
      lastBusy = false;
      const base = { agent: "orchestrator", activity: "idle", feeling: null, detail: "Idle", dark, subagents: [] };
      return manual ? Object.assign(base, { feeling: manual.feeling, hold: manual.hold }) : base;
    }

    const agent = root.agent || "orchestrator";
    const status = root.status;
    const busy = Boolean(root.busy || status === "busy");
    const wasBusy = lastBusy;
    lastBusy = busy;

    const subagents = collectSubagents(root.id);
    const anySubBusy = subagents.some((s) => s.activity === "thinking" || s.activity === "working");

    let payload;
    if (status === "waiting-permission" || status === "waiting-question") {
      payload = {
        agent,
        activity: "listening",
        feeling: "curious",
        accent: "tilt",
        detail: status === "waiting-permission" ? "Needs approval" : "Waiting for you",
        dark,
        subagents,
      };
    } else if (status === "error") {
      payload = { agent, activity: "idle", feeling: "unsure", hold: 4, detail: "Error", dark, subagents };
    } else if (busy) {
      const tool = activeToolName(root.id);
      if (tool) {
        payload = { agent, activity: "working", detail: `Running ${tool}`, dark, subagents };
      } else {
        payload = { agent, activity: "thinking", feeling: "curious", detail: "Thinking", dark, subagents };
      }
    } else if (anySubBusy) {
      payload = { agent, activity: "listening", feeling: "curious", detail: "Coordinating", dark, subagents };
    } else if (wasBusy) {
      payload = { agent, activity: "idle", feeling: "delighted", hold: 2.5, detail: "Done", dark, subagents };
    } else {
      payload = { agent, activity: "idle", feeling: null, detail: "Idle", dark, subagents };
    }

    if (manual) {
      payload.feeling = manual.feeling;
      if (manual.hold !== undefined) payload.hold = manual.hold;
      if (manual.accent) {
        payload.accent = manual.accent;
        manual.accent = undefined;
      }
    }
    return payload;
  }

  function pushSlot(slot, basePayload, force) {
    if (!slot.id || !slot.ready) return;
    const payload = Object.assign({ mode: slot.mode }, basePayload);
    const key = JSON.stringify(payload);
    if (!force && key === slot.lastKey) return;
    slot.lastKey = key;
    Embeds.PostMessage(slot.id, payload);
  }

  function pushState(force) {
    const anyReady = embedSlots.some((s) => s.id && s.ready);
    if (!anyReady) return;
    const basePayload = buildPayload(currentSessionId);
    for (const slot of embedSlots) {
      pushSlot(slot, basePayload, force);
    }
  }

  function ensureEmbed(slot) {
    if (slot.id || slot.creating || slot.error) return;
    if (!Embeds.Available()) {
      slot.error = "Embedded web views are unavailable in this OpenCode Desktop build.";
      changed.Fire();
      return;
    }

    slot.creating = true;
    task.spawn(async () => {
      try {
        const id = await Embeds.CreateAsync({
          html: embedHtml,
          title: slot.title,
          backgroundColor: Theme.IsDark()
            ? (slot.mode === "strip" ? "#13161f" : "#0f1117")
            : (slot.mode === "strip" ? "#f1f3f8" : "#f6f7fb"),
        });
        slot.id = id;
        slot.ready = false;
      } catch (err) {
        slot.error = err && err.message ? String(err.message) : "Failed to create Visi view.";
      } finally {
        slot.creating = false;
        changed.Fire();
      }
    });
  }

  Embeds.Message.Connect((id, payload) => {
    const slot = embedSlots.find((s) => s.id === id);
    if (!slot || !payload) return;
    if (payload.type === "ready") {
      slot.ready = true;
      pushSlot(slot, buildPayload(currentSessionId), true);
    } else if (payload.type === "toggle-panel") {
      Layout.TogglePanel("face");
    }
  });

  Embeds.Changed.Connect((id) => {
    const slot = embedSlots.find((s) => s.id === id);
    if (!slot) return;
    const st = Embeds.State(id);
    if (st && st.status === "closed") {
      slot.id = null;
      slot.ready = false;
      slot.lastKey = "";
      changed.Fire();
    } else if (st && st.status === "ready" && !slot.ready) {
      slot.ready = true;
      pushSlot(slot, buildPayload(currentSessionId), true);
    }
  });

  Sessions.RoutedChanged.Connect((session) => {
    currentSessionId = session ? session.id : null;
    pushState(false);
    changed.Fire();
  });

  Sessions.Changed.Connect((session) => {
    if (!session) return;
    const isBusy = Boolean(session.busy || session.status === "busy");
    if (!isBusy && runningTools.has(session.id)) {
      runningTools.delete(session.id);
    }
    if (session.parentId) {
      upsertSubagent(session.id, {
        parentId: session.parentId,
        agent: session.agent || undefined,
        busy: isBusy,
        status: session.status || (isBusy ? "busy" : "idle"),
      });
    } else if (trackedSubagents.has(session.id)) {
      upsertSubagent(session.id, {
        agent: session.agent || undefined,
        busy: isBusy,
        status: session.status || (isBusy ? "busy" : "idle"),
      });
    }
    pushState(false);
    changed.Fire();
  });

  Theme.Changed.Connect(() => {
    pushState(true);
    changed.Fire();
  });

  Server.OnEvent("session.", { allServers: true }).Connect((event) => {
    const data = event && event.data;
    if (!data || typeof data !== "object") return;
    const info = data.info || data.session || data;
    const sid = info.id || data.sessionID || data.sessionId;
    const parentId = info.parentID || info.parentId || data.parentID || data.parentId;

    if (!sid) return;
    if (parentId || trackedSubagents.has(sid)) {
      const statusObj = data.status;
      const statusType = typeof statusObj === "string"
        ? statusObj
        : (statusObj && typeof statusObj.type === "string" ? statusObj.type : undefined);
      const isIdleEvent = event.type === "session.idle" || statusType === "idle" ||
        event.type === "session.execution.succeeded" || event.type === "session.execution.failed";
      const isError = statusType === "error" || event.type === "session.execution.failed";
      const isBusy = isIdleEvent ? false : (statusType === "busy" ? true : undefined);

      const patch = {};
      if (parentId) patch.parentId = parentId;
      if (info.agent) patch.agent = info.agent;
      if (isBusy !== undefined) patch.busy = isBusy;
      if (isError) patch.status = "error";
      else if (statusType) patch.status = statusType;

      upsertSubagent(sid, patch);
      if (isBusy === false) runningTools.delete(sid);
      pushState(false);
      changed.Fire();
    }
  });

  Server.OnEvent("message.part.updated", { allServers: true }).Connect((event) => {
    const part = event && event.data && (event.data.part || event.data);
    if (!part || part.type !== "tool") return;
    const sid = part.sessionID || part.sessionId;
    const msgId = part.messageID || part.messageId;
    const callId = part.callID || part.id;
    const toolName = part.tool || part.name;
    const st = part.state && part.state.status;

    // Detect subagent spawns directly from the parent's `subagent` tool call
    if (toolName === "subagent") {
      const input = (part.state && part.state.input) || {};
      const meta = (part.state && part.state.metadata) || {};
      const childSid =
        meta.sessionId || meta.sessionID || extractChildSessionId(part.state && part.state.output);
      const subKey = childSid || callId;
      if (subKey) {
        if (childSid && callId && childSid !== callId && trackedSubagents.has(callId)) {
          const prev = trackedSubagents.get(callId);
          trackedSubagents.delete(callId);
          trackedSubagents.set(childSid, Object.assign({}, prev, { id: childSid }));
        }
        const agentName = typeof input.agent === "string" && input.agent ? input.agent : "lightweight";
        const taskDesc = typeof input.description === "string" ? input.description : "";
        const existing = trackedSubagents.get(subKey);
        const alreadyDone = Boolean(existing && !existing.busy);
        const isError = st === "error";
        const isPendingOrRunning = st === "running" || st === "pending";
        // Avoid leaving callId-only entries stuck busy if no child sessionId was extracted on completion
        const nextBusy = isError ? false : alreadyDone ? false : (Boolean(childSid) || isPendingOrRunning);
        upsertSubagent(subKey, {
          parentId: sid || currentSessionId,
          agent: agentName,
          task: taskDesc,
          busy: nextBusy,
          status: isError ? "error" : (nextBusy ? "busy" : "idle"),
        });
        if (msgId) {
          recordMessageSubagent(msgId, callId || subKey, agentName, taskDesc);
        }
        pushState(false);
        changed.Fire();
      }
      return;
    }

    if (!sid || !callId) return;
    let map = runningTools.get(sid);
    if (!map) {
      map = new Map();
      runningTools.set(sid, map);
    }

    if (st === "running" || st === "pending") {
      map.set(callId, toolName || "tool");
    } else {
      map.delete(callId);
    }
    pushState(false);
  });

  ctx.AddMcpTool({
    name: "express",
    description:
      "Show an expression on the Visi agent face. Provide either a named feeling (" +
      FEELING_NAMES.join(", ") +
      ") or PAD coordinates (pleasure, arousal, dominance from -1 to 1), plus optional hold (0.3-60s) and gesture.",
    inputSchema: {
      type: "object",
      properties: {
        feeling: { type: "string", enum: FEELING_NAMES, description: "Named feeling to display." },
        pleasure: { type: "number", minimum: -1, maximum: 1, description: "How pleasant the feeling is (-1 to 1)." },
        arousal: { type: "number", minimum: -1, maximum: 1, description: "How alert or excited it is (-1 to 1)." },
        dominance: { type: "number", minimum: -1, maximum: 1, description: "How in control it is (-1 to 1)." },
        hold: { type: "number", minimum: 0.3, maximum: 60, description: "Seconds to hold before returning to resting mood." },
        gesture: { type: "string", enum: ACCENT_NAMES, description: "Optional gesture accent." },
      },
      additionalProperties: false,
    },
    call: (args, callCtx) => {
      const input = args && typeof args === "object" ? args : {};
      let feeling = null;
      let summary = "resting mood";

      if (typeof input.feeling === "string" && FEELING_NAMES.includes(input.feeling)) {
        feeling = input.feeling;
        summary = input.feeling;
      } else if (
        typeof input.pleasure === "number" &&
        typeof input.arousal === "number" &&
        typeof input.dominance === "number"
      ) {
        const p = clamp(input.pleasure, -1, 1);
        const a = clamp(input.arousal, -1, 1);
        const d = clamp(input.dominance, -1, 1);
        feeling = { pleasure: p, arousal: a, dominance: d };
        summary = `pleasure ${p.toFixed(2)}, arousal ${a.toFixed(2)}, dominance ${d.toFixed(2)}`;
      } else {
        throw new Error("Provide either a valid feeling name or pleasure, arousal, and dominance numbers.");
      }

      const hold = typeof input.hold === "number" ? clamp(input.hold, 0.3, 60) : 6;
      const accent = typeof input.gesture === "string" && ACCENT_NAMES.includes(input.gesture)
        ? input.gesture
        : undefined;

      manualExpression = {
        feeling,
        hold,
        accent,
        expiresAt: Date.now() + hold * 1000,
      };
      task.delay(hold + 0.15, () => {
        if (!activeManualExpression()) {
          pushState(false);
          changed.Fire();
        }
      });
      if (callCtx && callCtx.targetSessionId) {
        currentSessionId = callCtx.targetSessionId;
      }
      pushState(true);
      changed.Fire();
      return `Showing ${summary}${accent ? ` with ${accent}` : ""} for ${hold}s.`;
    },
  });

  ctx.AddCommand({
    id: "toggle",
    title: "Visi: Toggle agent face panel",
    slash: { name: "visi" },
    run: () => Layout.TogglePanel("face"),
  });

  ctx.AddTitlebarItem({
    id: "toggle",
    alwaysInTitlebar: true,
    show: () => {
      const panelState = Layout.PanelState("face");
      return {
        icon: "visi",
        label: "Visi",
        pressed: Boolean(panelState && panelState.open),
      };
    },
    run: () => Layout.TogglePanel("face"),
  });

  // Minimal live strip right above the chat composer; auto-hides when idle
  ctx.AddSlot({
    id: "composer-strip",
    at: "composer.before",
    order: 10,
    render: (view, props) => {
      if (props.draft) return null;
      if (props.sessionId) currentSessionId = props.sessionId;
      const visible = shouldShowStrip(props.sessionId);
      const version = changed.Version();
      if (!visible) return null;

      ensureEmbed(stripEmbed);
      return view.Memo(
        "visi-strip",
        `${stripEmbed.id || "none"}:${stripEmbed.error || ""}:${version}`,
        () => {
          if (stripEmbed.error || !stripEmbed.id) return null;
          return ui.embed({
            embed: stripEmbed.id,
            w: "full",
            h: 64,
            radius: 10,
            label: "Visi live agent strip",
          });
        },
      );
    },
  });

  // Subtle native summary under each assistant turn that dispatched subagents
  ctx.AddSlot({
    id: "turn-summary",
    at: "session.message.footer",
    order: 20,
    render: (view, props) => {
      const version = changed.Version();
      const items = props.messageId ? messageSubagents.get(props.messageId) : null;
      if (!items || items.length === 0) return null;
      const summary = formatFooterSummary(items);
      return view.Memo(
        `visi-footer-${props.messageId}`,
        `${summary}:${version}`,
        () => ui.row(FOOTER_ROW, [ui.text(summary, FOOTER_TEXT)]),
      );
    },
  });

  ctx.AddPanel({
    id: "face",
    title: "Visi",
    description: "Live animated face for the active agent and subagents",
    icon: "visi",
    width: 320,
    onFocus: (props) => {
      currentSessionId = props.sessionId;
      ensureEmbed(panelEmbed);
      pushState(true);
    },
    render: (view, props) => {
      currentSessionId = props.sessionId;
      ensureEmbed(panelEmbed);
      return view.Memo(
        "visi-panel",
        `${panelEmbed.id || "none"}:${panelEmbed.error || ""}:${changed.Version()}`,
        () => {
          if (panelEmbed.error) {
            return ui.col({ w: "full", h: "full", pad: 16, align: "center", justify: "center" }, [
              ui.text(panelEmbed.error, { size: 12, color: "text-weak" }),
            ]);
          }
          if (!panelEmbed.id) {
            return ui.col({ w: "full", h: "full", pad: 16, align: "center", justify: "center" }, [
              ui.text("Loading Visi...", { size: 12, color: "text-weak" }),
            ]);
          }
          return ui.embed({
            embed: panelEmbed.id,
            w: "full",
            h: "full",
            label: "Visi agent avatar",
          });
        },
      );
    },
  });
});
