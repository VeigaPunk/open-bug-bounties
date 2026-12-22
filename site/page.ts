import {
  failedLiveSources,
  freshLiveSourceCount,
  lastRefreshAttemptAt,
  liveSourceCount,
  programs,
  refreshEvidenceId,
  refreshHealth,
  sourceCoverage,
  type Program,
  type SourceCoverage,
  type SourceKind,
  type Surface,
} from "../data/programs.ts";

export const SITE_URL = "https://veigapunk.github.io/open-bug-bounties/";
const SITE_NAME = "The Bounty Index";
const PAGE_TITLE = "The Bounty Index — Open Bug Bounties";
const PAGE_DESCRIPTION =
  "A source-linked, automatically refreshed index of publicly open paid bug bounty programs.";
const OG_IMAGE_ALT =
  "The Bounty Index — open bug bounty programs, source-linked and refreshed every 12 hours";
const PAGE_SIZE = 48;
const JS_CLASS_SCRIPT = `<script>document.documentElement.classList.add("js");</script>`;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatMoney(value: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function rewardLabel(program: Program): string {
  if (program.sourceKind === "Platform") return "Paid — see policy";
  if (program.minReward && program.maxReward) {
    return `${formatMoney(program.minReward, program.currency)}–${formatMoney(program.maxReward, program.currency)}`;
  }
  if (program.maxReward) return `Up to ${formatMoney(program.maxReward, program.currency)}`;
  if (program.minReward) return `From ${formatMoney(program.minReward, program.currency)}`;
  return "Paid — see policy";
}

function sourceCountLabel(source: SourceCoverage): string {
  if (source.id === "first-party") return "links checked";
  if (source.completeness === "complete") return "live";
  if (source.completeness === "retained_permission_limited") return "snapshot";
  return "refresh failing";
}

type HeadOptions = {
  title: string;
  cssHref: string;
  iconHref: string;
  appleTouchIconHref: string;
  robots?: string;
  headScript?: string;
};

function renderHead(options: HeadOptions): string {
  const { title, cssHref, iconHref, appleTouchIconHref, robots, headScript } = options;
  const ogImage = `${SITE_URL}og.png`;
  const lines = [
    `<meta charset="utf-8">`,
    ...(headScript ? [headScript] : []),
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<meta name="theme-color" content="#f3f1e9">`,
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(PAGE_DESCRIPTION)}">`,
    ...(robots ? [`<meta name="robots" content="${escapeHtml(robots)}">`] : []),
    `<link rel="canonical" href="${escapeHtml(SITE_URL)}">`,
    `<meta property="og:title" content="${escapeHtml(PAGE_TITLE)}">`,
    `<meta property="og:description" content="${escapeHtml(PAGE_DESCRIPTION)}">`,
    `<meta property="og:url" content="${escapeHtml(SITE_URL)}">`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}">`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${escapeHtml(OG_IMAGE_ALT)}">`,
    `<meta property="og:type" content="website">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeHtml(PAGE_TITLE)}">`,
    `<meta name="twitter:description" content="${escapeHtml(PAGE_DESCRIPTION)}">`,
    `<meta name="twitter:image" content="${escapeHtml(ogImage)}">`,
    `<link rel="icon" href="${escapeHtml(iconHref)}">`,
    `<link rel="apple-touch-icon" href="${escapeHtml(appleTouchIconHref)}">`,
    `<link rel="stylesheet" href="${escapeHtml(cssHref)}">`,
  ];
  return lines.join("\n");
}

function renderProgramRows(): string {
  return programs
    .map((program, index) => {
      const reward = program.maxReward ?? program.minReward;
      const rewardAttribute =
        reward === null || reward === undefined
          ? ""
          : ` data-reward="${escapeHtml(String(reward))}"`;
      const note = program.note ? `<small>${escapeHtml(program.note)}</small>` : "";
      const badge = program.sourceKind === "First-party" ? "FIRST-PARTY" : program.platform.toUpperCase();
      const badgeClass = `platform-${program.platform.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      return `<article class="program-row" role="row" data-platform="${escapeHtml(program.platform)}"${rewardAttribute}>
<div class="program-name" role="cell"><span class="row-number">${String(index + 1).padStart(3, "0")}</span><div><a href="${escapeHtml(program.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(program.name)}</a>${note}</div></div>
<div role="cell"><a class="platform-badge ${escapeHtml(badgeClass)}" href="${escapeHtml(program.evidenceUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(`Open official evidence for ${program.name}`)}">${escapeHtml(badge)}</a></div>
<div class="surface-cell" role="cell">${escapeHtml(program.surface)}</div>
<div class="reward-cell" role="cell">${escapeHtml(rewardLabel(program))}</div>
<a class="row-arrow" href="${escapeHtml(program.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(`Open ${program.name} program`)}">↗︎</a>
</article>`;
    })
    .join("\n");
}

function renderSources(): string {
  return sourceCoverage
    .map(
      (source, index) => `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer" class="source-card">
<span class="source-index">${String(index + 1).padStart(2, "0")}</span>
<div><h3>${escapeHtml(source.name)}</h3><p>${escapeHtml(source.note)}</p></div>
<div class="source-count"><strong>${escapeHtml(String(source.count))}</strong><span>${escapeHtml(sourceCountLabel(source))}</span></div>
<span class="source-arrow">↗︎</span>
</a>`,
    )
    .join("\n");
}

export function renderIndex(cssFile: string, clientScript: string): string {
  const firstPartyCount = programs.filter((program) => program.sourceKind === "First-party").length;
  const retainedSnapshotCount = sourceCoverage.filter(
    (source) => source.completeness === "retained_permission_limited",
  ).length;
  const platforms = [...new Set(programs.map((program) => program.platform))].sort();
  const initialLimit = Math.min(PAGE_SIZE, programs.length);
  const initialRemaining = Math.min(PAGE_SIZE, programs.length - initialLimit);
  const statusRows = [
    `<div><dt>First-party policies</dt><dd>${escapeHtml(String(firstPartyCount))}</dd></div>`,
    `<div><dt>Source groups</dt><dd>${escapeHtml(String(sourceCoverage.length))}</dd></div>`,
    `<div><dt>Last recorded check</dt><dd data-attempt="${escapeHtml(lastRefreshAttemptAt)}">${escapeHtml(`${lastRefreshAttemptAt.slice(11, 16)} UTC`)}</dd></div>`,
    `<div><dt>Live inventories refreshed</dt><dd>${escapeHtml(String(freshLiveSourceCount))} / ${escapeHtml(String(liveSourceCount))}</dd></div>`,
    `<div><dt>Retained snapshots</dt><dd>${escapeHtml(String(retainedSnapshotCount))}</dd></div>`,
  ];
  if (failedLiveSources.length > 0) {
    statusRows.push(
      `<div><dt>Failing live sources</dt><dd>${escapeHtml(failedLiveSources.join(", "))}</dd></div>`,
    );
  }
  const sourceOptions: Array<"All" | SourceKind> = ["All", "First-party", "Platform"];
  const surfaceOptions: Array<"All" | Surface> = [
    "All",
    "Web & cloud",
    "Web3",
    "Products",
    "Open source",
    "Mixed",
  ];
  const segmentedButtons = sourceOptions
    .map(
      (value) =>
        `<button aria-pressed="${value === "All" ? "true" : "false"}" class="${value === "All" ? "active" : ""}" type="button">${value}</button>`,
    )
    .join("");
  const platformOptions = [
    `<option selected="">All</option>`,
    ...platforms.map((value) => `<option>${escapeHtml(value)}</option>`),
  ].join("");
  const surfaceOptionsHtml = surfaceOptions
    .map((value) => `<option${value === "All" ? ` selected=""` : ""}>${escapeHtml(value)}</option>`)
    .join("");
  const loadMoreHidden = programs.length > PAGE_SIZE ? "" : " hidden";
  const head = renderHead({
    title: PAGE_TITLE,
    cssHref: cssFile,
    iconHref: "favicon.svg",
    appleTouchIconHref: "apple-touch-icon.png",
    headScript: JS_CLASS_SCRIPT,
  });

  return `<!doctype html>
<html lang="en">
<head>
${head}
</head>
<body>
<a href="#directory" class="skip-link">Skip to directory</a>
<header class="topbar">
  <a class="wordmark" href="#top" aria-label="The Bounty Index home"><span class="wordmark-mark" aria-hidden="true">B/</span><span>THE BOUNTY INDEX</span></a>
  <div class="topbar-status" aria-label="Update status"><span class="pulse-dot" aria-hidden="true"></span><span>12H REFRESH · ${escapeHtml(refreshHealth)}</span></div>
  <a class="method-link" href="#method">METHOD ↓</a>
</header>
<main>
  <section class="hero" id="top">
    <div class="hero-grid" aria-hidden="true"></div>
    <div class="hero-copy">
      <div class="eyebrow-row"><span class="eyebrow">OPEN • PAID • PUBLIC</span><span class="anti-aggregator">OFFICIAL EVIDENCE ONLY</span></div>
      <h1>Bug bounties,<br><span>without the dead ends.</span></h1>
      <p class="hero-deck">A source-linked record of vulnerability programs last observed as public and paid. Every listing points to an official platform or the organization’s own policy—not a copied aggregator page. Live-permitted sources are rechecked every 12 hours; retained snapshots stay visibly dated.</p>
      <div class="hero-actions">
        <a class="primary-button" href="#directory">Explore ${escapeHtml(String(programs.length))} programs <span>→</span></a>
        <a class="text-button" href="#sources">See source coverage →</a>
      </div>
    </div>
    <div class="status-card">
      <div class="status-card-head"><span>INDEX HEALTH</span><span class="status-open${refreshHealth === "DEGRADED" ? " status-partial" : ""}">${escapeHtml(refreshHealth)}</span></div>
      <div class="status-number">${escapeHtml(String(programs.length))}</div>
      <div class="status-label">source-linked public listings</div>
      <div class="status-rule"></div>
      <dl class="status-list">
        ${statusRows.join("\n        ")}
      </dl>
    </div>
  </section>
  <section class="directory-section" id="directory">
    <div class="section-heading">
      <div>
        <p class="section-kicker">01 / DIRECTORY</p>
        <h2>Find your next scope.</h2>
      </div>
      <p role="status" aria-live="polite">${escapeHtml(String(programs.length))} matching ${programs.length === 1 ? "program" : "programs"}</p>
    </div>
    <div class="filter-shell">
      <label class="search-field">
        <span class="sr-only">Search programs</span>
        <span aria-hidden="true">⌕</span>
        <input aria-keyshortcuts="Control+K Meta+K" placeholder="Search organization, source, or surface" type="search" value="">
        <kbd>⌘ K</kbd>
      </label>
      <div class="filter-row">
        <div class="segmented" role="group" aria-label="Evidence source filter">${segmentedButtons}</div>
        <label>
          <span class="sr-only">Platform</span>
          <select>${platformOptions}</select>
        </label>
        <label>
          <span class="sr-only">Surface</span>
          <select>${surfaceOptionsHtml}</select>
        </label>
        <label class="sort-select">
          <span>Sort</span>
          <select><option value="name" selected="">A–Z</option><option value="reward">Highest reward</option><option value="source">Source</option></select>
        </label>
      </div>
    </div>
    <div class="program-table" role="table" aria-label="Open bug bounty programs">
      <div class="program-header" role="row"><span role="columnheader">Program</span><span role="columnheader">Evidence</span><span role="columnheader">Surface</span><span role="columnheader">Published reward</span><span aria-hidden="true"></span></div>
${renderProgramRows()}
      <div class="empty-state" hidden>
        <span>NO MATCH</span>
        <h3>Try a wider scope.</h3>
        <button type="button">Reset filters</button>
      </div>
    </div>
    <button class="load-more" type="button"${loadMoreHidden}>Show ${escapeHtml(String(initialRemaining))} more<span>${escapeHtml(String(initialLimit))} / ${escapeHtml(String(programs.length))}</span></button>
  </section>
  <section class="sources-section" id="sources">
    <div class="section-heading light-heading">
      <div>
        <p class="section-kicker">02 / SOURCE COVERAGE</p>
        <h2>Traceable by design.</h2>
      </div>
      <p>No community aggregator is accepted as evidence.</p>
    </div>
    <div class="source-grid">
${renderSources()}
    </div>
  </section>
  <section class="method-section" id="method">
    <div class="method-intro">
      <p class="section-kicker">03 / METHOD</p>
      <h2>What “open” means here.</h2>
      <p>There is no universal registry for bug bounties. This index treats completeness as a verifiable process: cover authoritative directories, follow first-party disclosures, and keep uncertainty visible.</p>
    </div>
    <ol class="method-list">
      <li><span>01</span><div><h3>Money is explicit</h3><p>Reward language or a bounty table must be present. Unpaid VDPs are excluded.</p></div></li>
      <li><span>02</span><div><h3>The door is open</h3><p>Public submission must be available now. Private, paused, invite-only, and ended programs are excluded.</p></div></li>
      <li><span>03</span><div><h3>Evidence is primary</h3><p>Accepted evidence is an official platform page or the organization’s own domain.</p></div></li>
      <li><span>04</span><div><h3>Failures remain visible</h3><p>A source outage never silently deletes a program. Permission-gated directories stay labeled as snapshots instead of being crawled against their rules.</p></div></li>
      <li><span>05</span><div><h3>Records stay minimal</h3><p>Platform descriptions, scopes, logos, and reward tables are not reproduced. Follow the official link for current terms.</p></div></li>
    </ol>
  </section>
</main>
<footer>
  <div>
    <span class="footer-mark">B/</span>
    <p>Verify the current scope and rules on the linked program page before testing.</p>
  </div>
  <div class="footer-meta">
    <span>RECORDED ${escapeHtml(new Date(lastRefreshAttemptAt).toISOString().slice(0, 10))}</span>
    <span>EVIDENCE ${escapeHtml(refreshEvidenceId.slice(0, 12))} · 12H SCHEDULE</span>
  </div>
</footer>
<script>${clientScript.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;
}

export function renderNotFound(cssFile: string): string {
  const prefix = new URL(SITE_URL).pathname;
  const head = renderHead({
    title: "Page not found | The Bounty Index",
    cssHref: `${prefix}${cssFile}`,
    iconHref: `${prefix}favicon.svg`,
    appleTouchIconHref: `${prefix}apple-touch-icon.png`,
    robots: "noindex, nofollow",
  });
  return `<!doctype html>
<html lang="en">
<head>
${head}
</head>
<body>
<a href="#directory" class="skip-link">Skip to directory</a>
<main class="not-found">
  <p class="section-kicker">404 / DEAD END</p>
  <h1>This scope doesn’t exist.</h1>
  <p>The page you asked for was never indexed, or the trail went cold. Every listing we do keep lives in the directory.</p>
  <a class="primary-button" href="${escapeHtml(prefix)}">Back to the index <span aria-hidden="true">→</span></a>
</main>
</body>
</html>
`;
}

export function renderSitemap(): string {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
    `<url>`,
    `<loc>${escapeHtml(SITE_URL)}</loc>`,
    `<lastmod>${escapeHtml(lastRefreshAttemptAt)}</lastmod>`,
    `<changefreq>daily</changefreq>`,
    `<priority>1</priority>`,
    `</url>`,
    `</urlset>`,
    ``,
  ].join("\n");
}
