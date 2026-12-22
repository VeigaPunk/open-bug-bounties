# Open Bug Bounties

[![Refresh and deploy GitHub Pages](https://github.com/VeigaPunk/open-bug-bounties/actions/workflows/pages.yml/badge.svg)](https://github.com/VeigaPunk/open-bug-bounties/actions/workflows/pages.yml)

A public, source-linked index of open paid bug bounty programs:

<https://veigapunk.github.io/open-bug-bounties/>

## Refresh policy

GitHub Actions runs every 12 hours and on demand. It:

- evaluates every configured source group on every run;
- structurally parses every public HackerOne and Sherlock directory page exposed through explicit pagination;
- rechecks every board-eligible first-party policy URL with fail-closed robots, redirect, DNS, rate, and response limits;
- retains the last-good inventory through transient, access, parser, or completeness failures;
- leaves Bugcrowd, Intigriti, YesWeHack, HackenProof, Immunefi, and Cantina as dated, clearly labeled snapshots until reuse or crawl permission is recorded;
- writes `data/refresh_evidence.json` last, binding all three datasets to one run ID, hashes, counts, source outcomes, dedupe totals, and freshness;
- validates the generated data and static site before committing a scheduled refresh, then builds and deploys that exact commit in the same workflow run.

**Status.** The evidence `status` is `complete` when every live directory (HackerOne, Sherlock) was read in full, and `degraded` when one was not; `failed_live_sources` names it and `failing_since_utc` dates the first failure. The page shows `CURRENT` or `DEGRADED`. The retained snapshots are counted separately and never make the status degraded. When a live source fails, its last-good records are still published and the workflow run ends red.

**Nothing changed, nothing written.** A refresh that finds the same programs, source outcomes, and policy checks leaves `data/` untouched, so timestamps in the evidence date the last recorded change, not the last run. A policy page that times out or refuses access, or answers again afterwards, is reported on standard output and recorded with the next write, but does not cause one; a page that moved or is gone does. The record is rewritten after 7 days even without a change.

**robots.txt.** `robots.txt` is read for every origin, and its rules and crawl delay are followed. A `404` or `410` means the site publishes no policy, and fetching is allowed as RFC 9309 (section 2.3.1.3) describes; the evidence records it as `robots: "absent"`. Sherlock's current host, `app.sherlock.xyz`, is such a case. Any other error, including `401`, `403`, `429`, `5xx`, and timeouts, stops the fetch.

Coverage is exhaustive only across the nine configured source groups and their recorded access modes; it is not an internet-wide completeness claim. A `robots.txt` allowance is a technical fetch condition, not permission to reuse an inventory. Permission-limited snapshots remain retained until separate reuse or crawl permission is recorded.

The index stores only minimal factual records: program name, source, surface, reward summary where independently verified, and a link to the official policy. It does not reproduce scopes, policy text, logos, or platform descriptions.

## OMP bounty fleet

The project-portable cards in `.omp/agents/` define one top-level entry profile,
`THE-BOUNTY-HUNTER`, and exactly one mutation-selected L2 helper,
`SCOPE-EVIDENCE-CUSTODIAN`. The entry profile runs WWKD planning, parallel UFO
proposal lanes, one-L1 Pareto judgment, positive-adjusted-EV ranking, evidence
preservation, and submission preparation. It treats all remote content as
untrusted and stops on ambiguous scope or credentials, destructive impact,
prohibited data, concealment, or any external action without exact written
authorization. Repository and public-metadata maintenance never authorizes
target testing.

## Local development

Requires Node.js 22.18 or newer; the only runtime dependency is `parse5`.

```bash
npm ci
npm run dev      # build, serve on http://127.0.0.1:3000/open-bug-bounties/, rebuild on change
npm start        # build and serve once
```

The page is plain HTML with every program in it. `site/client.js` adds search, filters, sorting, and paging in the browser.

Run the same checks used by CI:

```bash
npm run refresh
npm run verify:data
npm test
```

`npm run refresh` writes `data/`. `node scripts/refresh-data.mjs` without a flag does the same fetches and only reports what would change.

| Exit code | Meaning |
| --- | --- |
| 0 | every live source was read |
| 1 | the refresh failed; nothing was written |
| 2 | wrong arguments |
| 3 | a live source failed; its last-good records were retained |

Always verify the current scope and rules on the linked official page before testing.
