import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { programs } from "../data/programs.ts";
import { renderIndex, renderNotFound, renderSitemap } from "../site/page.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const defaultOutDir = join(repoRoot, "out");
const publicDir = join(repoRoot, "public");
const stylesPath = join(repoRoot, "site", "styles.css");
const clientPath = join(repoRoot, "site", "client.js");

type BuildSummary = {
  files: number;
  bytes: number;
  rows: number;
};

async function collectFiles(root: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const files: string[] = [];
  for (const entry of entries) {
    const path = prefix ? join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(root, path)));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }
  return files;
}

export async function buildSite(outDir: string = defaultOutDir): Promise<BuildSummary> {
  const [stylesCss, clientScript, publicPaths] = await Promise.all([
    readFile(stylesPath, "utf8"),
    readFile(clientPath, "utf8"),
    collectFiles(publicDir),
  ]);
  const cssName = `styles.${createHash("sha256").update(stylesCss).digest("hex").slice(0, 10)}.css`;
  const outputs = new Map<string, Buffer>([
    ["index.html", Buffer.from(renderIndex(cssName, clientScript), "utf8")],
    ["404.html", Buffer.from(renderNotFound(cssName), "utf8")],
    ["sitemap.xml", Buffer.from(renderSitemap(), "utf8")],
    [cssName, Buffer.from(stylesCss, "utf8")],
  ]);
  for (const path of publicPaths) {
    outputs.set(path, await readFile(join(publicDir, path)));
  }

  const target = resolve(outDir);
  const staging = `${target}.${process.pid}.tmp`;
  await rm(staging, { recursive: true, force: true });
  let bytes = 0;
  try {
    await mkdir(staging, { recursive: true });
    for (const [path, content] of outputs) {
      const destination = join(staging, path);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, content);
      bytes += content.byteLength;
    }
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  return { files: outputs.size, bytes, rows: programs.length };
}

async function main(): Promise<void> {
  if (process.argv.length !== 2) {
    console.error("Usage: node scripts/build-site.ts");
    process.exitCode = 2;
    return;
  }
  const summary = await buildSite();
  console.log(JSON.stringify(summary));
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
