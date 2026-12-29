// 切替の確認用の SQL（読むだけ）を本番 D1 で動かし、結果を出す。wrangler の --file は結果の行を返さないので、これを使う
//   node scripts/d1-check.mjs import-data/cutover/check.sql
//   check.sql・check-start.sql は数をそのまま出す。check-last.sql・tried.sql は人の ID が入るので、画面には人数だけを出し、中身は <ファイル>.json に書く
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readOnly, summary } from './lib/d1check.mjs';

const file = process.argv[2], die = (m) => { console.error(m); process.exit(1); };
if (!file) die('使い方はこのファイルの先頭を見てください');
const sql = readOnly(readFileSync(file, 'utf8'));
if (sql === '') { console.log('確かめる人はいません'); process.exit(0); }
if (!sql) die('読むだけの SQL ではないため、動かしません（4-start.sql などは wrangler の --file で流す）');
let rows;
try {
  const out = execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'anchorage-line-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'inherit'] });
  rows = JSON.parse(out)[0].results;
  if (!Array.isArray(rows)) throw new Error();
} catch { die('結果を読めませんでした。確認は終わっていないので、先へ進まない'); }
if (rows.some((r) => 'user_id' in r)) writeFileSync(`${file}.json`, JSON.stringify(rows, null, 1));
console.log(JSON.stringify(summary(rows), null, 2));
