const express = require("express");
const app = express();
const PORT = process.env.PORT || 4000;

const SOURCE_URL = "http://180.93.114.79:3000/api/history";
const POLL_INTERVAL = 3000;

// ─── State ────────────────────────────────────────────────────────────────────
let cachedData = null;
let lastPhien = null;
let sseClients = [];
let fetchErrors = 0;

// ─── Fetcher với retry + debug ────────────────────────────────────────────────
async function fetchSource() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const res = await fetch(SOURCE_URL, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json",
        "Accept-Language": "vi-VN,vi;q=0.9",
        "Referer": "http://180.93.114.79:3000/",
        "Origin": "http://180.93.114.79:3000"
      }
    });

    clearTimeout(timeout);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();

    fetchErrors = 0;
    const newPhien = json?.current?.Phien;

    if (newPhien !== lastPhien) {
      lastPhien = newPhien;
      cachedData = json;
      broadcastSSE(json);
      console.log(`[UPDATE] Phien: ${newPhien} — ${json.current.Ket_qua}`);
    }
  } catch (err) {
    fetchErrors++;
    console.error(`[FETCH ERROR #${fetchErrors}] ${err.message}`);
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

// ─── Routes ───────────────────────────────────────────────────────────────────
app.get("/healthz", (req, res) => res.send("ok"));

app.get("/", (req, res) => {
  res.json({
    status: "live",
    
    last_phien: lastPhien,
    fetch_errors: fetchErrors,
    has_data: cachedData !== null
  });
});

app.get("/api/history", (req, res) => {
  if (!cachedData) return res.status(503).json({
    error: "Chua co du lieu",
    fetch_errors: fetchErrors,
    hint: "Server chua co du lieu, thu lai sau"
  });
  res.json(cachedData);
});

app.get("/api/tx", (req, res) => {
  if (!cachedData) return res.status(503).json({ error: "Chua co du lieu", fetch_errors: fetchErrors });
  res.json(cachedData.current);
});



app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  if (cachedData) res.write(`data: ${JSON.stringify(cachedData)}\n\n`);

  sseClients.push(res);
  req.on("close", () => { sseClients = sseClients.filter((c) => c !== res); });
});

app.get("/api/status", (req, res) => {
  res.json({
    
    poll_interval_ms: POLL_INTERVAL,
    last_phien: lastPhien,
    sse_clients: sseClients.length,
    fetch_errors: fetchErrors,
    has_data: cachedData !== null,
    uptime_s: Math.floor(process.uptime()),
  });
});

// ─── Boot ─────────────────────────────────────────────────────────────────────
fetchSource();
setInterval(fetchSource, POLL_INTERVAL);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[LIVE] http://0.0.0.0:${PORT}`);
});
