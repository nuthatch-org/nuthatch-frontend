// Nuthatch nest showcase. Static, no build, no dependencies. Everything it shows comes from the nest's own
// public read routes (/ready, /tables, /sql). Page and nest must share an origin (the nest sends no CORS
// headers); showcase/README.md says how. All nest data goes in through textContent, never innerHTML.
"use strict";
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => e.append(k));
  return e;
};
const q = new URLSearchParams(location.search);
// Same-origin only: a bare name (-> /nests/NAME) or a relative path starting with a single "/". Anything else
// (absolute, protocol-relative, backslashes) falls back to the default nest.
const rawNest = (q.get("nest") || "sablier-xdc").replace(/\/+$/, "");
const nestParam = /^[A-Za-z0-9._-]+$/.test(rawNest) || /^\/(?!\/)[A-Za-z0-9._\/-]*$/.test(rawNest) ? rawNest : "sablier-xdc";
const base = nestParam.startsWith("/") ? nestParam : "/nests/" + nestParam;
const nestName = base.split("/").pop();
const absBase = new URL(base, location.href).href;
const qi = (id) => '"' + id.replace(/"/g, '""') + '"';
// only integers wider than 64 bits (word16/word32 storage) get a *_dec column
const numCol = (cols, name) => qi(cols.some((c) => c.name === name && /^word/.test(c.storage)) ? name + "_dec" : name);

// ---- theme
const root = document.documentElement;
root.dataset.theme = localStorage.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
root.dataset.oliveTheme = root.dataset.theme === 'light' ? 'day' : 'night';
$("#theme").onclick = () => {
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.oliveTheme = root.dataset.theme === 'light' ? 'day' : 'night';
  localStorage.theme = root.dataset.theme;
};
$("#raw-link").href = base + "/nest";

// ---- nest access
// The page fires about ten queries on load and the nest rate-limits a burst, so run at most two at once and
// retry a 429 (Retry-After, else 1s, 2s, 4s) before showing an error.
const SQL_SLOTS = 2, SQL_RETRIES = 3;
let sqlBusy = 0;
const sqlWaiting = [];
const sqlSlot = async () => {
  if (sqlBusy >= SQL_SLOTS) await new Promise((go) => sqlWaiting.push(go));
  else sqlBusy++;
};
const sqlFree = () => { const next = sqlWaiting.shift(); if (next) next(); else sqlBusy--; };
// {keep: true} also remembers the answer in this tab for a minute, so reloading does not spend the nest's
// request budget again on numbers that have not moved.
async function sql(text, { keep = false } = {}) {
  const t0 = performance.now();
  const key = "showcase:" + base + ":" + text;
  if (keep) {
    try {
      const hit = JSON.parse(sessionStorage.getItem(key));
      if (hit && Date.now() - hit.at < 60000) return Object.assign(hit.body, { ms: 0 });
    } catch {}
  }
  await sqlSlot();
  try {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(base + "/sql?q=" + encodeURIComponent(text));
      if (r.status === 429 && attempt < SQL_RETRIES) {
        const hinted = Number(r.headers && r.headers.get && r.headers.get("retry-after"));
        await new Promise((go) => setTimeout(go, Math.min(10, hinted > 0 ? hinted : 2 ** attempt) * 1000));
        continue;
      }
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || (r.status === 429 ? "The nest is busy. Wait a few seconds and reload." : "HTTP " + r.status));
      body.ms = Math.round(performance.now() - t0);
      if (keep) try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), body })); } catch {}
      return body;
    }
  } finally { sqlFree(); }
}
const getJSON = async (p) => {
  const r = await fetch(base + p);
  if (!r.ok) throw new Error(p + " HTTP " + r.status);
  return r.json();
};

// ---- formatting
const nf = new Intl.NumberFormat("en-US");
const fmtInt = (n) => nf.format(Number(n));
function fmtAmount(s, decimals, dp = 2) {
  if (s == null) return "";
  let v;
  try { v = BigInt(String(s).split(".")[0]); } catch { return String(s); }
  const neg = v < 0n; if (neg) v = -v;
  const d = BigInt(10) ** BigInt(decimals);
  const whole = v / d, frac = decimals ? String(v % d).padStart(decimals, "0").slice(0, dp) : "";
  return (neg ? "-" : "") + nf.format(whole) + (dp && decimals ? "." + frac.padEnd(dp, "0") : "");
}
const shortHex = (h) => (typeof h === "string" && h.length > 16 ? h.slice(0, 8) + "..." + h.slice(-6) : h);
function span(s) {
  if (s < 90) return s + "s";
  if (s < 5400) return Math.round(s / 60) + "m";
  if (s < 172800) return Math.round(s / 3600) + "h";
  return Math.round(s / 86400) + "d";
}
const ago = (ts) => span(Math.max(0, Math.floor(Date.now() / 1000 - Number(ts)))) + " ago";
const utc = (ts) => new Date(ts * 1000).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " UTC";

// ---- config: configs/<name>.json overrides what is inferred from /tables
async function loadConfig() {
  try {
    const r = await fetch("/showcase/configs/" + encodeURIComponent(nestName) + ".json");
    if (r.ok) return await r.json();
  } catch {}
  return {};
}

function infer(cfg, tables) {
  const ev = Object.assign({}, cfg.events);
  const explicit = (name) => tables.find((t) => t.table === name);
  let t = explicit(ev.table) || tables.find((x) => /transfer/i.test(x.table)) || tables[0];
  const user = t.columns.filter((c) => c.sol_type !== "implicit");
  const addrs = user.filter((c) => c.sol_type === "address").map((c) => c.name);
  // narrower integers are times, ticks and counters; scaling one printed cliffTime as 0.00
  const amt = user.find((c) => /^u?int/.test(c.sol_type) && /^word/.test(c.storage) && !c.indexed);
  ev.table = t.table;
  ev.from = ev.from || addrs[0];
  ev.to = ev.to || addrs[1];
  ev.amount = ev.amount || (amt && amt.name);
  ev.decimals = ev.decimals ?? 0;
  ev.symbol = ev.symbol || "";
  // rank by a sum only when it means something: a signed amount nets out, and a guessed column may be an id or a fee
  const named = cfg.events?.amount || /value|amount|wad|deposit/i.test(ev.amount);
  const sums = named && user.find((c) => c.name === ev.amount && /^uint/.test(c.sol_type));
  ev.sum = sums ? numCol(user, sums.name) : null;
  ev.userCols = user;
  ev.hasTs = t.columns.some((c) => c.name === "block_timestamp"); // a nest with block_timestamps = false has none
  return ev;
}

function defaults(cfg, ev, tables) {
  const T = qi(ev.table), day = `block_timestamp > (SELECT max(block_timestamp) FROM ${T}) - 86400`;
  const out = Object.assign({}, cfg);
  out.title = cfg.title || nestName;
  out.tagline = cfg.tagline || "A live, queryable index of this nest's contracts.";
  const qs = [{ title: "Latest events", sql: `SELECT * FROM ${T} ORDER BY block_number DESC, log_index DESC LIMIT 20` }];
  if (ev.from) qs.push({ title: "Top senders, 24h to the newest event", sql: `SELECT ${qi(ev.from)}, count(*) AS events${ev.sum ? `, sum(${ev.sum}) AS total_base_units` : ""} FROM ${T} WHERE ${day} GROUP BY 1 ORDER BY ${ev.sum ? "total_base_units" : "events"} DESC LIMIT 10` });
  qs.push({ title: "Events per hour, 24h to the newest event", sql: `SELECT date_trunc('hour', to_timestamp(block_timestamp)) AS hour, count(*) AS events FROM ${T} WHERE ${day} GROUP BY 1 ORDER BY 1` });
  out.queries = cfg.queries || qs;
  const unit = ev.symbol || "units";
  out.prompts = cfg.prompts || [
    `What tables does this nest have, and how many rows are in each?`,
    `Show me the 10 most recent ${ev.table} events in a table.`,
    ev.from ? `Who were the top 10 addresses by ${ev.from} in the 24 hours up to this nest's newest event?` : `How many events per hour in the 24 hours up to the newest event?`,
    `How many ${ev.table} events happened per hour in the 12 hours up to the newest one? Which hour was busiest?`,
    `What block range does this nest cover, and what is the UTC time of its newest event?`,
  ];
  return out;
}

// ---- charts (inline SVG, one colour)
const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
function barChart(target, rows, label) {
  const W = 420, H = 220, L = 40, B = 24, T = 8, n = rows.length;
  const max = Math.max(1, ...rows.map((r) => r.v));
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label });
  (max > 1 ? [0, 0.5, 1] : [0, 1]).forEach((f) => {
    const y = T + (H - B - T) * (1 - f);
    svg.append(s("line", { x1: L, x2: W, y1: y, y2: y, stroke: "var(--line)" }), s("text", { x: L - 6, y: y + 4, "text-anchor": "end" }, fmtCompact(max * f)));
  });
  const bw = (W - L) / n;
  rows.forEach((r, i) => {
    const h = ((H - B - T) * r.v) / max;
    const b = s("rect", { class: "bar", x: L + i * bw + bw * 0.12, y: H - B - h, width: bw * 0.76, height: h, rx: 2 });
    b.append(s("title", {}, `${r.t}: ${fmtInt(r.v)}`));
    svg.append(b);
    if (i % Math.ceil(n / 6) === 0) svg.append(s("text", { x: L + i * bw + bw / 2, y: H - 6, "text-anchor": "middle" }, r.x));
  });
  target.replaceChildren(svg);
}
// one decimal turned a sum of 0.04 into "0"
const fmtCompact = (v) => new Intl.NumberFormat("en-US", { notation: "compact", ...(Math.abs(v) < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 1 }) }).format(v);
function hbars(target, rows, label) {
  const rowH = 28, W = 420, L = 128, H = rows.length * rowH + 6;
  const max = Math.max(1, ...rows.map((r) => r.v));
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label });
  rows.forEach((r, i) => {
    const y = 3 + i * rowH, w = Math.max(2, ((W - L - 118) * r.v) / max);
    svg.append(s("text", { x: L - 8, y: y + 15, "text-anchor": "end" }, r.label));
    const b = s("rect", { class: "bar", x: L, y: y + 3, width: w, height: rowH - 10, rx: 2 });
    b.append(s("title", {}, `${r.full}: ${r.text}`));
    svg.append(b, s("text", { x: L + w + 6, y: y + 15 }, r.text));
  });
  target.replaceChildren(svg);
}

// ---- tables
function renderTable(tbl, cols, rows, fmt = {}) {
  const head = el("tr");
  cols.forEach((c) => head.append(el("th", { textContent: c, className: fmt[c]?.num ? "num" : "" })));
  tbl.tHead.replaceChildren(head);
  const body = tbl.tBodies[0] || tbl.createTBody();
  body.replaceChildren(...rows.map((r) => {
    const tr = el("tr");
    cols.forEach((c) => {
      const f = fmt[c], v = r[c];
      const td = el("td", { textContent: f ? f.fn(v, r) : v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v) });
      if (f?.num) td.className = "num";
      else if (typeof v === "string" && v.startsWith("0x")) td.className = "mono";
      if (typeof v === "string" && v.length > 20) td.title = v;
      tr.append(td);
    });
    return tr;
  }));
}

// ---- sections
// Text nodes with <wbr> after "/", "-" and "." so a phone wraps there; <wbr> adds no characters, so textContent (what Copy reads) is unchanged.
function breakable(text) {
  return text.split(/(?<=[/.-])/).flatMap((part, i) => (i ? [document.createElement("wbr"), part] : [part]));
}
function renderAgent(cfg) {
  const url = absBase + "/mcp", name = nestName;
  const cmds = {
    claude: `claude mcp add --transport http ${name} ${url}`,
    cursor: `// ~/.cursor/mcp.json\n{ "mcpServers": { "${name}": { "url": "${url}" } } }`,
    codex: `# ~/.codex/config.toml\n[mcp_servers.${name.replace(/[^A-Za-z0-9_-]/g, "_")}]\nurl = "${url}"`,
  };
  const notes = {
    claude: "Run it once in a terminal. Add --scope user to use it in every project.",
    cursor: "Merge this into your existing mcpServers, then reload Cursor.",
    codex: "Streamable HTTP MCP servers need a recent Codex CLI. Restart Codex after saving.",
  };
  const show = (k) => {
    $("#mcp-cmd").replaceChildren(...breakable(cmds[k]));
    $("#mcp-note").textContent = notes[k];
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === k)));
  };
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  show("claude");
  const ol = $("#prompts");
  ol.replaceChildren(...cfg.prompts.map((p) => {
    const li = el("li", {}, el("span", { textContent: p }));
    li.append(el("button", { className: "copy", type: "button", textContent: "Copy" }));
    li.lastChild.dataset.text = p;
    return li;
  }));
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest(".copy");
  if (!b) return;
  const text = b.dataset.text ?? $(b.dataset.copy).textContent;
  try { await navigator.clipboard.writeText(text); b.textContent = "Copied"; } catch { b.textContent = "Press Ctrl+C"; }
  setTimeout(() => (b.textContent = "Copy"), 1400);
});

async function renderStatus() {
  try {
    const r = await getJSON("/ready");
    const lag = r.lag_blocks, age = r.seconds_since_poll, every = r.freshness?.poll_interval_secs;
    const ok = r.ready && !r.stalled && !r.wedged;
    const chip = (...k) => el("span", { className: "chip" }, ...k);
    $("#status").replaceChildren(
      chip(el("span", { className: "dot " + (ok ? "ok" : "bad") }), ok ? "Ready" : "Not ready"),
      // tip and lag_blocks date from the last poll, so a lag of 0 says nothing about now
      ...(age == null ? [] : [chip("Checked the chain ", el("b", { textContent: span(age) + " ago" }), every ? `, every ${span(every)}` : "")]),
      chip("Indexed to ", el("b", { textContent: fmtInt(r.last_block) })),
      ...(lag > 0 ? [chip("Behind at that check ", el("b", { textContent: fmtInt(lag) + (lag === 1 ? " block" : " blocks") }))] : []),
      chip("Sealed to ", el("b", { textContent: fmtInt(r.sealed_through) })),
      chip("nuthatch ", el("b", { textContent: r.version })),
    );
    return r;
  } catch (e) {
    $("#status").replaceChildren(el("span", { className: "chip err", textContent: "Status unavailable: " + e.message }));
  }
}

async function renderTables(tables) {
  const parts = tables.map((t) => `SELECT '${t.table}' AS t, count(*) AS n, min(block_number) AS a, max(block_number) AS b FROM ${qi(t.table)}`);
  // 25 tables a statement: one UNION over a 200-table nest is over the proxy's URL limit
  const res = { rows: [] };
  for (let i = 0; i < parts.length; i += 25) res.rows.push(...(await sql(parts.slice(i, i + 25).join(" UNION ALL "), { keep: true })).rows);
  const by = Object.fromEntries(res.rows.map((r) => [r.t, r]));
  const rows = tables.map((t) => Object.assign({ table: t.table, event: t.event }, by[t.table] || {}));
  renderTable($("#tables"), ["table", "event", "n", "a", "b"], rows, {
    n: { num: true, fn: (v) => (v == null ? "" : fmtInt(v)) },
    a: { num: true, fn: (v) => (v == null ? "-" : fmtInt(v)) },
    b: { num: true, fn: (v) => (v == null ? "-" : fmtInt(v)) },
  });
  document.querySelectorAll("#tables th").forEach((th, i) => (th.textContent = ["Table", "Event", "Rows", "First block", "Last block"][i]));
}

async function renderCharts(ev) {
  const T = qi(ev.table);
  if (!ev.hasTs) {
    $("#chart-activity").textContent = "This nest does not store block times, so there is no time series.";
    $("#chart-top").textContent = "";
    return;
  }
  // the window ends at the newest event: a quiet contract has nothing in the last 24 hours
  const act = await sql(`SELECT date_trunc('hour', to_timestamp(block_timestamp)) AS t, count(*) AS n, max(block_timestamp) AS newest FROM ${T} WHERE block_timestamp > (SELECT max(block_timestamp) FROM ${T}) - 86400 GROUP BY 1 ORDER BY 1`, { keep: true });
  if (!act.rows.length) {
    $("#activity-sub").textContent = ev.table;
    $("#chart-activity").textContent = $("#chart-top").textContent = "No events in this table yet.";
    return;
  }
  const newest = Number(act.rows.at(-1).newest), from = newest - 86400;
  const windowText = `24 hours to the newest event, ${utc(newest)}`;
  $("#activity-sub").textContent = `${ev.table} events per hour, ${windowText}`;
  // the query returns only hours that have events; draw the empty ones too or the axis lies
  const perHour = new Map(act.rows.map((r) => [Date.parse(r.t) / 3600000, Number(r.n)]));
  const hours = [];
  for (let h = Math.floor((from + 1) / 3600); h <= Math.floor(newest / 3600); h++) {
    const iso = new Date(h * 3600000).toISOString();
    hours.push({ t: iso.slice(0, 16).replace("T", " ") + " UTC", x: iso.slice(11, 13) + "h", v: perHour.get(h) || 0 });
  }
  barChart($("#chart-activity"), hours, "Events per hour");
  if (!ev.from) { $("#chart-top").textContent = "No address column in this table."; return; }
  const dec = ev.sum;
  const top = await sql(`SELECT ${qi(ev.from)} AS a, count(*) AS n${dec ? `, sum(${dec}) AS v` : ""} FROM ${T} WHERE block_timestamp > ${from} GROUP BY 1 ORDER BY ${dec ? "v" : "n"} DESC LIMIT 8`, { keep: true });
  $("#top-sub").textContent = `${dec ? `By total ${ev.symbol || "amount"} sent` : "By number of events"}, ${windowText}`;
  hbars($("#chart-top"), top.rows.map((r) => {
    const zero = /^0x0+$/.test(r.a);
    // no sum is queried without an amount column, and a queried one can come back null
    const sum = dec && r.v != null ? BigInt(String(r.v).split(".")[0]) : null;
    const v = !dec ? Number(r.n) : sum == null ? 0 : ev.decimals >= 2 ? Number(sum / 10n ** BigInt(ev.decimals - 2)) / 100 : Number(sum) / 10 ** ev.decimals;
    const text = !dec ? fmtInt(v) : sum == null ? "n/a" : fmtCompact(v) + " " + ev.symbol;
    return { label: zero ? "mint (0x0)" : shortHex(r.a), full: r.a, v, text };
  }), "Top senders");
}

let drawEvents = () => {};
async function renderEvents(ev) {
  const cols = ["block_number"].concat(ev.hasTs ? ["block_timestamp"] : []).concat(ev.userCols.map((c) => c.name), ["tx_hash"]);
  const sel = cols.map((c) => {
    const uc = ev.userCols.find((u) => u.name === c);
    return uc && /^u?int/.test(uc.sol_type) ? numCol(ev.userCols, c) + " AS " + qi(c) : qi(c);
  });
  const res = await sql(`SELECT ${sel.join(", ")} FROM ${qi(ev.table)} ORDER BY block_number DESC, log_index DESC LIMIT 15`);
  const fmt = { block_number: { num: true, fn: (v) => fmtInt(v) }, block_timestamp: { fn: (v) => ago(v) }, tx_hash: { fn: shortHex } };
  ev.userCols.forEach((c) => {
    if (c.sol_type === "address") fmt[c.name] = { fn: shortHex };
    else if (c.name === ev.amount) fmt[c.name] = { num: true, fn: (v) => fmtAmount(v, ev.decimals) + (ev.symbol ? " " + ev.symbol : "") };
  });
  drawEvents = () => renderTable($("#events"), cols, res.rows, fmt);
  drawEvents();
}

function renderSqlBox(cfg) {
  const sel = $("#examples");
  sel.replaceChildren(...cfg.queries.map((x, i) => el("option", { value: i, textContent: x.title })));
  const set = (i) => ($("#sql").value = cfg.queries[i].sql);
  sel.onchange = () => { set(sel.value); run(); };
  set(0);
  async function run() {
    const meta = $("#sql-meta");
    meta.className = "muted small"; meta.textContent = "Running...";
    try {
      const r = await sql($("#sql").value);
      const cols = r.columns || Object.keys(r.rows[0] || {});
      renderTable($("#sql-out"), cols, r.rows, Object.fromEntries(cols.map((c) => [c, { num: r.rows.length && typeof r.rows[0][c] === "number", fn: (v) => (v == null ? "" : typeof v === "number" ? fmtInt(v) : String(v)) }])));
      meta.textContent = `${fmtInt(r.count)} rows${r.truncated ? " (truncated)" : ""} in ${r.ms} ms, as of block ${fmtInt(r.provenance?.as_of ?? 0)}`;
    } catch (e) {
      meta.className = "err small"; meta.textContent = e.message;
    }
  }
  $("#run").onclick = run;
  $("#sql").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
  run();
}

// ---- boot
(async function main() {
  let cfg0 = await loadConfig();
  let tables;
  try { tables = (await getJSON("/tables")).tables; } catch (e) {
    $("#title").textContent = "Cannot reach this nest";
    $("#tagline").textContent = e.message + ". Check the ?nest= parameter and that this page is served from the same origin as the nest.";
    return;
  }
  if (!Array.isArray(tables) || !tables.length) {
    $("#title").textContent = "No tables yet";
    $("#tagline").textContent = "This nest reports no tables from /tables. It may still be starting; reload in a minute.";
    return;
  }
  const ev = infer(cfg0, tables), cfg = defaults(cfg0, ev, tables);
  document.title = cfg.title + " - Nuthatch nest";
  $("#title").textContent = cfg.title;
  $("#tagline").textContent = cfg.tagline;
  $("#chain").textContent = cfg.chain || "";
  renderAgent(cfg);
  renderSqlBox(cfg);
  const guard = (p, target) => p.catch((e) => { const n = $(target); if (n) n.replaceChildren(el("p", { className: "err", textContent: e.message })); });
  renderStatus();
  guard(renderTables(tables), "#tables tbody");
  guard(renderCharts(ev), "#chart-activity");
  guard(renderEvents(ev), "#events tbody");
  // rows change only when the nest polls; between polls just redraw the ages
  let drawnPoll;
  setInterval(async () => {
    if (document.hidden) return;
    const poll = (await renderStatus())?.last_poll_unixtime;
    if (!$("#live").checked) return;
    if (poll != null && poll === drawnPoll) return drawEvents();
    renderEvents(ev).then(() => (drawnPoll = poll), () => {});
  }, 15000);
})();
