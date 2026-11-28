const express = require("express");
const app = express();
const PORT = process.env.PORT || 4000;

const SOURCE_URL = "http://180.93.114.79:3000/api/history";
const POLL_INTERVAL = 3000; // ms — poll mỗi 3 giây

// ─── State ────────────────────────────────────────────────────────────────────
let cachedData = null;
let lastPhien = null;
let sseClients = []; // danh sách SSE connections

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
      console.log(`[UPDATE] Phiên mới: ${newPhien} — ${json.current.Ket_qua}`);
    }
  } catch (err) {
    console.error(`[FETCH ERROR] ${err.message}`);
  }
}

// ─── SSE Broadcast ────────────────────────────────────────────────────────────
function broadcastSSE(data) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  sseClients = sseClients.filter((client) => !client.destroyed);
  sseClients.forEach((client) => client.write(payload));
}

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  next();
});

// ─── Routes ───────────────────────────────────────────────────────────────────

// /api/history — mirror y chang API nguồn
app.get("/api/history", (req, res) => {
  if (!cachedData) {
    return res.status(503).json({ error: "Chưa có dữ liệu, thử lại sau" });
  }
  res.json(cachedData);
});

// /api/tx — chỉ trả current (phiên mới nhất)
app.get("/api/tx", (req, res) => {
  if (!cachedData) {
    return res.status(503).json({ error: "Chưa có dữ liệu, thử lại sau" });
  }
  res.json(cachedData.current);
});

// /api/stream — SSE, push realtime khi có phiên mới
app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  // gửi data hiện tại ngay khi connect
  if (cachedData) {
    res.write(`data: ${JSON.stringify(cachedData)}\n\n`);
  }

  sseClients.push(res);
  console.log(`[SSE] Client kết nối — tổng: ${sseClients.length}`);

  req.on("close", () => {
    sseClients = sseClients.filter((c) => c !== res);
    console.log(`[SSE] Client ngắt — còn: ${sseClients.length}`);
  });
});

// /api/status — info nhanh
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
fetchSource(); // lần đầu ngay khi khởi động
setInterval(fetchSource, POLL_INTERVAL);

app.listen(PORT, () => {
  console.log(`[LIVE] Server chạy tại http://localhost:${PORT}`);
  console.log(`  GET /api/history  — mirror y chang nguồn`);
  console.log(`  GET /api/tx       — phiên mới nhất (current)`);
  console.log(`  GET /api/stream   — SSE realtime push`);
  console.log(`  GET /api/status   — trạng thái server`);
});
