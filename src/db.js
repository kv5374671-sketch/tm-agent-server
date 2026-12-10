import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";

mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(join(config.dataDir, "tm-agent.db"));

db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS convs (
  id TEXT PRIMARY KEY, page_id TEXT, page TEXT, type TEXT, name TEXT, post_id TEXT,
  ckey TEXT, last_msg_id TEXT, last_from_page INTEGER, last_at INTEGER, seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS convs_last ON convs(last_at DESC);
CREATE TABLE IF NOT EXISTS msgs (
  id TEXT PRIMARY KEY, conv_id TEXT, page_id TEXT, from_page INTEGER, text TEXT, imgs INTEGER,
  at INTEGER,          -- giờ khách/shop gửi (theo Pancake)
  found_at INTEGER     -- giờ máy chủ nhìn thấy tin này lần đầu
);
CREATE INDEX IF NOT EXISTS msgs_conv ON msgs(conv_id, at);
CREATE INDEX IF NOT EXISTS msgs_at ON msgs(at);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, at INTEGER, info TEXT
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`);

export const kvGet = (k, d = null) => { const r = db.prepare("SELECT v FROM kv WHERE k=?").get(k); return r ? JSON.parse(r.v) : d; };
export const kvSet = (k, v) => db.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, JSON.stringify(v));

export function logEvent(kind, info) {
  db.prepare("INSERT INTO events(kind, at, info) VALUES(?,?,?)").run(kind, Date.now(), String(info).slice(0, 2000));
  // giữ nhẹ: chỉ giữ 5000 sự kiện gần nhất
  db.prepare("DELETE FROM events WHERE id < (SELECT MAX(id) - 5000 FROM events)").run();
}
