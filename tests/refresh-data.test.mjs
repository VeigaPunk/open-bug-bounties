import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  CONFIGURED_SOURCE_IDS,
  EXIT,
  SOURCE_DEFINITIONS,
  RefreshError,
  crawlPaginatedInventory,
  findNextPage,
  independentEligibilityReason,
  isPublicAddress,
  materialChange,
  parseHackerOnePage,
  parseSherlockPage,
  reconcileLiveRecords,
  robotsDecision,
  robotsTextForResponse,
  validateNetworkUrl,
  verifyGeneration,
} from "../scripts/refresh-data.mjs";

function document(body) {
  return `<!doctype html><html><body>${body}</body></html>`;
}

function hackerOneCard({ index, handle, name, offers = true }) {
  return `<a class="bug-bounty-list-item" data-item="${index}" data-item-name=" ${name} " href="https://hackerone.com/${handle}">
    <span class="bug-bounty-list-item-name">${name}</span>
    <span class="bug-bounty-list-item-meta-item ${offers ? "bounties" : "disclosure"}">${offers ? "Offers bounties" : "Disclosure only"}</span>
  </a>`;
}
function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function generationFixture() {
  const runId = "refresh-20260829T120000000Z";
  const independent = { refresh_run_id: runId, programs: [] };
  const platform = { refresh_run_id: runId, programs: [] };
  const web3 = { refresh_run_id: runId, records: [] };
  const serialized = Object.fromEntries(
    Object.entries({ independent, platform, web3 }).map(([id, value]) => [
      id,
      `${JSON.stringify(value)}\n`,
    ]),
  );
  const evidence = {
    schema_version: 2,
    run_id: runId,
    status: "degraded",
    failed_live_sources: ["hackerone", "sherlock"],
    totals: {
      records: 0,
      canonical_urls: 0,
      duplicate_urls: 0,
      independent_configured: 0,
      independent_eligible: 0,
    },
    datasets: [
      {
        id: "independent",
        path: "data/independent_programs.json",
        records: 0,
        sha256: sha256(serialized.independent),
      },
      {
        id: "platform",
        path: "data/platform_programs.json",
        records: 0,
        sha256: sha256(serialized.platform),
      },
      {
        id: "web3",
        path: "data/web3_programs.json",
        records: 0,
        sha256: sha256(serialized.web3),
      },
    ],
    sources: CONFIGURED_SOURCE_IDS.map((source_id) => ({
      source_id,
      access_mode:
        source_id === "hackerone" || source_id === "sherlock"
          ? "live_public_inventory"
          : source_id === "first-party"
            ? "public_policy_checks"
            : "retained_permission_limited",
      count: 0,
      complete: false,
    })),
  };
  evidence.evidence_id = sha256(JSON.stringify(evidence));
  return { input: { independent, platform, web3, evidence }, serialized };
}

test("HackerOne parser keeps only source-valid bounty cards", () => {
  const html = document(
    `${hackerOneCard({ index: 1, handle: "alpha", name: "Alpha &amp; Co" })}
     ${hackerOneCard({ index: 2, handle: "beta", name: "Beta", offers: false })}`,
  );
  const parsed = parseHackerOnePage(html);
  assert.deepEqual(parsed.records, [
    { id: "hackerone:alpha", name: "Alpha & Co", url: "https://hackerone.com/alpha" },
  ]);
  assert.equal(parsed.directoryItems, 2);
  assert.equal(parsed.rawCount, 1);
  assert.equal(parsed.nextUrl, null);
});

test("HackerOne parser rejects off-source links and incomplete card sequences", () => {
  const hostile = document(
    `<a class="bug-bounty-list-item" data-item="1" data-item-name="Hostile" href="https://example.test/hostile">
      <span class="bug-bounty-list-item-name">Hostile</span>
      <span class="bug-bounty-list-item-meta-item bounties">Offers bounties</span>
    </a>`,
  );
  assert.throws(() => parseHackerOnePage(hostile), (error) => error.code === "hackerone_program_url_invalid");

  const gap = document(
    `${hackerOneCard({ index: 1, handle: "alpha", name: "Alpha" })}
     ${hackerOneCard({ index: 3, handle: "gamma", name: "Gamma" })}`,
  );
  assert.throws(() => parseHackerOnePage(gap), (error) => error.code === "hackerone_card_index_gap");
  const bidi = document(
    hackerOneCard({ index: 1, handle: "bidi", name: "Safe\u202Eevil" }),
  );
  assert.throws(
    () => parseHackerOnePage(bidi),
    (error) => error.code === "text_contains_control_character",
  );
});

function sherlockRow({ id, name, size = "100,000 USDC", date = "Jul 6" }) {
  return `<li><a href="/bug-bounties/${id}"><span><img alt=""/><span>${name}</span></span><span>${size}</span><span>${date}</span></a></li>`;
}

test("Sherlock parser reads list rows and ignores repeated featured cards", () => {
  const html = document(`
    <ul>
      ${sherlockRow({ id: 56, name: "Gamma" })}
      ${sherlockRow({ id: 355, name: "Puffer", size: "1,000,000 USDC" })}
    </ul>
    <div>
      <a href="/bug-bounties/355"><span><img alt=""/><span>Puffer</span></span><span>1M USDC</span></a>
      <a href="/bug-bounties/56"><span>Gamma</span></a>
    </div>
    <a href="/bug-bounties?category=lending">Lending</a>
    <a href="/bug-bounties">All</a>
  `);
  const parsed = parseSherlockPage(html);
  assert.equal(parsed.rawCount, 2);
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.directoryItems, 2);
  assert.equal(parsed.nextUrl, null);
  assert.deepEqual(parsed.records, [
    {
      id: "sherlock:56",
      name: "Gamma",
      url: "https://app.sherlock.xyz/bug-bounties/56",
    },
    {
      id: "sherlock:355",
      name: "Puffer",
      url: "https://app.sherlock.xyz/bug-bounties/355",
    },
  ]);
});

test("Sherlock parser keeps only rows with explicit money and requires rows for featured cards", () => {
  const withMissingSize = document(`
    <ul>
      ${sherlockRow({ id: 1, name: "Alpha", size: "50,000 USDC" })}
      ${sherlockRow({ id: 2, name: "Hidden", size: "" })}
      ${sherlockRow({ id: 3, name: "Zero", size: "0 USDC" })}
    </ul>
  `);
  const parsed = parseSherlockPage(withMissingSize);
  assert.equal(parsed.rawCount, 1);
  assert.equal(parsed.directoryItems, 3);
  assert.deepEqual(parsed.records, [
    {
      id: "sherlock:1",
      name: "Alpha",
      url: "https://app.sherlock.xyz/bug-bounties/1",
    },
  ]);

  const noRecords = document(`<ul>${sherlockRow({ id: 2, name: "Hidden", size: "" })}</ul>`);
  assert.throws(
    () => parseSherlockPage(noRecords),
    (error) => error.code === "sherlock_cards_missing",
  );

  const cardOutsideList = document(`
    <ul>${sherlockRow({ id: 1, name: "Alpha" })}</ul>
    <div><a href="/bug-bounties/99"><span><img alt=""/><span>Orphan</span></span><span>1 USDC</span></a></div>
  `);
  assert.throws(
    () => parseSherlockPage(cardOutsideList),
    (error) => error.code === "sherlock_card_outside_list",
  );

  const shortRow = document(
    `<ul><li><a href="/bug-bounties/1"><span>Alpha</span><span>1 USDC</span></a></li></ul>`,
  );
  assert.throws(
    () => parseSherlockPage(shortRow),
    (error) => error.code === "sherlock_row_invalid",
  );

  for (const href of [
    "/bug-bounties/abc",
    "https://audits.sherlock.xyz/bug-bounties/56",
  ]) {
    const malformed = document(`<ul><li><a href="${href}"><span>A</span><span>1 USDC</span><span>Jul 6</span></a></li></ul>`);
    assert.throws(
      () => parseSherlockPage(malformed),
      (error) => error.code === "sherlock_program_url_invalid",
    );
  }
});

test("host-move churn compares names while a genuinely new inventory is rejected", () => {
  const movedDirectory = SOURCE_DEFINITIONS.Sherlock.directoryUrl;
  const previous = [
    {
      id: "sherlock:1",
      name: "Alpha",
      url: "https://audits.sherlock.xyz/bug-bounties/1",
      directory_url: "https://audits.sherlock.xyz/bug-bounties",
    },
    {
      id: "sherlock:2",
      name: "Beta",
      url: "https://audits.sherlock.xyz/bug-bounties/2",
      directory_url: "https://audits.sherlock.xyz/bug-bounties",
    },
  ];
  const candidate = [
    { id: "sherlock:10", name: "alpha", url: `${movedDirectory}/10` },
    { id: "sherlock:20", name: "Beta", url: `${movedDirectory}/20` },
  ];
  const drift = reconcileLiveRecords(previous, candidate, SOURCE_DEFINITIONS.Sherlock);
  assert.equal(drift.churn, 0);
  assert.equal(drift.added.length, 2);
  assert.equal(drift.removed.length, 2);
  assert.deepEqual(drift.added, candidate.map((record) => record.url).sort());

  const different = [
    { id: "sherlock:30", name: "Gamma", url: `${movedDirectory}/30` },
    { id: "sherlock:40", name: "Delta", url: `${movedDirectory}/40` },
  ];
  assert.throws(
    () => reconcileLiveRecords(previous, different, SOURCE_DEFINITIONS.Sherlock),
    (error) => error.code === "candidate_inventory_implausible_churn",
  );
});

test("pagination follows one explicit next link and deduplicates by canonical URL", async () => {
  const firstUrl = SOURCE_DEFINITIONS.HackerOne.directoryUrl;
  const secondUrl = `${firstUrl}?page=2`;
  const pages = new Map([
    [
      firstUrl,
      document(
        `${hackerOneCard({ index: 1, handle: "alpha", name: "Alpha" })}
         <a rel="next" href="?page=2">Next</a>`,
      ),
    ],
    [secondUrl, document(hackerOneCard({ index: 2, handle: "beta", name: "Beta" }))],
  ]);
  const crawled = await crawlPaginatedInventory({
    definition: SOURCE_DEFINITIONS.HackerOne,
    parser: parseHackerOnePage,
    fetchPage: async (url) => pages.get(url),
  });
  assert.equal(crawled.pages.length, 2);
  assert.equal(crawled.rawCount, 2);
  assert.equal(crawled.deduplicatedCount, 2);
  assert.equal(crawled.duplicatesRemoved, 0);
  assert.deepEqual(crawled.records.map((record) => record.id), ["hackerone:alpha", "hackerone:beta"]);
});

test("pagination rejects ambiguity, cycles, and page-cap exhaustion", async () => {
  const pageUrl = SOURCE_DEFINITIONS.HackerOne.directoryUrl;
  const ambiguous = document(
    `<a rel="next" href="?page=2">Next</a><a aria-label="Next" href="?page=3">More</a>`,
  );
  assert.throws(() => findNextPage(ambiguous, pageUrl), (error) => error.code === "pagination_next_ambiguous");

  const cyclingParser = () => ({
    records: [{ id: "hackerone:alpha", name: "Alpha", url: "https://hackerone.com/alpha" }],
    rawCount: 1,
    directoryItems: 1,
    nextUrl: pageUrl,
  });
  await assert.rejects(
    crawlPaginatedInventory({
      definition: SOURCE_DEFINITIONS.HackerOne,
      parser: cyclingParser,
      fetchPage: async () => document("ok"),
    }),
    (error) => error.code === "pagination_cycle",
  );
  await assert.rejects(
    crawlPaginatedInventory({
      definition: SOURCE_DEFINITIONS.HackerOne,
      parser: () => ({ ...cyclingParser(), nextUrl: `${pageUrl}?page=2` }),
      fetchPage: async () => document("ok"),
      maxPages: 1,
    }),
    (error) => error.code === "pagination_page_cap",
  );
});

test("robotsTextForResponse treats missing policy as allowed and other failures as unavailable", () => {
  const robots = "User-agent: *\nDisallow: /private";
  const published = {
    status: 200,
    headers: { contentType: "text/plain; charset=utf-8" },
    body: robots,
  };
  assert.equal(robotsTextForResponse(published), robots);
  for (const status of [404, 410]) {
    assert.equal(
      robotsTextForResponse({
        status,
        headers: { contentType: "text/html; charset=utf-8" },
        body: "<html>Not found</html>",
      }),
      "",
    );
  }
  for (const status of [401, 403, 429, 500]) {
    assert.throws(
      () => robotsTextForResponse({ status, headers: { contentType: "text/plain" }, body: "" }),
      (error) => error instanceof RefreshError && error.code === "robots_unavailable",
    );
  }
  assert.throws(
    () =>
      robotsTextForResponse({
        status: 200,
        headers: { contentType: "text/html; charset=utf-8" },
        body: "<!doctype html><title>Home</title>",
      }),
    (error) => error instanceof RefreshError && error.code === "robots_invalid",
  );
});

function materialFixture() {
  return {
    independent: { programs: [] },
    platform: { programs: [] },
    web3: { records: [] },
    evidence: {
      schema_version: 2,
      run_id: "refresh-20261221T000000000Z",
      attempted_at_utc: "2026-12-21T00:00:00.000Z",
      status: "complete",
      failed_live_sources: [],
      sources: [
        {
          source_id: "hackerone",
          directory_url: "https://www.hackerone.com/bug-bounty-programs",
          access_mode: "live_public_inventory",
          parser_version: "hackerone-cards/v1",
          robots: "published",
          complete: true,
          retention: null,
          failure_codes: [],
          drift: { added: [], removed: [], churn: 0 },
          pages: [{ index: 1, url: "https://www.hackerone.com/bug-bounty-programs", bytes: 10, sha256: "a".repeat(64) }],
        },
        {
          source_id: "sherlock",
          directory_url: "https://app.sherlock.xyz/bug-bounties",
          access_mode: "live_public_inventory",
          parser_version: "sherlock-list/v2",
          robots: "absent",
          complete: true,
          retention: null,
          failure_codes: [],
          drift: { added: [], removed: [], churn: 0 },
          pages: [],
        },
        {
          source_id: "first-party",
          directory_url:
            "https://github.com/VeigaPunk/open-bug-bounties/blob/main/data/independent_programs.json",
          access_mode: "public_policy_checks",
          complete: true,
          retention: "Failed or missing checks never remove a listing automatically.",
          failure_codes: [],
          pages: [
            {
              id: "alpha",
              url: "https://alpha.test/security",
              attempted_at_utc: "2026-12-21T00:00:00.000Z",
              status: "reachable",
              http_status: 200,
            },
            {
              id: "beta",
              url: "https://beta.test/security",
              attempted_at_utc: "2026-12-21T00:00:00.000Z",
              status: "reachable",
              http_status: 206,
            },
          ],
        },
      ],
    },
  };
}

test("materialChange ignores volatile fields and transient failures", () => {
  const previous = materialFixture();
  const now = new Date("2026-12-21T12:00:00.000Z");
  const volatile = structuredClone(previous);
  volatile.evidence.run_id = "refresh-20261221T060000000Z";
  volatile.evidence.attempted_at_utc = "2026-12-21T06:00:00.000Z";
  volatile.evidence.evidence_id = "f".repeat(64);
  volatile.evidence.datasets = [{ id: "independent", sha256: "b".repeat(64) }];
  volatile.evidence.coverage = { complete_sources: 2 };
  volatile.evidence.totals = { records: 5 };
  volatile.evidence.sources[0].attempted_at_utc = "2026-12-21T06:00:00.000Z";
  volatile.evidence.sources[0].checked_at_utc = "2026-12-21T06:00:00.000Z";
  volatile.evidence.sources[0].inventory_at_utc = "2026-12-21T06:00:00.000Z";
  volatile.evidence.sources[0].pages[0].fetched_at_utc = "2026-12-21T06:00:00.000Z";
  volatile.evidence.sources[0].pages[0].bytes = 999;
  volatile.evidence.sources[0].pages[0].sha256 = "c".repeat(64);
  volatile.evidence.sources[0].drift = { added: ["https://hackerone.com/new"], removed: [], churn: 0.1 };
  volatile.evidence.sources[2].complete = false;
  volatile.evidence.sources[2].failure_codes = ["network_request_timeout"];
  volatile.evidence.sources[2].pages[0].attempted_at_utc = "2026-12-21T06:00:00.000Z";
  volatile.evidence.sources[2].pages[0].http_status = 206;
  assert.equal(materialChange(previous, volatile, now), null);

  const timeout = structuredClone(previous);
  timeout.evidence.sources[2].complete = false;
  timeout.evidence.sources[2].failure_codes = ["network_request_timeout"];
  timeout.evidence.sources[2].pages[0] = {
    id: "alpha",
    url: "https://alpha.test/security",
    attempted_at_utc: "2026-12-21T12:00:00.000Z",
    status: "network_request_timeout",
  };
  assert.equal(materialChange(previous, timeout, now), null);

  const http500 = structuredClone(previous);
  http500.evidence.sources[2].pages[0] = {
    id: "alpha",
    url: "https://alpha.test/security",
    attempted_at_utc: "2026-12-21T12:00:00.000Z",
    status: "http_error",
    http_status: 503,
  };
  assert.equal(materialChange(previous, http500, now), null);

  const recovered = structuredClone(timeout);
  recovered.evidence.sources[2].complete = true;
  recovered.evidence.sources[2].failure_codes = [];
  recovered.evidence.sources[2].pages[0] = {
    id: "alpha",
    url: "https://alpha.test/security",
    attempted_at_utc: "2026-12-21T12:00:00.000Z",
    status: "reachable",
    http_status: 206,
  };
  assert.equal(materialChange(timeout, recovered, now), null);
  const missing = structuredClone(recovered);
  missing.evidence.sources[2].pages[0].status = "missing";
  assert.equal(materialChange(timeout, missing, now), "policy_check");
  assert.equal(materialChange(missing, recovered, now), "policy_check");

  const http400 = structuredClone(http500);
  http400.evidence.sources[2].pages[0].http_status = 400;
  assert.equal(materialChange(previous, http400, now), "policy_check");
});

test("materialChange reports schema, inventory, source, and heartbeat changes", () => {
  const previous = materialFixture();
  const now = new Date("2026-12-21T12:00:00.000Z");

  const schema = structuredClone(previous);
  schema.evidence.schema_version = 1;
  assert.equal(materialChange(previous, schema, now), "schema");

  for (const [dataset, field] of [
    ["independent", "programs"],
    ["platform", "programs"],
    ["web3", "records"],
  ]) {
    const inventory = structuredClone(previous);
    inventory[dataset][field].push({ id: "new" });
    assert.equal(materialChange(previous, inventory, now), "inventory");
  }

  const failedLive = structuredClone(previous);
  failedLive.evidence.sources[0].complete = false;
  assert.equal(materialChange(previous, failedLive, now), "source");

  const changedParser = structuredClone(previous);
  changedParser.evidence.sources[0].parser_version = "hackerone-cards/v2";
  assert.equal(materialChange(previous, changedParser, now), "source");

  const same = structuredClone(previous);
  const attempted = Date.parse(previous.evidence.attempted_at_utc);
  assert.equal(
    materialChange(previous, same, new Date(attempted + 6 * 24 * 60 * 60 * 1000)),
    null,
  );
  assert.equal(
    materialChange(previous, same, new Date(attempted + 7 * 24 * 60 * 60 * 1000)),
    "heartbeat",
  );
});

test("robots rules use the named agent, wildcard matching, and Allow tie precedence", () => {
  const text = `
User-agent: *
Disallow: /

User-agent: OpenBugBountiesIndex
Disallow: /private*
Allow: /private/public$
Crawl-delay: 2
`;
  assert.deepEqual(robotsDecision(text, "/private/public"), {
    allowed: true,
    crawlDelaySeconds: 2,
    matched: { kind: "allow", pattern: "/private/public$" },
  });
  assert.equal(robotsDecision(text, "/private/other").allowed, false);
  assert.equal(robotsDecision(text, "/public").allowed, true);
  assert.equal(
    robotsDecision("User-agent: *\nDisallow: /a*b*c$", "/axbyc").allowed,
    false,
  );
  assert.throws(
    () =>
      robotsDecision(
        `User-agent: *\nDisallow: /${"*a".repeat(65)}`,
        "/aaaaaaaa",
      ),
    (error) => error.code === "robots_invalid",
  );
});

test("network boundary rejects schemes, credentials, IP literals, and private resolutions", () => {
  assert.equal(validateNetworkUrl("https://example.com/security").hostname, "example.com");
  for (const value of [
    "http://example.com/security",
    "https://user:secret@example.com/security",
    "https://127.0.0.1/security",
    "https://[::1]/security",
    "https://example.com:444/security",
  ]) {
    assert.throws(() => validateNetworkUrl(value), RefreshError);
  }
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "::1",
    "fc00::1",
    "2001:2::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "3fff::1",
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress("1.1.1.1"), true);
  assert.equal(isPublicAddress("2001:4860:4860::8888"), true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
});

test("first-party eligibility is explicit and never inferred from reachability", () => {
  const eligible = {
    status: "active",
    confidence: "high",
    participation: "public",
    paid_status: "cash",
  };
  assert.equal(independentEligibilityReason(eligible), null);
  assert.equal(
    independentEligibilityReason({ ...eligible, participation: "public_needs_confirmation" }),
    "participation_needs_confirmation",
  );
  assert.equal(independentEligibilityReason({ ...eligible, paid_status: "unpaid" }), "paid_reward_not_explicit");
});

test("generation verifier rejects mixed, substituted, and unbound evidence", () => {
  const { input, serialized } = generationFixture();
  assert.equal(verifyGeneration(input, serialized), true);
  assert.throws(
    () =>
      verifyGeneration(
        { ...input, web3: { ...input.web3, refresh_run_id: "refresh-20260829T120000001Z" } },
        serialized,
      ),
    (error) => error.code === "generation_id_mismatch",
  );
  const substitutedSources = input.evidence.sources.map((source) => ({ ...source }));
  substitutedSources[0].source_id = "shadow-source";
  assert.throws(
    () =>
      verifyGeneration(
        { ...input, evidence: { ...input.evidence, sources: substitutedSources } },
        serialized,
      ),
    (error) => error.code === "source_coverage_mismatch",
  );
  assert.throws(
    () =>
      verifyGeneration(
        {
          ...input,
          evidence: {
            ...input.evidence,
            datasets: [
              input.evidence.datasets[0],
              input.evidence.datasets[0],
              input.evidence.datasets[2],
            ],
          },
        },
        serialized,
      ),
    (error) => error.code === "dataset_coverage_mismatch",
  );
  const missingDigest = { ...input.evidence };
  delete missingDigest.evidence_id;
  assert.throws(
    () => verifyGeneration({ ...input, evidence: missingDigest }, serialized),
    (error) => error.code === "evidence_hash_mismatch",
  );
  assert.throws(
    () =>
      verifyGeneration(
        { ...input, evidence: { ...input.evidence, failed_live_sources: [] } },
        serialized,
      ),
    (error) => error.code === "generation_status_mismatch",
  );
  assert.throws(
    () =>
      verifyGeneration(
        { ...input, evidence: { ...input.evidence, status: "complete" } },
        serialized,
      ),
    (error) => error.code === "generation_status_mismatch",
  );
});

test("pagination rejects unproved terminals and query-order cycles", async () => {
  const pageUrl = SOURCE_DEFINITIONS.HackerOne.directoryUrl;
  assert.throws(
    () => findNextPage(document(`<nav class="pagination"><a href="?page=2">2</a></nav>`), pageUrl),
    (error) => error.code === "pagination_terminal_unproved",
  );

  let page = 0;
  await assert.rejects(
    crawlPaginatedInventory({
      definition: SOURCE_DEFINITIONS.HackerOne,
      parser: () => ({
        records: [
          {
            id: `hackerone:page-${page}`,
            name: `Page ${page}`,
            url: `https://hackerone.com/page-${page}`,
          },
        ],
        rawCount: 1,
        directoryItems: 1,
        nextUrl:
          page++ === 0
            ? `${pageUrl}?b=2&a=1`
            : `${pageUrl}?a=1&b=2`,
      }),
      fetchPage: async () => document("fixture"),
    }),
    (error) => error.code === "pagination_cycle",
  );
});

test("pagination retains failure instead of promoting an incomplete second page", async () => {
  const first = document(
    `${hackerOneCard({ index: 1, handle: "alpha", name: "Alpha" })}
     <a rel="next" href="?page=2">Next</a>`,
  );
  await assert.rejects(
    crawlPaginatedInventory({
      definition: SOURCE_DEFINITIONS.HackerOne,
      parser: parseHackerOnePage,
      fetchPage: async (_url, index) => {
        if (index === 1) throw new RefreshError("fixture_page_failure");
        return first;
      },
    }),
    (error) => error.code === "fixture_page_failure",
  );
});

const refreshScriptPath = fileURLToPath(new URL("../scripts/refresh-data.mjs", import.meta.url));

test("CLI rejects invalid, duplicate, and conflicting flags as usage errors", () => {
  for (const args of [["--bogus"], ["--dry-run"], ["--verify", "--write"], ["--write", "--write"]]) {
    const result = spawnSync(process.execPath, [refreshScriptPath, ...args], {
      encoding: "utf8",
    });
    assert.equal(result.status, EXIT.usage, args.join(" "));
    const payload = JSON.parse(result.stderr);
    assert.equal(payload.status, "failed");
    assert.equal(payload.error_code, "usage");
    assert.equal(typeof payload.message, "string");
    assert.ok(payload.message.length > 0);
  }
});

test("pagination never follows a discovered URL outside the configured origin", async () => {
  const hostile = document(
    `${hackerOneCard({ index: 1, handle: "alpha", name: "Alpha" })}
     <a rel="next" href="https://example.test/page-2">Next</a>`,
  );
  await assert.rejects(
    crawlPaginatedInventory({
      definition: SOURCE_DEFINITIONS.HackerOne,
      parser: parseHackerOnePage,
      fetchPage: async () => hostile,
    }),
    (error) => error.code === "directory_origin_not_allowed",
  );
});
