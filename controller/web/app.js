// Spanlift workspace: experiments list, experiment detail, morning decision. Talks only to the controller's /api.
const app = document.getElementById("app");
const conn = document.getElementById("conn");

const STATUS = {
  created: "Not started",
  running: "Running",
  paused: "Paused",
  waiting: "Waiting for you",
  rolled_out: "Shipped",
  kept_paused: "Kept paused",
  completed: "Ended",
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x, digits = 1) => (x == null ? "not yet" : `${(x * 100).toFixed(digits)}%`);
const ms = (x) => (x == null ? "not yet" : `${x.toFixed(1)}<small>ms</small>`);
const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const status = (s) => `<span class="status s-${esc(s)}">${esc(STATUS[s] ?? s)}</span>`;

async function api(path, options) {
  const res = await fetch(`api/${path}`, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `The controller answered ${res.status}.`);
  return body;
}

// storage can be blocked (private windows), and the name is only a convenience
function savedName() { try { return localStorage.getItem("spanlift.by") ?? ""; } catch { return ""; } }
function saveName(v) { try { localStorage.setItem("spanlift.by", v); } catch {} }

function setConn(isUp, text) {
  conn.textContent = text;
  conn.classList.toggle("is-up", isUp);
  conn.classList.toggle("is-down", !isUp);
}

async function renderList() {
  const { experiments, flagsmith } = await api("experiments");
  setConn(true, `Flagsmith · ${flagsmith ?? "connected"}`);
  const rows = experiments.map((e) => `
    <a class="row" href="#/experiments/${encodeURIComponent(e.id)}">
      <span class="name"><b>${esc(e.name)}</b><code>${esc(e.feature)}</code></span>
      <span>${status(e.status)}</span>
      <span>${esc(e.guardrail.metric)}</span>
      <span>${hhmm(e.updated_at)}</span>
      <span class="go" aria-hidden="true">→</span>
    </a>`).join("");
  app.innerHTML = `
    <h1>Experiments</h1>
    <p class="sub">Every experiment Spanlift guards. It pauses on its own when errors rise, and waits for you to roll out.</p>
    <div class="card list">
      <div class="row head"><span>Experiment</span><span>Status</span><span>Guardrail</span><span>Updated</span><span></span></div>
      ${rows || `<p class="empty">No experiments yet. Create one in Flagsmith with a guardrail metric and it shows up here.</p>`}
    </div>`;
}

// Hand-drawn chart: one line per arm, minute by minute, with the pause marked.
function chart(timeline, metric, pausedAt) {
  const minutes = [...new Set(timeline.map((p) => p.minute))].sort();
  if (minutes.length < 2) return `<p class="empty">Not enough minutes yet.</p>`;
  const value = (p) => (metric === "errors" ? (p.requests ? p.errors / p.requests : 0) : p.latency_ms);
  const series = { control: [], cache: [] };
  for (const p of timeline) (series[p.arm] ??= []).push(p);
  const max = Math.max(...timeline.map(value)) * 1.15 || 1;
  const W = 640, H = 300, L = 44, B = 24, T = 8;
  const x = (m) => L + (minutes.indexOf(m) / (minutes.length - 1)) * (W - L - 8);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const fmt = (v) => (metric === "errors" ? `${(v * 100).toFixed(1)}%` : `${v.toFixed(0)}ms`);
  const ticks = [0, 0.5, 1].map((f) => max * f);
  const colour = { control: "var(--grey)", cache: "var(--lilac-ink)" };
  const paths = Object.entries(series).map(([arm, pts]) => {
    const d = pts.sort((a, b) => a.minute.localeCompare(b.minute)).map((p, i) => `${i ? "L" : "M"}${x(p.minute).toFixed(1)},${y(value(p)).toFixed(1)}`).join(" ");
    return `<path d="${d}" fill="none" stroke="${colour[arm] ?? "var(--ink)"}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join("");
  const pauseMinute = pausedAt && minutes.find((m) => m >= pausedAt.slice(0, 16));
  const pause = pauseMinute ? `<line class="pause" x1="${x(pauseMinute)}" x2="${x(pauseMinute)}" y1="${T}" y2="${H - B}"/><text class="pause-label" x="${x(pauseMinute) + (x(pauseMinute) > W - 60 ? -4 : 4)}" y="${T + 10}" text-anchor="${x(pauseMinute) > W - 60 ? "end" : "start"}">paused</text>` : "";
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${metric === "errors" ? "Share of failed requests" : "Mean latency"} per minute for each group">
    ${ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}"/><text x="0" y="${y(v) + 3}">${fmt(v)}</text>`).join("")}
    <text x="${L}" y="${H - 6}">${hhmm(minutes[0])}</text><text x="${W - 8}" y="${H - 6}" text-anchor="end">${hhmm(minutes[minutes.length - 1])}</text>
    ${pause}${paths}</svg>`;
}

// Risk per poll as a step line against the pause threshold.
function riskSteps(watching, threshold) {
  if (watching.length < 2) return "";
  const W = 320, H = 64, t0 = Date.parse(watching[0].at), span = Date.parse(watching.at(-1).at) - t0 || 1;
  const x = (d) => ((Date.parse(d.at) - t0) / span) * W;
  const y = (r) => H - r * H;
  const d = watching.map((p, i) => `${i ? `H${x(p).toFixed(1)}V` : `M0,`}${y(p.risk ?? 0).toFixed(1)}`).join("");
  return `<svg class="steps" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chance errors rose at each check">
    <line class="limit" x1="0" x2="${W}" y1="${y(threshold)}" y2="${y(threshold)}"/>
    <path d="${d}H${W}" fill="none" vector-effect="non-scaling-stroke"/></svg>`;
}

function decisionLine(d) {
  if (d.kind === "watching") return d.risk == null ? `<b>Checked.</b> Not enough users yet.` : `<b>Checked.</b> ${pct(d.risk, 0)} chance errors rose.`;
  if (d.kind === "paused") return `<b>Paused itself.</b> ${pct(d.risk, 0)} sure errors rose. Rollout set to 0%, ${d.users_moved.toLocaleString()} users back on the old code.`;
  if (d.kind === "approved") return `<b>Shipped the new code to everyone.</b> Approved by ${esc(d.by)}.`;
  if (d.kind === "kept_paused") return `<b>Kept paused.</b> Decided by ${esc(d.by)}.`;
  return esc(d.kind);
}

async function renderDetail(id) {
  const data = await api(`experiments/${encodeURIComponent(id)}`);
  setConn(true, "Flagsmith · connected");
  const { experiment: e, risk, timeline, decisions, results_as_of: asOf } = data;
  // Flagsmith has no results until its first refresh after users arrive, so arms can be empty
  const none = { n: 0, error_rate: null, latency_ms: null };
  const arms = { cache: data.arms?.cache ?? none, control: data.arms?.control ?? none };
  const g = e.guardrail;
  const paused = decisions.find((d) => d.kind === "paused");
  const isOverThreshold = risk != null && risk >= g.threshold;
  const lift = arms.control.latency_ms ? arms.cache.latency_ms / arms.control.latency_ms - 1 : null;
  const decided = decisions.find((d) => d.kind === "approved" || d.kind === "kept_paused");
  const watching = decisions.filter((d) => d.kind === "watching");
  const measured = watching.filter((d) => d.risk != null);
  // one row per 5-minute poll would bury the decisions, so the log shows the latest check only while nothing was decided after it
  const isLastWord = (d) => d === decisions.at(-1);
  const logged = decisions.filter((d) => d.kind !== "watching" || (d === watching.at(-1) && isLastWord(d)));
  const range = (arm) => (arm.error_ci ? `likely ${pct(arm.error_ci[0])} to ${pct(arm.error_ci[1])}` : `${arm.n.toLocaleString()} users`);

  app.innerHTML = `
    <a class="crumb" href="#/">← Experiments</a>
    <div class="head-row">
      <div><h1>${esc(e.name)}</h1><p class="sub"><code>${esc(e.feature)}</code> · ${e.started_at ? `started ${hhmm(e.started_at)}` : "not started"} · ${(arms.cache.n + arms.control.n).toLocaleString()} users</p></div>
      ${status(e.status)}
    </div>

    ${e.status === "waiting" ? `
    <section class="card decide" aria-labelledby="decide-title">
      <div>
        <h2 id="decide-title">In the morning, you decide.</h2>
        <p>${paused ? `Spanlift paused this at ${hhmm(paused.at)} and moved ${paused.users_moved.toLocaleString()} users back. ` : ""}The new code is ${lift == null ? "unmeasured" : `${Math.abs(lift * 100).toFixed(0)}% ${lift < 0 ? "faster" : "slower"}`}. Approving ends the experiment and makes the new code Flagsmith's default for everyone.</p>
      </div>
      <div class="actions">
        <label class="who"><span>Decided by</span><input id="by" type="text" maxlength="60" autocomplete="name" placeholder="your name" value="${esc(savedName())}"></label>
        <button class="btn" id="keep" type="button">Keep paused</button>
        <button class="btn primary" id="approve" type="button">Approve rollout</button>
      </div>
    </section>` : ""}
    ${decided ? `<div class="card done">${decisionLine(decided)} <span class="sub">${hhmm(decided.at)}</span></div>` : ""}
    <div id="err"></div>

    <div class="kpis">
      <div class="card kpi"><p class="label">Users with errors, new</p><p class="v ${arms.cache.error_rate > arms.control.error_rate ? "bad" : ""}">${pct(arms.cache.error_rate)}</p><p class="n">${range(arms.cache)}</p></div>
      <div class="card kpi"><p class="label">Users with errors, old</p><p class="v">${pct(arms.control.error_rate)}</p><p class="n">${range(arms.control)}</p></div>
      <div class="card kpi"><p class="label">Latency, new code</p><p class="v ${lift == null ? "" : lift < 0 ? "good" : "bad"}">${ms(arms.cache.latency_ms)}</p><p class="n">${lift == null ? "" : `${lift > 0 ? "+" : ""}${(lift * 100).toFixed(1)}% vs old`}</p></div>
      <div class="card kpi"><p class="label">Latency, old code</p><p class="v">${ms(arms.control.latency_ms)}</p><p class="n">mean per user</p></div>
    </div>

    <div class="grid2">
      <section class="card panel">
        <div class="panel-head">
          <h2>Minute by minute</h2>
          <div class="tabs" role="group" aria-label="Metric"><button type="button" data-m="errors" aria-pressed="true">Failed requests</button><button type="button" data-m="latency" aria-pressed="false">Latency</button></div>
        </div>
        <div class="legend"><span><i style="background:var(--lilac-ink)"></i>new code</span><span><i style="background:var(--grey)"></i>old code</span></div>
        <div id="chart">${chart(timeline, "errors", paused?.at)}</div>
      </section>
      <div>
        <section class="card panel">
          <h2>Guardrail</h2>
          <div class="meter" aria-hidden="true"><b class="${isOverThreshold ? "bad" : ""}" style="width:${Math.min(100, (risk ?? 0) * 100)}%"></b><i style="left:${g.threshold * 100}%"></i></div>
          <div class="meter-cap"><span>Chance errors rose: <b>${pct(risk, 0)}</b></span><span>pauses at ${pct(g.threshold, 0)}</span></div>
          ${asOf ? `<p class="as-of">Flagsmith results as of ${hhmm(asOf)}. They refresh every 5 minutes at most.</p>` : ""}
          ${riskSteps(measured, g.threshold)}
          <dl class="guard">
            <div><dt>Metric</dt><dd>${esc(g.metric)}</dd></div>
            <div><dt>Minimum sample</dt><dd>${g.min_sample.toLocaleString()} users per group</dd></div>
            <div><dt>On trip</dt><dd>pause, rollout 0%</dd></div>
          </dl>
        </section>
        <section class="card panel" style="margin-top:14px">
          <h2>Decision log</h2>
          <ul class="log">${logged.length ? logged.map((d) => `<li class="k-${esc(d.kind)}"><time>${hhmm(d.at)}</time><span>${decisionLine(d)}</span></li>`).join("") : `<li><time></time><span class="sub">Nothing yet. Spanlift is watching.</span></li>`}</ul>
        </section>
      </div>
    </div>`;

  app.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
    app.querySelectorAll(".tabs button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
    document.getElementById("chart").innerHTML = chart(timeline, b.dataset.m, paused?.at);
  }));

  const act = async (path) => {
    const by = document.getElementById("by").value.trim() || "you";
    saveName(by);
    app.querySelectorAll(".actions .btn").forEach((b) => (b.disabled = true));
    try {
      await api(`experiments/${encodeURIComponent(id)}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ by }) });
      await renderDetail(id);
    } catch (err) {
      document.getElementById("err").innerHTML = `<p class="error">${esc(err.message)}</p>`;
      app.querySelectorAll(".actions .btn").forEach((b) => (b.disabled = false));
    }
  };
  document.getElementById("approve")?.addEventListener("click", () => act("approve"));
  document.getElementById("keep")?.addEventListener("click", () => act("keep-paused"));
}

async function route() {
  const m = location.hash.match(/^#\/experiments\/([^/]+)$/);
  try {
    if (m) await renderDetail(decodeURIComponent(m[1]));
    else await renderList();
  } catch (err) {
    setConn(false, "Controller unreachable");
    app.innerHTML = `<p class="error">${esc(err.message)} Check that the Spanlift controller is running.</p>`;
  }
}

addEventListener("hashchange", route);
route();
// results refresh at most every 5 minutes upstream, so polling faster than this only repaints the same numbers
setInterval(() => { if (!document.querySelector(".actions .btn[disabled]") && document.activeElement?.id !== "by") route(); }, 30000);
