import { execFile } from "node:child_process";
import { once } from "node:events";
import { watch } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { SITE_URL } from "../site/page.ts";
import { buildSite } from "./build-site.ts";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const outDir = join(repoRoot, "out");
const buildScriptPath = join(repoRoot, "scripts", "build-site.ts");
const sitePrefix = new URL(SITE_URL).pathname;
const watchDirectories = ["site", "data", "public"].map((name) => join(repoRoot, name));
const WATCH_DEBOUNCE_MS = 100;
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function resolveRequestPath(pathname: string): string | null {
  if (!pathname.startsWith(sitePrefix)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname.slice(sitePrefix.length));
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const candidate = resolve(outDir, decoded);
  if (candidate !== outDir && !candidate.startsWith(`${outDir}${sep}`)) return null;
  return candidate;
}

async function sendNotFound(request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const body = await readFile(join(outDir, "404.html"));
    response.writeHead(404, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": body.byteLength,
    });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(request.method === "HEAD" ? undefined : "Not Found\n");
  }
}

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    response.writeHead(405, {
      Allow: "GET, HEAD",
      "Content-Type": "text/plain; charset=utf-8",
    });
    response.end("Method Not Allowed\n");
    return;
  }
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
  if (pathname === "/" || pathname === sitePrefix.slice(0, -1)) {
    response.writeHead(302, { Location: sitePrefix });
    response.end();
    return;
  }
  let filePath = resolveRequestPath(pathname);
  if (filePath === null) {
    await sendNotFound(request, response);
    return;
  }
  try {
    const info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = join(filePath, "index.html");
    }
  } catch {
    await sendNotFound(request, response);
    return;
  }
  let body: Buffer;
  try {
    body = await readFile(filePath);
  } catch {
    await sendNotFound(request, response);
    return;
  }
  const contentType = contentTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  response.writeHead(200, { "Content-Type": contentType, "Content-Length": body.byteLength });
  response.end(method === "HEAD" ? undefined : body);
}

function startWatching(): void {
  let building = false;
  let pending = false;
  let timer: NodeJS.Timeout | undefined;

  const runBuild = (): void => {
    if (building) {
      pending = true;
      return;
    }
    building = true;
    pending = false;
    execFile(process.execPath, [buildScriptPath], (error, stdout, stderr) => {
      building = false;
      if (error) {
        console.error(`Build failed: ${stderr.trim() || error.message}`);
      } else {
        process.stdout.write(stdout);
      }
      if (pending) {
        pending = false;
        runBuild();
      }
    });
  };

  const scheduleBuild = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      runBuild();
    }, WATCH_DEBOUNCE_MS);
  };

  for (const directory of watchDirectories) {
    watch(directory, { recursive: true }, scheduleBuild).on("error", (error) => {
      console.error(`Watcher error in ${directory}: ${error.message}`);
    });
  }
}

type ServeOptions = {
  port: number;
  watch: boolean;
};

function parseServeOptions(args: string[]): ServeOptions {
  const { values } = parseArgs({
    args,
    options: {
      port: { type: "string", default: "3000" },
      watch: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  if (!/^\d+$/.test(values.port)) {
    throw new Error(`Invalid --port value: ${values.port}`);
  }
  const port = Number(values.port);
  if (port > 65535) {
    throw new Error(`Invalid --port value: ${values.port}`);
  }
  return { port, watch: values.watch };
}

async function main(): Promise<void> {
  let options: ServeOptions;
  try {
    options = parseServeOptions(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Usage: node scripts/serve-site.ts [--port <port>] [--watch]");
    process.exitCode = 2;
    return;
  }
  await buildSite(outDir);
  const server = createServer((request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      if (!response.headersSent) {
        response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      }
      response.end("Internal Server Error\n");
    });
  });
  try {
    server.listen(options.port, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EADDRINUSE") {
      console.error(`Port ${options.port} is already in use on 127.0.0.1.`);
    } else {
      console.error(error instanceof Error ? error.message : String(error));
    }
    process.exitCode = 1;
    return;
  }
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;
  console.log(`http://127.0.0.1:${port}${sitePrefix}`);
  if (options.watch) {
    startWatching();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
