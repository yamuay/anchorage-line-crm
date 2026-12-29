// 増えた履歴の取り込みが、作ったファイルのとおりに全部終わったかを確かめる（通信も書き込みもしない。件数だけを出す）
//   npx wrangler d1 execute anchorage-line-crm --remote --json --command "SELECT key,n,status,inserted FROM import_chunks" > import-data/import-rows.json
//   node scripts/check-import.mjs import-data/import-rows.json import-data/chunks import-data/chunks-0105 import-data/chunks-0106
// 引数には、これまでに取り込んだフォルダを全部並べる。1つでも合わなければ終了コード 1
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [file, ...dirs] = process.argv.slice(2);
if (!file || !dirs.length) { console.error('使い方はこのファイルの先頭を見てください'); process.exit(2); }
const rows = JSON.parse(readFileSync(file, 'utf8'))[0]?.results;
if (!Array.isArray(rows)) { console.error('D1 の結果のファイルが正しくありません。書き出し直してください'); process.exit(2); }
const planned = dirs.flatMap((d) => JSON.parse(readFileSync(join(d, 'manifest.json'), 'utf8')).map((c) => [c.key, c.n])), want = new Map(planned);
const got = new Map(rows.map((r) => [r.key, r]));
const sum = (l, f) => l.reduce((a, x) => a + (f(x) || 0), 0), known = [...want].filter(([k]) => got.has(k)).map(([k, n]) => ({ n, r: got.get(k) }));
const bad = {
  同じ名前が重なっているファイル: planned.length - want.size + rows.length - got.size,
  登録されていないファイル: want.size - known.length,
  予定にないファイル: rows.filter((r) => !want.has(r.key)).length,
  件数の登録がちがうファイル: known.filter((x) => x.r.n !== x.n).length,
  待ち: known.filter((x) => x.r.status === 'pending').length,
  失敗: known.filter((x) => x.r.status === 'error').length,
  知らない状態: known.filter((x) => !['pending', 'error', 'done'].includes(x.r.status)).length,
  入った件数の記録がないファイル: known.filter((x) => x.r.status === 'done' && x.r.inserted == null).length,
  入った件数が予定とちがうファイル: known.filter((x) => x.r.status === 'done' && x.r.inserted != null && x.r.inserted !== x.n).length,
};
const ok = want.size > 0 && Object.values(bad).every((n) => !n);
console.log(JSON.stringify({ 判定: ok ? '完了' : '未完了・不一致あり', ファイル: want.size, 予定の件数: sum([...want.values()], (n) => n), 入った件数: sum(known, (x) => x.r.inserted), ...bad }, null, 2));
process.exit(ok ? 0 : 1);
