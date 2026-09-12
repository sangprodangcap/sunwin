"use strict";
const https  = require("https");
const http   = require("http");
const fs     = require("fs");

const SOURCE_URL  = process.env.SOURCE_URL || "https://amongst-plots-called-dining.trycloudflare.com/api/tx";
const PORT        = process.env.PORT || 3000;
const HISTORY_FILE = "history.json";
const HISTORY_MAX = 1000;
const POLL_MS     = 800;   // poll nhanh — phát hiện phiên mới ngay

// ═══════════════════════════════════════════
//  HISTORY — tự lưu vào file
// ═══════════════════════════════════════════
let history = [];

function saveHistory() {
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history));
  } catch (_) {}
}

function loadHistory() {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return;
    const saved = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
    if (Array.isArray(saved)) {
      history = saved.slice(0, HISTORY_MAX);
      console.log(`[📂] Đã tải ${history.length} phiên từ file`);
    }
  } catch (_) {}
}

// ═══════════════════════════════════════════
//  FETCH + INGEST
//  API nguồn chỉ trả 1 phiên mới nhất:
//  { phien, ket_qua, tong, xuc_xac_1, xuc_xac_2, xuc_xac_3, thoi_gian }
// ═══════════════════════════════════════════
let lastPhien = null;

function fetchSource() {
  return new Promise((resolve, reject) => {
    const u   = new URL(SOURCE_URL);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.get(SOURCE_URL, {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" }
    }, (res) => {
      let raw = "";
      res.on("data", c => raw += c);
      res.on("end", () => {
        try   { resolve(JSON.parse(raw)); }
        catch { resolve(null); }
      });
    });
    req.on("error", () => resolve(null));
    req.setTimeout(6000, () => { req.destroy(); resolve(null); });
  });
}

function parseItem(s) {
  if (!s || typeof s !== "object") return null;
  const phien = String(s.phien ?? s.session ?? s.id ?? "");
  if (!phien || phien === "null") return null;

  const d1 = Number(s.xuc_xac_1 ?? s.d1 ?? 0);
  const d2 = Number(s.xuc_xac_2 ?? s.d2 ?? 0);
  const d3 = Number(s.xuc_xac_3 ?? s.d3 ?? 0);
  if (![d1, d2, d3].every(x => x >= 1 && x <= 6)) return null;

  const tong = Number(s.tong ?? s.total ?? (d1 + d2 + d3));

  const raw = String(s.ket_qua ?? s.result ?? s.type ?? "").toUpperCase();
  let type;
  if      (raw.includes("T\u00C0I") || raw.includes("TAI") || raw === "T" || raw === "1") type = "T";
  else if (raw.includes("X\u1EC8U") || raw.includes("XIU") || raw === "X" || raw === "0") type = "X";
  else type = tong >= 11 ? "T" : "X";

  const thoi_gian = s.thoi_gian ?? s.time ?? "";
  return { phien, d1, d2, d3, tong, type, thoi_gian };
}

async function poll() {
  const raw = await fetchSource();
  if (!raw) return false;

  // Nguồn có thể trả single object hoặc array — handle cả hai
  const items = Array.isArray(raw) ? raw
    : raw.data ? raw.data
    : [raw];

  let newCount = 0;
  const existing = new Set(history.map(h => h.phien));

  for (const item of items) {
    const parsed = parseItem(item);
    if (!parsed) continue;
    if (existing.has(parsed.phien)) continue;

    // Phiên mới — prepend vào đầu
    history.unshift(parsed);
    existing.add(parsed.phien);
    newCount++;

    if (parsed.phien !== lastPhien) {
      lastPhien = parsed.phien;
      const typeStr = parsed.type === "T" ? "Tài" : "Xỉu";
      console.log(`[🎲 #${parsed.phien}] ${parsed.d1}-${parsed.d2}-${parsed.d3}=${parsed.tong} ${typeStr}`);
    }
  }

  if (newCount > 0) {
    if (history.length > HISTORY_MAX) history = history.slice(0, HISTORY_MAX);
    saveHistory();
  }
  return newCount > 0;
}

// ═══════════════════════════════════════════
//  THUẬT TOÁN — 4 CÁI ĐƠN GIẢN NHẤT
// ═══════════════════════════════════════════
const MIN_N  = 6;   // số mẫu tối thiểu để tính
const MIN_WR = 0.54; // ngưỡng win rate tối thiểu

// A1: MARKOV BẬC 1-3
// Tìm chuỗi k phiên gần nhất trong lịch sử → xem kết quả tiếp theo là gì
function markov(seq, order) {
  if (seq.length < order + MIN_N + 1) return null;

  const key = seq.slice(0, order).join("");
  let cT = 0, cX = 0;

  for (let i = order; i < seq.length; i++) {
    if (seq.slice(i - order, i).join("") !== key) continue;
    // outcome = phiên trước state đó (index i là state kết thúc tại i-1, outcome tại i-1-1... )
    // history[0] = mới nhất, seq[0] = mới nhất
    // state tại position i (nhìn về quá khứ): seq[i..i+order-1]
    // outcome = seq[i-1] (phiên tiếp theo của state đó, tức là mới hơn 1 bước)
    if (i === 0) continue;
    if (seq[i - order - 1] !== undefined) {
      // state = seq[i-order..i-1], outcome = seq[i-order-1]
    }
  }

  // Correct index logic:
  // seq mới → cũ (seq[0] = phiên mới nhất)
  // state = seq[p..p+order-1], outcome = seq[p-1]
  // dự đoán: state = seq[0..order-1], tìm p >= 1
  cT = 0; cX = 0;
  for (let p = 1; p + order <= seq.length; p++) {
    if (seq.slice(p, p + order).join("") !== key) continue;
    const outcome = seq[p - 1];
    if (outcome === "T") cT++; else cX++;
  }

  const total = cT + cX;
  if (total < MIN_N) return null;
  const wr = Math.max(cT, cX) / total;
  if (wr < MIN_WR) return null;

  return {
    signal: cT >= cX ? "T" : "X",
    wr,
    n: total,
    name: `Markov-${order}`,
    detail: `[${key}] T:${cT}/X:${cX}`
  };
}

// A2: STREAK — bệt liên tiếp
// Tìm lịch sử có bệt cùng độ dài → xem kết quả tiếp theo
function streak(seq) {
  if (seq.length < MIN_N + 3) return null;

  const cur = seq[0];
  let len = 0;
  for (const t of seq) { if (t === cur) len++; else break; }
  if (len < 2 || len > 10) return null;

  let cBreak = 0, cCont = 0;
  for (let p = 1; p + len < seq.length; p++) {
    const t = seq[p];
    let sLen = 0;
    for (let j = p; j < seq.length && seq[j] === t; j++) sLen++;
    if (sLen !== len) continue;
    if (p + len < seq.length && seq[p + len] === t) continue; // bệt dài hơn, bỏ
    const outcome = seq[p - 1];
    if (outcome !== t) cBreak++; else cCont++;
  }

  const total = cBreak + cCont;
  if (total < MIN_N) return null;

  if (cBreak / total > MIN_WR) {
    return { signal: cur === "T" ? "X" : "T", wr: cBreak / total, n: total, name: "Streak", detail: `Bệt ${len}→đảo T:${cBreak}/${total}` };
  }
  if (cCont / total > MIN_WR) {
    return { signal: cur, wr: cCont / total, n: total, name: "Streak", detail: `Bệt ${len}→tiếp T:${cCont}/${total}` };
  }
  return null;
}

// A3: PATTERN 4 — chuỗi 4 phiên gần nhất xuất hiện ở đâu trong quá khứ
function pattern4(seq) {
  if (seq.length < 4 + MIN_N + 1) return null;

  const pat = seq.slice(0, 4).join("");
  let cT = 0, cX = 0;

  for (let p = 1; p + 4 <= seq.length; p++) {
    if (seq.slice(p, p + 4).join("") !== pat) continue;
    const outcome = seq[p - 1];
    if (outcome === "T") cT++; else cX++;
  }

  const total = cT + cX;
  if (total < MIN_N) return null;
  const wr = Math.max(cT, cX) / total;
  if (wr < MIN_WR) return null;

  return {
    signal: cT >= cX ? "T" : "X",
    wr,
    n: total,
    name: "Pattern4",
    detail: `[${pat}] T:${cT}/X:${cX}`
  };
}

// A4: TỶ LỆ GẦN ĐÂY — 20 phiên gần nhất lệch nhiều thì hồi quy
function recentRatio(seq) {
  const W = 20;
  if (seq.length < W + 10) return null;

  const slice = seq.slice(0, W);
  const ratioT = slice.filter(x => x === "T").length / W;
  if (ratioT > 0.38 && ratioT < 0.62) return null; // không lệch đủ mạnh

  // Backtest
  let wins = 0, total = 0;
  for (let p = W; p + 5 < seq.length; p++) {
    const r = seq.slice(p, p + W).filter(x => x === "T").length / W;
    if (r > 0.62) {
      // dự đoán Xỉu
      if (seq[p - 1] === "X") wins++;
      total++;
    } else if (r < 0.38) {
      // dự đoán Tài
      if (seq[p - 1] === "T") wins++;
      total++;
    }
  }
  if (total < MIN_N) return null;
  const wr = wins / total;
  if (wr < MIN_WR) return null;

  const signal = ratioT > 0.62 ? "X" : "T";
  return {
    signal,
    wr,
    n: total,
    name: "Ratio20",
    detail: `Tài ${Math.round(ratioT * 100)}%/20p→${signal === "T" ? "Tài" : "Xỉu"}`
  };
}

// ═══════════════════════════════════════════
//  ENSEMBLE — vote có trọng số WR × log(N)
// ═══════════════════════════════════════════
function predict() {
  if (history.length < 15) return null;

  const seq = history.map(h => h.type); // T/X, mới → cũ

  const signals = [
    markov(seq, 1),
    markov(seq, 2),
    markov(seq, 3),
    streak(seq),
    pattern4(seq),
    recentRatio(seq),
  ].filter(Boolean);

  if (!signals.length) return null;

  let wT = 0, wX = 0;
  for (const s of signals) {
    const w = s.wr * Math.log(1 + s.n);
    if (s.signal === "T") wT += w; else wX += w;
  }

  const total = wT + wX;
  if (!total) return null;

  const signal     = wT >= wX ? "T" : "X";
  const rawConf    = Math.max(wT, wX) / total;
  // Confidence thực tế: scale từ 50% → 80%
  const confidence = Math.round(Math.min(80, 50 + (rawConf - 0.5) * 60));

  return {
    signal,
    du_doan:   signal === "T" ? "Tài" : "Xỉu",
    do_tin_cay: confidence + "%",
    signals,
    cntT: signals.filter(s => s.signal === "T").length,
    cntX: signals.filter(s => s.signal === "X").length,
  };
}

// ═══════════════════════════════════════════
//  POLL LOOP — liên tục không nghỉ
// ═══════════════════════════════════════════
let pollCount = 0;
async function pollLoop() {
  pollCount++;
  try { await poll(); } catch(e) { console.error("[POLL]", e.message); }
  setTimeout(pollLoop, POLL_MS);
}

// ═══════════════════════════════════════════
//  HTTP SERVER
// ═══════════════════════════════════════════
function json(res, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(200, {
    "Content-Type":                "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control":               "no-store",
  });
  res.end(body);
}

http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*" });
    return res.end();
  }

  const url = req.url.split("?")[0];

  if (url === "/predict" || url === "/") {
    if (!history.length) {
      return json(res, { loi: "Chưa có dữ liệu, đang thu thập..." });
    }

    const h = history[0];
    const p = predict();

    return json(res, {
      // Phiên hiện tại
      phien_hien_tai: h.phien,
      ket_qua:        h.type === "T" ? "Tài" : "Xỉu",
      xuc_xac:        [h.d1, h.d2, h.d3],
      tong:           h.tong,
      thoi_gian:      h.thoi_gian,

      // Dự đoán
      phien_du_doan:  String(Number(h.phien) + 1),
      du_doan:        p ? p.du_doan   : "Chưa đủ dữ liệu",
      do_tin_cay:     p ? p.do_tin_cay : "0%",

      dev: "@sewdangcap",
    });
  }

  if (url === "/history") {
    const u   = new URL(req.url, "http://localhost");
    const lim = Math.min(parseInt(u.searchParams.get("limit") || "50"), 500);
    return json(res, {
      total:  history.length,
      data:   history.slice(0, lim).map(h => ({
        phien:   h.phien,
        ket_qua: h.type === "T" ? "Tài" : "Xỉu",
        xuc_xac: [h.d1, h.d2, h.d3],
        tong:    h.tong,
      })),
      dev: "@sewdangcap",
    });
  }

  if (url === "/status") {
    const h = history[0];
    const p = predict();
    return json(res, {
      history_size: history.length,
      poll_count:   pollCount,
      last_phien:   h?.phien ?? null,
      signals:      p ? p.signals.map(s => ({ name: s.name, signal: s.signal, wr: Math.round(s.wr * 100) + "%", n: s.n })) : [],
      dev: "@sewdangcap",
    });
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ loi: "Không tìm thấy", routes: ["/predict", "/history", "/status"] }));

}).listen(PORT, () => {
  console.log(`\n${"=".repeat(45)}`);
  console.log(`🎲 SicBo v15 — Stripped Clean`);
  console.log(`   Port : ${PORT}`);
  console.log(`   Poll : ${POLL_MS}ms`);
  console.log(`   API  : ${SOURCE_URL.slice(0, 60)}`);
  console.log(`   Thuật toán: Markov-1/2/3 · Streak · Pattern4 · Ratio20`);
  console.log(`   Routes: /predict | /history | /status`);
  console.log(`${"=".repeat(45)}\n`);
  loadHistory();
  pollLoop();
});
