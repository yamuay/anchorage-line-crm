// プロラインのトーク履歴を、R2に置いたファイルから毎日少しずつD1に入れる（cronから1回に1ファイル）
// 無料プランの書き込みは1日10万行まで（UTCの0時＝日本時間9時にリセット）。ふだんの運用分を残すため6万行で止める
export const DAILY_ROWS = 60_000;
const DAY = 86400e3, MAX_ATTEMPTS = 5;
export const ROWS_PER_MESSAGE = 4; // 本体＋索引の見積もり（多め）。実際の行数は取り込み後に記録し直す
export const IMPORT_COLS = ['user_id', 'direction', 'kind', 'body', 'media_url', 'at', 'ext_id'];

export async function runImport(env, now = Date.now()) {
  const db = env.DB;
  const c = await db.prepare("SELECT key, n FROM import_chunks WHERE status='pending' ORDER BY key LIMIT 1").first();
  if (!c || !env.MEDIA) return null;
  const used = (await db.prepare('SELECT SUM(rows_written) AS n FROM import_chunks WHERE done_at>=?').bind(Math.floor(now / DAY) * DAY).first())?.n || 0;
  const estimate = c.n * ROWS_PER_MESSAGE;
  if (used + estimate > DAILY_ROWS) return null;
  try {
    const obj = await env.MEDIA.get(c.key);
    if (!obj) throw new Error('R2にファイルがありません');
    // 中身はD1側で展開する（Worker側の計算時間を使わない）
    const r = await db.prepare(`INSERT OR IGNORE INTO messages (${IMPORT_COLS.join(',')},source,read)
      SELECT ${IMPORT_COLS.map((_, i) => `json_extract(value,'$[${i}]')`).join(',')},'proline',1 FROM json_each(?)`).bind(await obj.text()).run();
    await db.prepare("UPDATE import_chunks SET status='done', inserted=?, rows_written=?, done_at=?, error=NULL WHERE key=?")
      .bind(r.meta?.changes ?? null, r.meta?.rows_written ?? estimate, now, c.key).run();
    return c.key;
  } catch (e) {
    console.error('import', c.key, e.message);
    // 何度か失敗したものは飛ばして次へ進み、管理画面に出す
    await db.prepare("UPDATE import_chunks SET attempts=attempts+1, error=?, status=CASE WHEN attempts+1>=? THEN 'error' ELSE status END WHERE key=?")
      .bind(String(e.message).slice(0, 200), MAX_ATTEMPTS, c.key).run();
    return null;
  }
}

export async function importStatus(db, now = Date.now()) {
  const s = await db.prepare(`SELECT COUNT(*) AS chunks, SUM(n) AS total, SUM(status='done') AS done, SUM(CASE WHEN status='done' THEN n ELSE 0 END) AS finished,
    SUM(status='error') AS errors, SUM(status='pending') AS pending, SUM(rows_written) AS rows_written, MAX(done_at) AS last_at,
    SUM(CASE WHEN done_at>=? THEN rows_written ELSE 0 END) AS today FROM import_chunks`).bind(Math.floor(now / DAY) * DAY).first();
  if (!s?.chunks) return null;
  const perRow = s.finished ? s.rows_written / s.finished : ROWS_PER_MESSAGE;
  const left = (s.total - s.finished) * perRow - Math.max(0, DAILY_ROWS - s.today);
  return { ...s, eta: s.pending ? now + Math.max(0, Math.ceil(left / DAILY_ROWS)) * DAY : null };
}
