// 本番のLINE公式アカウントの友だちIDを読み取り（GETだけ）、プロラインでIDが取れなかった人と名前で照合する
// 使い方: node scripts/fetch-followers.mjs <書き出し.json> <トークンの一時ファイル.json> <出力フォルダ>
//   一時ファイルは { "LINE_SOURCE_ACCESS_TOKEN": "…" }。値は表示しない。終わったら削除する
// 出力: match.json（import-proline.mjs の --match に渡す）、ambiguous.json（自動で決められなかった人）
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { convertAll, matchByName } from './lib/proline.mjs';

const [exportFile, tokenFile, out] = process.argv.slice(2);
if (!out) { console.error('使い方はこのファイルの先頭を見てください'); process.exit(1); }
// 失敗したときに、前の照合を今の結果とまちがえないように、先に消す
rmSync(join(out, 'match.json'), { force: true });
let token;
try { token = JSON.parse(readFileSync(tokenFile, 'utf8').replace(/^\uFEFF/, '')).LINE_SOURCE_ACCESS_TOKEN.trim(); } catch { console.error('一時ファイルからトークンを読めませんでした'); process.exit(1); }
async function get(path, tries = 4) {
  for (let i = 1; ; i++) {
    const r = await fetch(`https://api.line.me/v2/bot/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if ((r.status === 429 || r.status >= 500) && i < tries) { await new Promise((s) => setTimeout(s, 1000 * 2 ** i)); continue; }
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
}

const info = await get('info');
if (info.status !== 200 || info.body.premiumId !== '@anchoragekick') { console.error(`本番アカウント（@anchoragekick）のトークンではないため中止しました（${info.status}）`); process.exit(1); }
const ids = [];
for (let start = ''; ;) {
  const r = await get(`followers/ids?limit=1000${start ? `&start=${encodeURIComponent(start)}` : ''}`);
  if (r.status === 403) { console.error('403: 認証済みアカウントではないため、友だちのIDを一括で取得できません'); process.exit(1); }
  if (r.status !== 200) { console.error(`友だちのIDを取得できませんでした（${r.status}）`); process.exit(1); }
  ids.push(...r.body.userIds);
  if (!r.body.next) break;
  start = r.body.next;
}
const base = convertAll(JSON.parse(readFileSync(exportFile, 'utf8')));
const known = new Set(base.users.map((u) => u.user_id));
const todo = [...new Set(ids)].filter((id) => !known.has(id));
const candidates = []; let failed = 0, gone = 0;
const queue = [...todo];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let id; (id = queue.shift());) {
    const r = await get(`profile/${id}`);
    if (r.status === 200 && r.body.displayName) candidates.push({ user_id: id, display_name: r.body.displayName }); else if (r.status === 404) gone++; else failed++; // 404 は、読んでいる間にブロックした人
  }
}));
// 読めなかった人を抜いたまま照合すると、その人の履歴と続きが漏れるので、作らない
if (failed) { console.error(`名前を読めない人が ${failed} 人いるため、照合を作っていません。もう一度実行してください`); process.exit(1); }
const m = matchByName(base.unresolved, candidates);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'match.json'), JSON.stringify({ idMap: m.idMap, extra: m.extra }, null, 1));
writeFileSync(join(out, 'ambiguous.json'), JSON.stringify(m.ambiguous, null, 1));
console.log(JSON.stringify({ LINEの友だち: ids.length, プロラインでID取得済み: ids.length - todo.length, 名前を取得: candidates.length, 読む間にブロックした人: gone,
  名前で照合できた人: Object.keys(m.idMap).length, 決められない名前: m.ambiguous.length, 決められないLINE側の人: m.held, 導入前からの友だち: m.extra.length,
  照合後もID未取得: base.unresolved.length - Object.keys(m.idMap).length }, null, 2));
