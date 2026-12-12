// Kleiner TTB-Tracker-Server – ohne externe Abhängigkeiten.
// Liefert index.html aus und speichert die Daten automatisch in data.json.
//
// Start:  node server.js     (dann http://localhost:3000 öffnen)

const http = require("http");
const fs = require("fs/promises");
const path = require("path");

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = __dirname;
const DATA_FILE = path.join(process.env.STATE_DIRECTORY || ROOT, "data.json");

// Startdaten, falls noch keine data.json existiert
const SEED = [
  { name: "Karmesin & Purpur", qty: 1, paid: 59.99, value: 125, link: "https://www.cardmarket.com/en/Pokemon/Products/Elite-Trainer-Boxes/Scarlet-Violet-Koraidon-Elite-Trainer-Box?language=3" },
  { name: "Fatale Flammen TTB", qty: 2, paid: 64.99, value: 114, link: "https://www.cardmarket.com/en/Pokemon/Products/Elite-Trainer-Boxes/Phantasmal-Flames-Pokemon-Center-Elite-Trainer-Box?language=3" },
  { name: "Karmesin & Purpur (Maskerade im Zwielicht)", qty: 2, paid: 64.99, value: 115, link: "https://www.cardmarket.com/en/Pokemon/Products/Elite-Trainer-Boxes/Twilight-Masquerade-Elite-Trainer-Box?language=3" },
  { name: "Erhabene Helden (6er Booster)", qty: 2, paid: 50.00, value: 67, link: "https://www.cardmarket.com/en/Pokemon/Products/Booster-Boxes/Ascended-Heroes-Booster-Bundle?language=3" }
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon"
};

async function readItems() {
  let text;
  try {
    text = await fs.readFile(DATA_FILE, "utf8");
  } catch (err) {
    // Only the first successful save creates the file.
    if (err.code === "ENOENT") return SEED;
    throw err;
  }
  const items = JSON.parse(text);
  if (!Array.isArray(items)) throw new Error("Ungültiges Datenformat");
  return items;
}

async function writeItems(items) {
  // Refuse to overwrite an unreadable or damaged file, even from an older tab.
  await readItems();
  const tmp = DATA_FILE + "." + require("crypto").randomUUID() + ".tmp";
  const file = await fs.open(tmp, "wx", 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify(items, null, 2));
      await file.sync();
    } finally {
      await file.close();
    }
    await fs.rename(tmp, DATA_FILE);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 5_000_000) req.destroy(); // simpler Schutz
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

// Host aus einem Origin-Header; "null" oder Unsinn zaehlt als fremd.
function hostOf(origin) {
  try { return new URL(origin).host; } catch { return null; }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": MIME[".json"] });
  res.end(body);
}

async function serveStatic(res, urlPath) {
  // Pfad absichern: keine Verzeichniswechsel nach oben
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(ROOT, safe === "/" || safe === "\\" ? "index.html" : safe);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end("Forbidden"); }
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Nicht gefunden");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // --- API: Daten lesen/schreiben ---
  if (url.pathname === "/api/items") {
    if (req.method === "GET") {
      try {
        return sendJson(res, 200, await readItems());
      } catch {
        return sendJson(res, 500, { error: "Daten konnten nicht geladen werden" });
      }
    }
    if (req.method === "PUT" || req.method === "POST") {
      // Das Login-Cookie gilt fuer alle *.fabian-social.dev-Seiten: Schreiben nur als JSON
      // (erzwingt bei fremden Seiten einen CORS-Preflight) und nur von dieser Seite selbst.
      const site = req.headers["sec-fetch-site"];
      const origin = req.headers.origin;
      if ((site && site !== "same-origin" && site !== "none") ||
          (origin && hostOf(origin) !== req.headers.host)) {
        return sendJson(res, 403, { ok: false, error: "Anfrage von fremder Seite abgelehnt" });
      }
      if (!(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
        return sendJson(res, 415, { ok: false, error: "Content-Type: application/json erwartet" });
      }
      try {
        const body = await readBody(req);
        const data = JSON.parse(body);
        if (!Array.isArray(data)) throw new Error("Erwarte ein Array");
        try {
          await writeItems(data);
        } catch {
          return sendJson(res, 500, { error: "Speichern fehlgeschlagen" });
        }
        return sendJson(res, 200, { ok: true, count: data.length });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }
    res.writeHead(405); return res.end("Method Not Allowed");
  }

  // --- Statische Dateien (index.html etc.) ---
  if (req.method === "GET") return serveStatic(res, url.pathname);
  res.writeHead(405); res.end("Method Not Allowed");
});

server.listen(PORT, HOST, () => {
  console.log(`TTB-Tracker läuft auf  http://${HOST}:${PORT}`);
  console.log(`Daten werden gespeichert in:  ${DATA_FILE}`);
});
