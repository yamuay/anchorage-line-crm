// 本番 D1 を読むだけの SQL を動かす。wrangler の --file は結果の行を返さず、PowerShell の「>」は文字コードが変わって読めなくなるので、これを使う
//   確認:       node scripts/d1-check.mjs import-data/cutover/check.sql
//     check.sql・check-start.sql は数をそのまま出す。check-last.sql・tried.sql・moved.sql・state.sql は人の ID が入るので、画面には人数だけを出し、中身は <ファイル>.json に書く
//   書き出し:   node scripts/d1-check.mjs --save import-data/scenarios.json "SELECT id,data,enabled,rev FROM scenarios"
//     画面には行数だけを出す。ファイルの形は wrangler の --json と同じ
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { readOnly, SAVES, summary } from './lib/d1check.mjs';

const args = process.argv.slice(2), save = args[0] === '--save' ? args[1] : null, file = save ? null : args[0], die = (m) => { console.error(m); process.exit(1); };
// 失敗したとき（SQL の書き忘れを含む）に、前の結果を今の結果とまちがえないように、最初に消す
if (save && !Object.hasOwn(SAVES, basename(save))) die('--save の保存先は、手順書にある名前にしてください');
if (save) rmSync(save, { force: true });
if (save ? !args[2] : !file) die('使い方はこのファイルの先頭を見てください');
const people = file && ['check-last.sql', 'tried.sql', 'moved.sql', 'state.sql'].includes(basename(file));
if (people) rmSync(`${file}.json`, { force: true });
if (save && SAVES[basename(save)] !== args[2]) die('--save で書き出せるのは、手順書にある SQL と名前の組み合わせだけです');
const text = save ? args[2] : readFileSync(file, 'utf8'), sql = readOnly(text);
if (sql === '' && basename(file || '') === 'check-last.sql' && text.includes('確かめる人はいません')) { writeFileSync(`${file}.json`, '[]'); console.log('確かめる人はいません'); process.exit(0); }
if (!sql) die('読むだけの SQL ではないため、動かしません（last-users.sql と 4-start.sql は d1-apply.mjs で流す）');
let rows;
try {
  const out = execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'anchorage-line-crm', '--remote', '--json', '--command', sql], { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'inherit'] });
  rows = JSON.parse(out)[0].results;
  if (!Array.isArray(rows)) throw new Error();
} catch { die('結果を読めませんでした。確認は終わっていないので、先へ進まない'); }
if (save) { writeFileSync(save, JSON.stringify([{ results: rows }])); console.log(`${rows.length} 行を ${save} に書きました`); process.exit(0); }
// 数を出す SQL と切り戻しの一覧は、かならず 1 行以上ある。0 行でよいのは check-last.sql・moved.sql・state.sql だけ
if (!rows.length && !['check-last.sql', 'moved.sql', 'state.sql'].includes(basename(file))) die('結果が 0 行でした。確認は終わっていないので、先へ進まない');
// 1 人ずつ決めるときに見くらべる、書き出しから決めた店舗とタグを並べる
if (basename(file) === 'check-last.sql') { const plan = JSON.parse(readFileSync(join(dirname(file), 'plan.json'), 'utf8')); for (const r of rows) { r.プロラインの店舗とタグ = plan[r.user_id]?.店舗とタグ ?? null; r.プロラインの名前と追加日時とメニュー = plan[r.user_id]?.ほか ?? null; } }
if (people) writeFileSync(`${file}.json`, JSON.stringify(rows, null, 1));
console.log(JSON.stringify(rows.length ? summary(rows) : { 確かめる人: 0 }, null, 2));
