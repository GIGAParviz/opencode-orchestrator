import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Visi, createVisi } from "visi-react";

const PROFILES = {
  orchestrator: { figure: "visitor", tint: "#60a5fa", restingMood: "calm", label: "Orchestrator" },
  frontend: { figure: "sprout", tint: "#f472b6", restingMood: "warm", label: "Frontend" },
  backend: { figure: "sentinel", tint: "#34d399", restingMood: "calm", label: "Backend" },
  reviewer: { figure: "warden", tint: "#fbbf24", restingMood: "curious", label: "Reviewer" },
  planner: { figure: "lantern", tint: "#a78bfa", restingMood: "curious", label: "Planner" },
  explorer: { figure: "visitor", head: "pebble", tint: "#38bdf8", restingMood: "curious", label: "Explorer" },
  tester: { figure: "keeper", tint: "#2dd4bf", restingMood: "calm", label: "Tester" },
  "advanced-developer": { figure: "flame", tint: "#fb923c", restingMood: "curious", label: "Advanced Dev" },
  architect: { figure: "warden", head: "dome", body: "mountain", tint: "#c084fc", restingMood: "calm", label: "Architect" },
  lightweight: { figure: "sprout", head: "small", tint: "#94a3b8", restingMood: "docile", label: "Lightweight" },
  build: { figure: "sentinel", tint: "#38bdf8", restingMood: "neutral", label: "Build" },
  plan: { figure: "lantern", tint: "#a78bfa", restingMood: "curious", label: "Plan" },
};

const DEFAULT_PROFILE = { figure: "visitor", tint: "#60a5fa", restingMood: "neutral", label: "Agent" };
// Cap live WebGL subagent canvases so browsers never exhaust WebGL contexts
const MAX_WEBGL_SUBAGENTS = 6;
const MAX_STRIP_FACES = 5;

function getProfile(agent) {
  if (agent && Object.prototype.hasOwnProperty.call(PROFILES, agent)) {
    return PROFILES[agent];
  }
  return { ...DEFAULT_PROFILE, label: agent || "Agent" };
}

function makeVisi(profile, followPointer) {
  const opts = {
    figure: profile.figure,
    restingMood: profile.restingMood,
    followPointer,
    colours: profile.tint ? { tint: profile.tint } : undefined,
  };
  if (profile.head) opts.head = profile.head;
  if (profile.body) opts.body = profile.body;
  return createVisi(opts);
}

function applyActivity(visi, activity) {
  switch (activity) {
    case "listening":
      visi.listen();
      break;
    case "thinking":
      visi.think();
      break;
    case "speaking":
      visi.speak();
      break;
    case "working":
      visi.work();
      break;
    default:
      visi.idle();
      break;
  }
}

// Only call visi methods when values actually change so ongoing animations never reset mid-flight
function syncStore(entry, item) {
  const nextActivity = item.activity || "idle";
  if (entry.lastActivity !== nextActivity) {
    entry.lastActivity = nextActivity;
    applyActivity(entry.visi, nextActivity);
  }

  const feelingKey = item.feeling === undefined ? "__undef__" : JSON.stringify([item.feeling, item.hold ?? null]);
  if (item.feeling !== undefined && entry.lastFeelingKey !== feelingKey) {
    entry.lastFeelingKey = feelingKey;
    const feelOpts = typeof item.hold === "number" ? { hold: item.hold } : undefined;
    entry.visi.feel(item.feeling, feelOpts);
  }

  if (typeof item.accent === "string" && entry.lastAccent !== item.accent) {
    entry.lastAccent = item.accent;
    try {
      entry.visi.accent(item.accent);
    } catch (_) {
      // Ignore accents not valid in the current activity
    }
  } else if (!item.accent) {
    entry.lastAccent = null;
  }
}

function FlowConnectors({ subagents, dark }) {
  const count = subagents.length;
  if (count === 0) return null;
  const width = 280;
  const height = 40;
  const startX = width / 2;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ display: "block", overflow: "visible", flexShrink: 0 }}
    >
      {subagents.map((sub, idx) => {
        const profile = getProfile(sub.agent);
        const active = sub.activity === "thinking" || sub.activity === "working";
        const isError = sub.detail === "Error";
        const endX = count === 1 ? width / 2 : 34 + (idx * (width - 68)) / (count - 1);
        const color = isError
          ? "#f87171"
          : active
            ? profile.tint || "#60a5fa"
            : dark
              ? "rgba(255,255,255,0.25)"
              : "rgba(0,0,0,0.22)";
        const d = `M ${startX} 2 C ${startX} ${height * 0.55}, ${endX} ${height * 0.45}, ${endX} ${height - 2}`;

        return (
          <g key={sub.id}>
            <path d={d} fill="none" stroke={color} strokeOpacity={active ? 0.35 : 0.6} strokeWidth={2} />
            {active ? (
              <path
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={2.5}
                strokeDasharray="6 6"
                strokeLinecap="round"
                style={{ animation: "visiFlow 0.9s linear infinite" }}
              />
            ) : null}
            <circle cx={endX} cy={height - 2} r={3} fill={color} />
          </g>
        );
      })}
      <circle cx={startX} cy={2} r={3} fill={dark ? "#93c5fd" : "#3b82f6"} />
    </svg>
  );
}

function StripAgentTile({ item, visi, dark }) {
  const profile = getProfile(item.agent);
  const active = item.activity === "thinking" || item.activity === "working";
  const isError = item.detail === "Error";
  const color = isError ? "#f87171" : profile.tint || "#60a5fa";
  const bg = dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)";
  const border = active ? `${color}88` : dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)";
  const fg = dark ? "#e5e7eb" : "#111827";
  const muted = dark ? "#9ca3af" : "#6b7280";
  const status = item.detail || item.activity || "Working";
  const summary = item.task ? `${status} · ${item.task}` : status;

  return (
    <div
      title={`${profile.label}: ${summary}`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "4px 10px 4px 6px",
        borderRadius: 10,
        background: bg,
        border: `1px solid ${border}`,
        flex: "1 1 0",
        minWidth: 0,
        height: 48,
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      <div style={{ width: 38, height: 38, flexShrink: 0 }}>
        {visi ? <Visi visi={visi} framing="face" /> : null}
      </div>
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, gap: 2 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: color,
              flexShrink: 0,
              boxShadow: active ? `0 0 6px ${color}` : "none",
              animation: active ? "visiPulse 1.4s ease-in-out infinite" : "none",
            }}
          />
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: fg,
              lineHeight: 1.2,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {profile.label}
          </span>
        </div>
        <span
          style={{
            fontSize: 10,
            color: active ? color : muted,
            lineHeight: 1.2,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {summary}
        </span>
      </div>
    </div>
  );
}

function SubagentPill({ item, dark }) {
  const profile = getProfile(item.agent);
  const active = item.activity === "thinking" || item.activity === "working";
  const isError = item.detail === "Error";
  const color = isError ? "#f87171" : profile.tint || "#60a5fa";
  const bg = dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)";
  const border = active ? `${color}88` : dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)";
  const muted = dark ? "#9ca3af" : "#6b7280";

  return (
    <div
      title={item.task ? `${profile.label}: ${item.task} (${item.detail || item.activity})` : `${profile.label} (${item.detail || item.activity})`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 9px",
        borderRadius: 999,
        background: bg,
        border: `1px solid ${border}`,
        maxWidth: 165,
        flexShrink: 0,
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: color,
          flexShrink: 0,
          boxShadow: active ? `0 0 8px ${color}` : "none",
          animation: active ? "visiPulse 1.4s ease-in-out infinite" : "none",
        }}
      />
      <span style={{ fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" }}>{profile.label}</span>
      <span
        style={{
          fontSize: 10,
          color: active ? color : muted,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {item.task || item.detail || item.activity}
      </span>
    </div>
  );
}

const SubagentCard = React.forwardRef(function SubagentCard({ item, visi, dark }, ref) {
  const profile = getProfile(item.agent);
  const active = item.activity === "thinking" || item.activity === "working";
  const isError = item.detail === "Error";
  const cardBg = dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)";
  const border = active
    ? `${profile.tint || "#60a5fa"}88`
    : isError
      ? "#f8717188"
      : dark
        ? "rgba(255,255,255,0.10)"
        : "rgba(0,0,0,0.08)";
  const muted = dark ? "#9ca3af" : "#6b7280";

  return (
    <div
      ref={ref}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "8px 10px",
        borderRadius: 12,
        background: cardBg,
        border: `1px solid ${border}`,
        width: 122,
        boxSizing: "border-box",
      }}
    >
      <div style={{ width: 64, height: 64, flexShrink: 0 }}>
        <Visi visi={visi} framing="face" />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 4, fontSize: 11, fontWeight: 600 }}>
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: isError ? "#f87171" : profile.tint || "#60a5fa",
            flexShrink: 0,
            boxShadow: active ? `0 0 8px ${profile.tint || "#60a5fa"}` : "none",
          }}
        />
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 88 }}>
          {profile.label}
        </span>
      </div>
      {item.task ? (
        <div
          title={item.task}
          style={{
            fontSize: 10,
            color: dark ? "#d1d5db" : "#374151",
            marginTop: 3,
            textAlign: "center",
            lineHeight: 1.25,
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
            width: "100%",
          }}
        >
          {item.task}
        </div>
      ) : null}
      <div
        style={{
          fontSize: 10,
          color: active ? profile.tint || "#60a5fa" : muted,
          marginTop: 4,
          padding: "1px 7px",
          borderRadius: 999,
          background: dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          maxWidth: 102,
        }}
      >
        {item.detail || item.activity || "Working"}
      </div>
    </div>
  );
});

function StripView({ state, mainVisi, subStores }) {
  const profile = getProfile(state.agent);
  const bg = state.dark ? "#13161f" : "#f1f3f8";
  const fg = state.dark ? "#e5e7eb" : "#111827";
  const muted = state.dark ? "#9ca3af" : "#6b7280";
  const border = state.dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.08)";
  const activeCount = state.subagents.filter((s) => s.activity === "thinking" || s.activity === "working").length;
  const visibleSubs = state.subagents.slice(0, MAX_STRIP_FACES);
  const overflow = state.subagents.length - visibleSubs.length;

  function openPanel() {
    if (window.opencode && typeof window.opencode.postMessage === "function") {
      window.opencode.postMessage({ type: "toggle-panel" });
    }
  }

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "0 10px",
        boxSizing: "border-box",
        background: bg,
        color: fg,
        border: `1px solid ${border}`,
        borderRadius: 10,
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        overflow: "hidden",
        userSelect: "none",
      }}
    >
      <style>{`
        @keyframes visiFlow { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
        @keyframes visiPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
      `}</style>

      <div style={{ width: 46, height: 46, flexShrink: 0 }}>
        <Visi visi={mainVisi} framing="face" />
      </div>

      <div style={{ display: "flex", flexDirection: "column", minWidth: 82, flexShrink: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.2 }}>{profile.label}</span>
        <span style={{ fontSize: 10, color: muted, lineHeight: 1.3, whiteSpace: "nowrap" }}>
          {state.detail}
        </span>
      </div>

      {visibleSubs.length > 0 ? (
        <>
          <svg width="28" height="14" viewBox="0 0 28 14" style={{ flexShrink: 0 }}>
            <path
              d="M 2 7 L 22 7"
              fill="none"
              stroke={activeCount > 0 ? profile.tint || "#60a5fa" : muted}
              strokeWidth="2"
              strokeDasharray={activeCount > 0 ? "4 4" : undefined}
              strokeLinecap="round"
              style={activeCount > 0 ? { animation: "visiFlow 0.8s linear infinite" } : undefined}
            />
            <path
              d="M 18 3 L 24 7 L 18 11"
              fill="none"
              stroke={activeCount > 0 ? profile.tint || "#60a5fa" : muted}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
            }}
          >
            {visibleSubs.map((sub) => {
              const entry = subStores.get(sub.id);
              return (
                <StripAgentTile
                  key={sub.id}
                  item={sub}
                  visi={entry ? entry.visi : null}
                  dark={state.dark}
                />
              );
            })}
            {overflow > 0 ? (
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: muted,
                  padding: "4px 8px",
                  borderRadius: 999,
                  background: state.dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)",
                  flexShrink: 0,
                }}
              >
                +{overflow}
              </span>
            ) : null}
          </div>
        </>
      ) : (
        <div style={{ flex: 1 }} />
      )}

      <button
        type="button"
        onClick={openPanel}
        title="Toggle full Visi panel"
        style={{
          border: `1px solid ${border}`,
          background: state.dark ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.04)",
          color: muted,
          borderRadius: 7,
          padding: "4px 8px",
          fontSize: 10,
          cursor: "pointer",
          flexShrink: 0,
        }}
      >
        Panel
      </button>
    </div>
  );
}

function App() {
  const mainStoreRef = useRef(null);
  if (!mainStoreRef.current) {
    mainStoreRef.current = {
      agent: "orchestrator",
      visi: makeVisi(getProfile("orchestrator"), true),
      lastActivity: null,
      lastFeelingKey: null,
      lastAccent: null,
    };
  }
  const subStoresRef = useRef(new Map());
  const activeSubCardRef = useRef(null);

  const [state, setState] = useState({
    mode: "panel",
    agent: "orchestrator",
    activity: "idle",
    detail: "Idle",
    dark: true,
    subagents: [],
    version: 0,
  });

  useEffect(() => {
    function handlePayload(payload) {
      if (!payload || typeof payload !== "object") return;

      const mode = payload.mode === "strip" ? "strip" : "panel";
      const mainEntry = mainStoreRef.current;
      const nextAgent = typeof payload.agent === "string" && payload.agent ? payload.agent : mainEntry.agent;
      if (nextAgent !== mainEntry.agent) {
        mainEntry.agent = nextAgent;
        mainEntry.visi = makeVisi(getProfile(nextAgent), mode === "panel");
        mainEntry.lastActivity = null;
        mainEntry.lastFeelingKey = null;
        mainEntry.lastAccent = null;
      }

      syncStore(mainEntry, {
        activity: payload.activity,
        feeling: payload.feeling,
        hold: payload.hold,
        accent: payload.accent,
      });

      const incomingSubs = Array.isArray(payload.subagents) ? payload.subagents : [];
      const stores = subStoresRef.current;
      const webglCap = mode === "strip" ? MAX_STRIP_FACES : MAX_WEBGL_SUBAGENTS;
      const webglSubs = incomingSubs.slice(0, webglCap);
      const activeIds = new Set();

      for (const sub of webglSubs) {
        if (!sub || !sub.id) continue;
        activeIds.add(sub.id);
        let entry = stores.get(sub.id);
        if (!entry || entry.agent !== sub.agent) {
          entry = {
            agent: sub.agent,
            visi: makeVisi(getProfile(sub.agent), false),
            lastActivity: null,
            lastFeelingKey: null,
            lastAccent: null,
          };
          stores.set(sub.id, entry);
        }
        syncStore(entry, sub);
      }
      for (const key of Array.from(stores.keys())) {
        if (!activeIds.has(key)) stores.delete(key);
      }

      setState((prev) => ({
        mode,
        agent: nextAgent,
        activity: typeof payload.activity === "string" ? payload.activity : prev.activity,
        detail: typeof payload.detail === "string" ? payload.detail : prev.detail,
        dark: typeof payload.dark === "boolean" ? payload.dark : prev.dark,
        subagents: incomingSubs,
        version: prev.version + 1,
      }));
    }

    function onCustomEvent(ev) {
      handlePayload(ev && ev.detail !== undefined ? ev.detail : ev);
    }
    function onWindowMessage(ev) {
      handlePayload(ev && ev.data);
    }

    window.addEventListener("opencode:message", onCustomEvent);
    window.addEventListener("message", onWindowMessage);

    if (window.opencode && typeof window.opencode.postMessage === "function") {
      window.opencode.postMessage({ type: "ready" });
    }

    return () => {
      window.removeEventListener("opencode:message", onCustomEvent);
      window.removeEventListener("message", onWindowMessage);
    };
  }, []);

  if (state.mode === "strip") {
    return <StripView state={state} mainVisi={mainStoreRef.current.visi} subStores={subStoresRef.current} />;
  }

  const profile = getProfile(state.agent);
  const bg = state.dark ? "#0f1117" : "#f6f7fb";
  const fg = state.dark ? "#e5e7eb" : "#111827";
  const muted = state.dark ? "#9ca3af" : "#6b7280";
  const chipBg = state.dark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)";
  const chipBorder = state.dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)";
  const cardSubs = state.subagents.slice(0, MAX_WEBGL_SUBAGENTS);
  const extraSubs = state.subagents.slice(MAX_WEBGL_SUBAGENTS);
  const hasSubs = cardSubs.length > 0;
  const activeSubIndex = cardSubs.findIndex((s) => s.activity === "thinking" || s.activity === "working");
  const gazeTarget = activeSubIndex >= 0 ? activeSubCardRef : null;

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 12,
        boxSizing: "border-box",
        background: bg,
        color: fg,
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        overflowY: "auto",
        overflowX: "hidden",
        userSelect: "none",
      }}
    >
      <style>{`
        @keyframes visiFlow { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
        @keyframes visiPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
      `}</style>

      <div style={{ width: 184, height: 184, flexShrink: 0 }}>
        <Visi visi={mainStoreRef.current.visi} target={gazeTarget} />
      </div>

      <div
        style={{
          marginTop: 4,
          padding: "5px 14px",
          borderRadius: 999,
          background: chipBg,
          border: `1px solid ${chipBorder}`,
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontSize: 12,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: profile.tint || "#60a5fa",
            display: "inline-block",
          }}
        />
        <span style={{ fontWeight: 600 }}>{profile.label}</span>
        <span style={{ color: muted }}>· {state.detail}</span>
      </div>

      {hasSubs ? (
        <>
          <FlowConnectors subagents={cardSubs} dark={state.dark} />
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              gap: 8,
              maxWidth: "100%",
            }}
          >
            {cardSubs.map((sub, idx) => {
              const entry = subStoresRef.current.get(sub.id);
              if (!entry) return null;
              return (
                <SubagentCard
                  key={sub.id}
                  ref={idx === activeSubIndex ? activeSubCardRef : null}
                  item={sub}
                  visi={entry.visi}
                  dark={state.dark}
                />
              );
            })}
          </div>
          {extraSubs.length > 0 ? (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: 6,
                marginTop: 8,
                maxWidth: "100%",
              }}
            >
              {extraSubs.map((sub) => (
                <SubagentPill key={sub.id} item={sub} dark={state.dark} />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<App />);
}
