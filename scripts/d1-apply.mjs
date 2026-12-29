// Webhook を変えたあとに流す切替の SQL（last-users.sql と 4-start.sql）を、本番 D1 に流す。Ryota の許可のあとに使う
//   node scripts/d1-apply.mjs import-data/cutover-last/last-users.sql --yes
// wrangler の --file は、流している間 D1 が応えなくなり、その間に届いたメッセージや友だち追加が落ちるので、ふつうの問い合わせとして小分けに流す。
// 途中で失敗したら止まる。どちらの SQL も何度流しても同じ結果になるので、もう一度同じものを流す
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { pieces } from './lib/d1check.mjs';

const file = process.argv[2], die = (m) => { console.error(m); process.exit(1); };
if (!['last-users.sql', '4-start.sql'].includes(basename(file || ''))) die('流せるのは last-users.sql と 4-start.sql だけです。使い方はこのファイルの先頭を見てください');
const list = pieces(readFileSync(file, 'utf8'));
if (!list) die('1 つの文が長すぎます。Claude に伝えてください');
if (!process.argv.includes('--yes')) die(`本番 D1 に ${list.length} 回に分けて書き込みます。Ryota の許可のあと、--yes を付けて実行してください`);
for (const [i, sql] of list.entries()) {
  try { execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', 'anchorage-line-crm', '--remote', '--yes', '--json', '--command', sql], { maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'inherit'] }); } catch (e) {
    die(`${i + 1} / ${list.length} 回目で止まりました${/malformed JSON/.test(String(e.stdout)) ? '（この回の切替ではないか、順番がちがいます）' : ''}。終わっていないので、先へ進まない`);
  }
}
console.log(`${list.length} 回に分けて、最後まで流しました`);
