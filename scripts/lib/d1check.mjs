// 1 つの SELECT（または WITH … SELECT）だけを通す。注釈だけのファイルは空文字、書き込むものは null
export function readOnly(text) {
  const sql = text.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').trim().replace(/;$/, '').trim();
  if (!sql) return '';
  return /^(SELECT|WITH)\s/i.test(sql) && !sql.includes(';') && !/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|PRAGMA|ATTACH)\s/i.test(sql) ? sql : null;
}
// ID の入る結果は、理由・内容ごとの人数だけにする
export function summary(rows) {
  if (!rows.some((r) => 'user_id' in r)) return rows[0] ?? {};
  const n = {}, list = rows.filter((r) => r.user_id != null);
  for (const r of list) { const k = r.理由 ?? `${r.結果} ${r.結果 === '不明' && /^[^:]*#\d+:/.test(r.内容) ? `${r.内容.split(':')[0]}（失敗の記録）` : r.内容}`; n[k] = (n[k] || 0) + 1; }
  return { ...(rows[0] && '編集されたシナリオ' in rows[0] ? { 編集されたシナリオ: rows[0].編集されたシナリオ } : {}), 行数: list.length, 人数: new Set(list.map((r) => r.user_id)).size, 内訳: n };
}
