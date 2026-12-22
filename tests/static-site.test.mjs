import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { parse } from "parse5";
import test from "node:test";

const sourceIds = [
  "hackerone",
  "bugcrowd",
  "intigriti",
  "yeswehack",
  "hackenproof",
  "immunefi",
  "cantina",
  "sherlock",
  "first-party",
];
const siteUrl = "https://veigapunk.github.io/open-bug-bounties/";

function documentText(root) {
  const values = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node?.nodeName === "#text") values.push(node.value ?? "");
    const children = node?.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return values.join(" ").replace(/\s+/g, " ").trim();
}

function elements(root) {
  const result = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node?.tagName) result.push(node);
    stack.push(...(node?.childNodes ?? []));
  }
  return result;
}

function attr(element, name) {
  return element?.attrs?.find((entry) => entry.name === name)?.value;
}

function classList(element) {
  return (attr(element, "class") ?? "").split(/\s+/).filter(Boolean);
}

function localReferences(document) {
  const references = [];
  for (const element of elements(document)) {
    for (const name of ["href", "src"]) {
      const value = attr(element, name);
      if (!value || value.startsWith("#") || value.startsWith("//")) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(value)) continue;
      references.push(value);
    }
  }
  return references;
}

test("exports a public, standalone Pages site", async () => {
  const [html, evidenceContent] = await Promise.all([
    readFile(new URL("../out/index.html", import.meta.url), "utf8"),
    readFile(new URL("../data/refresh_evidence.json", import.meta.url), "utf8"),
  ]);
  const evidence = JSON.parse(evidenceContent);
  const document = parse(html);
  const text = documentText(document);
  const expectedHealth = evidence.status === "complete" ? "CURRENT" : "DEGRADED";
  const firstParty = evidence.sources.find((source) => source.source_id === "first-party");
  const liveSources = evidence.sources.filter(
    (source) => source.access_mode === "live_public_inventory",
  );
  const freshLiveSources = liveSources.filter((source) => source.complete);
  const failedLiveSources = liveSources.filter((source) => !source.complete);
  const retainedSources = evidence.sources.filter(
    (source) => source.access_mode === "retained_permission_limited",
  );

  assert.match(text, /The Bounty Index/);
  assert.match(text, /source-linked public listings/);
  assert.match(text, /INDEX HEALTH/);
  assert.match(text, new RegExp(`INDEX HEALTH ${expectedHealth}`));
  assert.match(text, new RegExp(`Explore ${evidence.totals.canonical_urls} programs`));
  assert.match(text, new RegExp(`First-party policies ${firstParty.count}`));
  assert.match(html, /EVIDENCE(?:\s|<!--.*?-->)+[a-f0-9]{12}/);
  assert.equal((html.match(/class="source-card"/g) ?? []).length, sourceIds.length);
  assert.doesNotMatch(html, /verified public listings|signin-with-chatgpt|oai-authenticated-user/i);
  assert.match(html, /RECORDED \d{4}-\d{2}-\d{2}/);
  assert.match(text, /Last recorded check/);
  assert.doesNotMatch(text, /Complete live inventories|Last attempt/);
  assert.ok(
    text.includes(`Live inventories refreshed ${freshLiveSources.length} / ${liveSources.length}`),
  );
  assert.ok(text.includes(`Retained snapshots ${retainedSources.length}`));

  const healthBadge = elements(document).find((element) =>
    classList(element).includes("status-open"),
  );
  assert.ok(healthBadge);
  assert.equal(documentText(healthBadge), expectedHealth);
  assert.equal(classList(healthBadge).includes("status-partial"), expectedHealth === "DEGRADED");

  const attemptLabel = elements(document).find(
    (element) => element.tagName === "dt" && documentText(element) === "Last recorded check",
  );
  assert.ok(attemptLabel);
  const attemptValue = attemptLabel.parentNode?.childNodes?.find((node) => node.tagName === "dd");
  assert.equal(attr(attemptValue, "data-attempt"), evidence.attempted_at_utc);

  const rows = elements(document).filter((element) => classList(element).includes("program-row"));
  assert.equal(rows.length, evidence.totals.canonical_urls);
  assert.equal(rows.filter((row) => attr(row, "hidden") !== undefined).length, 0);
  for (const row of rows) {
    assert.ok(attr(row, "data-platform"));
    const reward = attr(row, "data-reward");
    if (reward !== undefined) assert.match(reward, /^-?\d+(?:\.\d+)?$/);
  }

  const scripts = elements(document).filter((element) => element.tagName === "script");
  assert.equal(scripts.length, 2);
  for (const script of scripts) {
    assert.equal(attr(script, "src"), undefined);
    assert.ok(documentText(script).length > 0);
  }

  const sourceCards = elements(document).filter((element) =>
    classList(element).includes("source-card"),
  );
  assert.equal(sourceCards.length, sourceIds.length);
  const cardsByName = new Map();
  for (const card of sourceCards) {
    const heading = elements(card).find((element) => element.tagName === "h3");
    const count = elements(card).find((element) => classList(element).includes("source-count"));
    cardsByName.set(documentText(heading), { card, countText: documentText(count) });
  }
  for (const source of evidence.sources) {
    const entry = cardsByName.get(source.name);
    assert.ok(entry, source.source_id);
    if (source.source_id === "first-party") {
      assert.match(entry.countText, /links checked/);
    } else if (source.access_mode === "retained_permission_limited") {
      assert.match(entry.countText, /snapshot/);
    } else if (source.access_mode === "live_public_inventory") {
      if (source.complete) {
        assert.match(entry.countText, /live/);
      } else {
        assert.match(entry.countText, /refresh failing/);
        const lastGood = source.inventory_at_utc?.slice(0, 10) ?? "date unavailable";
        const failingSince = source.failing_since_utc?.slice(0, 10) ?? "date unavailable";
        assert.ok(
          documentText(entry.card).includes(
            `Last good ${lastGood} · refresh failing since ${failingSince}`,
          ),
        );
      }
    }
  }
  if (failedLiveSources.length > 0) {
    assert.ok(
      text.includes(
        `Failing live sources ${failedLiveSources.map((source) => source.name).join(", ")}`,
      ),
    );
  } else {
    assert.ok(!text.includes("Failing live sources"));
  }

  for (const element of elements(document)) {
    const href = element.attrs?.find((entry) => entry.name === "href")?.value;
    if (!href || !/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    const url = new URL(href);
    assert.equal(url.protocol, "https:", href);
    assert.equal(url.username, "", href);
    assert.equal(url.password, "", href);
    assert.equal(url.port, "", href);
  }
});

test("references only local files that exist in out", async () => {
  const [indexHtml, notFoundHtml] = await Promise.all([
    readFile(new URL("../out/index.html", import.meta.url), "utf8"),
    readFile(new URL("../out/404.html", import.meta.url), "utf8"),
  ]);
  const prefix = new URL(siteUrl).pathname;
  const indexDocument = parse(indexHtml);
  const notFoundDocument = parse(notFoundHtml);
  const indexReferences = localReferences(indexDocument);
  const notFoundReferences = localReferences(notFoundDocument);
  assert.ok(indexReferences.some((reference) => /^styles\.[a-f0-9]{10}\.css$/.test(reference)));
  assert.ok(indexReferences.includes("favicon.svg"));
  assert.ok(indexReferences.includes("apple-touch-icon.png"));
  assert.ok(indexReferences.every((reference) => !reference.startsWith("/")));
  assert.ok(notFoundReferences.length > 0);
  assert.ok(notFoundReferences.every((reference) => reference.startsWith(prefix)));

  for (const reference of [...indexReferences, ...notFoundReferences]) {
    let relative = decodeURIComponent(reference.split(/[?#]/, 1)[0]);
    if (relative.startsWith("/")) {
      assert.ok(relative.startsWith(prefix), reference);
      relative = relative.slice(prefix.length);
    }
    if (relative === "" || relative.endsWith("/")) relative += "index.html";
    assert.ok(!relative.split("/").includes(".."), reference);
    await access(new URL(`../out/${relative}`, import.meta.url));
  }
});

test("publishes a deterministic sitemap from the evidence", async () => {
  const [sitemap, evidenceContent] = await Promise.all([
    readFile(new URL("../out/sitemap.xml", import.meta.url), "utf8"),
    readFile(new URL("../data/refresh_evidence.json", import.meta.url), "utf8"),
  ]);
  const evidence = JSON.parse(evidenceContent);
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(sitemap, /<loc>https:\/\/veigapunk\.github\.io\/open-bug-bounties\/<\/loc>/);
  assert.equal(sitemap.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1], evidence.attempted_at_utc);
  assert.match(sitemap, /<changefreq>daily<\/changefreq>/);
  assert.match(sitemap, /<priority>1<\/priority>/);
});

test("committed refresh evidence reconciles every dataset and source", async () => {
  const evidence = JSON.parse(
    await readFile(new URL("../data/refresh_evidence.json", import.meta.url), "utf8"),
  );
  assert.equal(evidence.schema_version, 2);
  assert.deepEqual(
    evidence.sources.map((source) => source.source_id),
    sourceIds,
  );
  for (const source of evidence.sources) {
    assert.equal(Number.isInteger(source.count), true, source.source_id);
    assert.equal(Array.isArray(source.failure_codes), true, source.source_id);
    if (source.complete) {
      assert.deepEqual(source.failure_codes, [], source.source_id);
    } else {
      assert.ok(source.failure_codes.length > 0, source.source_id);
    }
    if (source.access_mode === "retained_permission_limited") {
      assert.equal(source.complete, false, source.source_id);
      assert.equal(source.status, "policy_limited_snapshot_retained", source.source_id);
    }
  }
  const liveSources = evidence.sources.filter(
    (source) => source.access_mode === "live_public_inventory",
  );
  assert.equal(
    evidence.status,
    liveSources.every((source) => source.complete) ? "complete" : "degraded",
  );
  assert.deepEqual(
    evidence.failed_live_sources,
    liveSources.filter((source) => !source.complete).map((source) => source.source_id),
  );
  assert.equal(
    evidence.coverage.live_inventories_fresh,
    liveSources.filter((source) => source.complete).length,
  );
  for (const source of liveSources) {
    assert.ok(Object.hasOwn(source, "failing_since_utc"), source.source_id);
    assert.ok(
      source.failing_since_utc === null || typeof source.failing_since_utc === "string",
      source.source_id,
    );
    if (source.complete) assert.equal(source.failing_since_utc, null, source.source_id);
  }
  assert.equal(
    evidence.totals.records - evidence.totals.canonical_urls,
    evidence.totals.duplicate_urls,
  );
  assert.equal(
    evidence.totals.live_raw_candidates - evidence.totals.live_deduplicated_candidates,
    evidence.totals.live_duplicates_removed,
  );

  for (const dataset of evidence.datasets) {
    const content = await readFile(new URL(`../${dataset.path}`, import.meta.url), "utf8");
    const parsed = JSON.parse(content);
    assert.equal(parsed.refresh_run_id, evidence.run_id);
    assert.equal(createHash("sha256").update(content).digest("hex"), dataset.sha256);
    const records = dataset.id === "web3" ? parsed.records.length : parsed.programs.length;
    assert.equal(records, dataset.records);
  }

  const evidenceCore = { ...evidence };
  delete evidenceCore.evidence_id;
  assert.equal(
    createHash("sha256").update(JSON.stringify(evidenceCore)).digest("hex"),
    evidence.evidence_id,
  );
});
