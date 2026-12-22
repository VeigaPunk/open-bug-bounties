import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = await readFile(new URL("../.github/workflows/pages.yml", import.meta.url), "utf8");
const job = (name) => workflow.match(new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)+)`, "m"))[1];

test("a push deploys even though its refresh job is skipped", () => {
  assert.match(job("refresh"), /^ {4}if: github\.event_name != 'push'$/m);
  assert.match(job("deploy"), /^ {4}if: \$\{\{ !cancelled\(\) && needs\.build\.result == 'success' \}\}$/m);
});

test("a queued push cannot republish data older than the branch", () => {
  assert.match(job("build"), /^ {10}ref: \$\{\{ needs\.refresh\.outputs\.commit_sha \|\| github\.ref \}\}$/m);
  assert.doesNotMatch(workflow, /github\.sha/);
});
