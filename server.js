const express = require("express");
const app = express();
const PORT = process.env.PORT || 4000;

const SOURCE_URL = "http://180.93.114.79:3000/api/history";
const POLL_INTERVAL = 3000;

// ─── State ────────────────────────────────────────────────────────────────────
let cachedData = null;
let lastPhien = null;
let sseClients = [];

// ─── Fetcher ──────────────────────────────────────────────────────────────────
async function fetchSource() {
  try {
    const res = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();

    const newPhien = json?.current?.Phien;
    if (newPhien !== lastPhien) {
      lastPhien = newPhien;
      cachedData = json;
      broadcastSSE(json);
      console.log(`[UPDATE] Phien moi: ${newPhien} — ${json.current.Ket_qua}`);
    }
  } catch (err) {
    console.error(`[FETCH ERROR] ${err.message}`);
  }
}

// ─── SSE Broadcast ────────────────────────────────────────────────────────────
function broadcastSSE(data) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  sseClients = sseClients.filter((c) => !c.destroyed);
  sseClients.forEach((c) => c.write(payload));
}

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  next();
});

// ─── Health check — Render ping /healthz ─────────────────────────────────────
app.get("/healthz", (req, res) => res.send("ok"));
app.get("/", (req, res) => res.json({ status: "live", source: SOURCE_URL, last_phien: lastPhien }));

// ─── Routes ───────────────────────────────────────────────────────────────────
app.get("/api/history", (req, res) => {
  if (!cachedData) return res.status(503).json({ error: "Chua co du lieu, thu lai sau" });
  res.json(cachedData);
});

app.get("/api/tx", (req, res) => {
  if (!cachedData) return res.status(503).json({ error: "Chua co du lieu, thu lai sau" });
  res.json(cachedData.current);
});

app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  if (cachedData) res.write(`data: ${JSON.stringify(cachedData)}\n\n`);

  sseClients.push(res);
  console.log(`[SSE] +1 client — tong: ${sseClients.length}`);

  req.on("close", () => {
    sseClients = sseClients.filter((c) => c !== res);
    console.log(`[SSE] -1 client — con: ${sseClients.length}`);
  });
});

app.get("/api/status", (req, res) => {
  res.json({
    source: SOURCE_URL,
    poll_interval_ms: POLL_INTERVAL,
    last_phien: lastPhien,
    sse_clients: sseClients.length,
    uptime_s: Math.floor(process.uptime()),
  });
});

// ─── Boot ─────────────────────────────────────────────────────────────────────
fetchSource();
setInterval(fetchSource, POLL_INTERVAL);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[LIVE] http://0.0.0.0:${PORT}`);
  console.log(`  /api/history  — mirror nguon`);
  console.log(`  /api/tx       — phien moi nhat`);
  console.log(`  /api/stream   — SSE realtime`);
  console.log(`  /api/status   — debug`);
});
