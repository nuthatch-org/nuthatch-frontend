#!/usr/bin/env node
// Renders the 1200x630 social cards (og:image / twitter:image) into public/og/.
//
//   node scripts/og/render.mjs            every card
//   node scripts/og/render.mjs <name>...  only these: "default", "blog-default", or a post slug
//
// Needs a headless Chromium, so it is NOT part of `npm run build`: run it by hand when a post is
// added or the design changes, and commit the PNGs. It looks for Playwright's headless shell under
// ~/.cache/ms-playwright; set OG_CHROME to point at any other Chromium binary.
//
// Outputs:
//   public/og/brutalist-default.png   the site card, used by every page that does not pass its own
//   public/og/blog-default.png        a generic blog card, the fallback for a post with no card yet
//   public/og/blog/<slug>.png         one card per published (non-draft) post
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const BLOG = join(ROOT, "src", "content", "blog");
const OUT = join(ROOT, "public", "og");

// Posts that get their own terminal panel and stamp instead of the plain blog layout.
const SPECIAL = {
  "our-first-external-user": {
    stamps: ["red:First external user", "ochre:Blog"],
    term: `
      <div class="cell term">
        <div class="term-bar"><span class="term-idx">!</span><span class="term-title" style="text-transform:none">--bloom-check // POLYGON TIP RACE</span></div>
        <div class="term-body tight">
          <p class="cmt">// window [m-1, m], lagging node</p>
          <p><span class="och">block m-1</span> <span class="ok">logs returned</span></p>
          <p><span class="och">block m&nbsp;&nbsp;</span> <span class="bad">silently omitted</span></p>
          <p class="gap">answer not empty, so the</p>
          <p>bloom was never read</p>
          <p class="gap"><span class="bad">✗ 20 / 61 fills missed</span></p>
          <div class="out">
            <p class="cmt">// the fix, shipped in v5.25.6</p>
            <p class="hi">check logsBloom for every</p>
            <p class="hi">zero-log block in [from, to]</p>
          </div>
        </div>
      </div>`,
  },
};

const esc = (s) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function findChrome() {
  if (process.env.OG_CHROME) return process.env.OG_CHROME;
  const cache = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(cache)) {
    const dirs = readdirSync(cache)
      .filter((d) => d.startsWith("chromium_headless_shell-"))
      .sort()
      .reverse();
    for (const d of dirs) {
      const bin = join(
        cache,
        d,
        "chrome-headless-shell-linux64",
        "chrome-headless-shell",
      );
      if (existsSync(bin)) return bin;
    }
  }
  throw new Error(
    "No headless Chromium found: install Playwright's chromium-headless-shell or set OG_CHROME.",
  );
}

// Minimal frontmatter reader: the blog's keys are flat `key: value` lines.
function frontmatter(file) {
  const src = readFileSync(file, "utf8");
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^".*"$/.test(v)) v = JSON.parse(v);
    else if (/^'.*'$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'");
    data[kv[1]] = v;
  }
  return data;
}

const fmtDate = (s) =>
  new Date(s)
    .toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    })
    .toUpperCase();

function stampsHtml(list) {
  return list
    .map((s) => {
      const [kind, text] = s.split(/:(.*)/s);
      return `<span class="stamp stamp--${kind}">${esc(text)}</span>`;
    })
    .join("");
}

function blogHtml({ title, date, stamps, term }) {
  return readFileSync(join(HERE, "blog.html"), "utf8")
    .replace("{{STAMPS}}", stampsHtml(stamps))
    .replace("{{MAIN_CLASS}}", term ? " has-term" : "")
    .replace("{{TITLE}}", esc(title))
    .replace("{{DATE}}", esc(date))
    .replace("{{TERM}}", term ?? "");
}

function cards() {
  const list = [
    {
      name: "default",
      out: join(OUT, "brutalist-default.png"),
      html: readFileSync(join(HERE, "default.html"), "utf8"),
    },
    {
      name: "blog-default",
      out: join(OUT, "blog-default.png"),
      html: blogHtml({
        title: "Notes from building a self-hosted indexer",
        date: "nuthatch-indexer.com/blog",
        stamps: ["red:Blog", "ochre:Engineering notes"],
      }),
    },
  ];
  for (const f of readdirSync(BLOG)
    .filter((f) => f.endsWith(".md"))
    .sort()) {
    const slug = f.replace(/\.md$/, "");
    const fm = frontmatter(join(BLOG, f));
    if (fm.draft === "true") continue;
    const special = SPECIAL[slug];
    list.push({
      name: slug,
      out: join(OUT, "blog", `${slug}.png`),
      html: blogHtml({
        title: fm.title ?? slug,
        date: fmtDate(fm.date),
        stamps: special?.stamps ?? ["red:Blog", "ochre:Engineering notes"],
        term: special?.term,
      }),
    });
  }
  return list;
}

const only = process.argv.slice(2);
const chrome = findChrome();
const tmp = mkdtempSync(join(tmpdir(), "nuthatch-og-"));
const base = pathToFileURL(HERE + "/").href;
mkdirSync(join(OUT, "blog"), { recursive: true });
try {
  for (const card of cards()) {
    if (only.length && !only.includes(card.name)) continue;
    const page = join(tmp, `${card.name}.html`);
    writeFileSync(
      page,
      card.html.replace("<head>", `<head>\n<base href="${base}" />`),
    );
    execFileSync(
      chrome,
      [
        "--headless",
        "--no-sandbox",
        "--hide-scrollbars",
        "--disable-gpu",
        "--force-device-scale-factor=1",
        "--window-size=1200,630",
        "--virtual-time-budget=4000",
        `--screenshot=${card.out}`,
        pathToFileURL(page).href,
      ],
      { stdio: "pipe" },
    );
    console.log(
      `${card.out.slice(ROOT.length + 1)}  ${statSync(card.out).size} bytes`,
    );
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
