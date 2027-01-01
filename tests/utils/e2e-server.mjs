import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const outDir = path.join(rootDir, "out");
const port = Number(process.env.PORT || 4179);

if (!fs.existsSync(path.join(outDir, "index.html"))) {
  execFileSync("pnpm", ["build"], { cwd: rootDir, stdio: "inherit" });
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveStaticFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const normalized = decoded === "/" ? "/" : decoded.replace(/\/+$/, "");
  if (normalized === "/") {
    const indexFile = path.join(outDir, "index.html");
    return isFile(indexFile) ? indexFile : null;
  }

  const rel = normalized.replace(/^\/+/, "");
  const exact = path.resolve(outDir, rel);
  if (!exact.startsWith(outDir + path.sep)) return null;

  const candidates = [exact, `${exact}.html`, path.join(exact, "index.html")];
  for (const candidate of candidates) {
    if (candidate.startsWith(outDir + path.sep) && isFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
  const pathname = url.pathname;

  if (pathname === "/api/auth/me" && req.method === "GET") {
    return sendJson(res, 200, {
      authenticated: false,
      user: null,
      hasPro: false,
      authReady: true,
      purchaseReady: true,
    });
  }

  if (pathname === "/api/auth/logout" && req.method === "POST") {
    return sendJson(res, 200, { ok: true });
  }

  if (pathname.startsWith("/api/")) {
    return sendJson(res, 401, {
      error: "Sign in required",
      code: "UNAUTHORIZED",
    });
  }

  const filePath = resolveStaticFile(pathname);
  if (filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const data = fs.readFileSync(filePath);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": data.length,
    });
    res.end(req.method === "HEAD" ? undefined : data);
    return;
  }

  const notFound = path.join(outDir, "404.html");
  if (isFile(notFound)) {
    const data = fs.readFileSync(notFound);
    res.writeHead(404, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": data.length,
    });
    res.end(req.method === "HEAD" ? undefined : data);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not Found");
});

server.listen(port, "127.0.0.1", () => {
  console.log(`E2E static server listening on http://127.0.0.1:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
