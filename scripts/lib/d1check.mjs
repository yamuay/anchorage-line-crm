// 1 つの SELECT（または WITH … SELECT）だけを通す。注釈だけのファイルは空文字、書き込むものは null
export function readOnly(text) {
  const sql = text.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').trim().replace(/;$/, '').trim();
  if (!sql) return '';
  // 途中の注釈（-- と /*）は、命令を隠せるので通さない
  return /^(SELECT|WITH)\s/i.test(sql) && !/;|--|\/\*/.test(sql) && !/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX)\b/i.test(sql) ? sql : null;
}
// --save で書き出してよいもの（ファイル名 → SQL）。前の結果を消すので、手順書にある名前だけにする
export const SAVES = { 'scenarios.json': 'SELECT id,data,enabled,rev FROM scenarios', 'scenarios-rehearsal.json': 'SELECT id,data,enabled,rev FROM scenarios', 'import-rows.json': 'SELECT key,n,status,inserted FROM import_chunks', 'users-menu.json': 'SELECT user_id,rich_menu FROM users WHERE blocked=0 AND rich_menu IS NOT NULL' };
// ID の入る結果は、理由・内容ごとの人数だけにする
export function summary(rows) {
  if (!rows.some((r) => 'user_id' in r)) return rows[0] ?? {};
  const n = {}, list = rows.filter((r) => r.user_id != null);
  for (const r of list) { const k = r.理由 ?? `${r.結果} ${r.結果 === '不明' && /^[^:]*#\d+:/.test(r.内容) ? `${r.内容.split(':')[0]}（失敗の記録）` : r.内容}`; n[k] = (n[k] || 0) + 1; }
  return { ...(rows[0] && '編集されたシナリオ' in rows[0] ? { 編集されたシナリオ: rows[0].編集されたシナリオ } : {}), 行数: list.length, 人数: new Set(list.map((r) => r.user_id)).size, 内訳: n };
}
// 文の切れ目で分け、1 回分を Windows で渡せる長さ（約 3 万字）より短くまとめる。長すぎる文があれば null
export function pieces(text, max = 20_000) {
  const out = [];
  for (const s of text.split(/(?<=;)\n(?=(?:INSERT|UPDATE|DELETE|SELECT)\s)/)) {
    if (s.length > max) return null;
    if (out.length && out.at(-1).length + s.length < max) out[out.length - 1] += `\n${s}`; else out.push(s);
  }
  return out;
}
