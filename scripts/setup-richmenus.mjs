// プロラインが作った既存のリッチメニューを、新システム用にコピーする。
//  - 画像・URL・キーワードの動作はそのまま
//  - タブ切替ボタン（旧プロラインのpostback）は LINE標準の richmenuswitch に置き換え
//  - 各メニューにエイリアス（キー名）を付け、キー→IDのSQLを出力
// 使い方: LINE_CHANNEL_ACCESS_TOKEN=xxx node scripts/setup-richmenus.mjs > richmenus.sql
//   テスト用アカウントに作るときは、コピー元（本番）を LINE_SOURCE_ACCESS_TOKEN に入れる
//   切替当日（本番）: node scripts/setup-richmenus.mjs --production <トークンの一時ファイル> --out richmenus.sql
//     （PowerShell の「>」は文字コードが変わるので、--out を使う）
//         npx wrangler d1 execute anchorage-line-crm --remote --file=richmenus.sql
import { writeFileSync } from 'node:fs';
import { RICH_MENUS, DEFAULT_MENU } from '../src/config/richmenus.js';
import { candidates } from './lib/menus.mjs';
import { productionToken } from './lib/token.mjs';

const tf = process.argv.indexOf('--production');
if (process.argv.includes('--out') && !process.argv[process.argv.indexOf('--out') + 1]) { console.error('--out のファイル名を指定してください'); process.exit(1); }
const TOKEN = tf > 0 ? await productionToken(process.argv[tf + 1]) : process.env.LINE_CHANNEL_ACCESS_TOKEN;
if (!TOKEN) { console.error('LINE_CHANNEL_ACCESS_TOKEN を設定してください'); process.exit(1); }
const H = { Authorization: `Bearer ${TOKEN}` };
const SH = { Authorization: `Bearer ${(tf > 0 ? null : process.env.LINE_SOURCE_ACCESS_TOKEN) || TOKEN}` };
const api = async (method, url, body, type = 'application/json') => {
  const res = await fetch(url, {
    method,
    headers: { ...H, ...(body ? { 'Content-Type': type } : {}) },
    body: body && type === 'application/json' ? JSON.stringify(body) : body,
  });
  if (!res.ok) throw new Error(`${method} ${url} ${res.status} ${await res.text()}`);
  return res;
};

const list = await fetch('https://api.line.me/v2/bot/richmenu/list', { headers: SH });
if (!list.ok) throw new Error(`一覧の取得に失敗 ${list.status}`);
const { richmenus } = await list.json();
console.error(`既存のリッチメニュー: ${richmenus.length}件`);
const pick = (match) => candidates(richmenus, match);
// 本番では、1 つでも見つからなければ、何も作らずに止まる
const none = Object.entries(RICH_MENUS).filter(([, d]) => !pick(d.match).length).map(([k]) => k);
if (tf > 0 && none.length) { console.error(`見つからないメニューがあるため、何も作らずに止めました: ${none.join('、')}`); process.exit(1); }

// プロラインのLIFF経由のリンクは解約後に開けなくなるため、転送先（r=）への直接リンクにする
const direct = (uri) => {
  const u = new URL(uri);
  return u.hostname === 'liff.line.me' && u.searchParams.get('r')?.startsWith('https://') ? u.searchParams.get('r') : uri;
};

const sql = [];
let defaultId = null;
for (const [key, def] of Object.entries(RICH_MENUS)) {
  const found = pick(def.match);
  if (found.length === 0) { console.error(`× ${key}: 見つかりません（${def.match.chatBarText}）`); continue; }
  if (found.length > 1) console.error(`! ${key}: 候補が${found.length}件。最初のものを使います`);
  const src = found[0];
  const areas = src.areas.map((a) => {
    const ax = Math.round(a.bounds.x * 800 / src.size.width);
    const ay = Math.round(a.bounds.y * 540 / src.size.height);
    const target = Object.entries(def.switches || {}).find(([p]) => {
      const [x, y] = p.split(',').map(Number);
      return Math.abs(x - ax) <= 10 && Math.abs(y - ay) <= 10;
    });
    if (target) return { bounds: a.bounds, action: { type: 'richmenuswitch', richMenuAliasId: target[1], data: `menu=${target[1]}` } };
    if (a.action.type === 'postback') console.error(`! ${key} (${ax},${ay}): 置き換え先のないpostbackがあります（${a.action.data}）`);
    if (a.action.type === 'uri') return { ...a, action: { ...a.action, uri: direct(a.action.uri) } };
    return a;
  });
  const created = await (await api('POST', 'https://api.line.me/v2/bot/richmenu', {
    size: src.size, selected: false, name: `crm-${key}`, chatBarText: src.chatBarText, areas,
  })).json();
  const img = await fetch(`https://api-data.line.me/v2/bot/richmenu/${src.richMenuId}/content`, { headers: SH });
  if (!img.ok) throw new Error(`画像の取得に失敗 ${key} ${img.status}`);
  const ctype = img.headers.get('content-type') || 'image/png';
  await api('POST', `https://api-data.line.me/v2/bot/richmenu/${created.richMenuId}/content`, Buffer.from(await img.arrayBuffer()), ctype);
  // エイリアス（既にあれば付け替え）
  const alias = await fetch(`https://api.line.me/v2/bot/richmenu/alias/${key}`, { headers: H });
  if (alias.ok) await api('POST', `https://api.line.me/v2/bot/richmenu/alias/${key}`, { richMenuId: created.richMenuId });
  else await api('POST', 'https://api.line.me/v2/bot/richmenu/alias', { richMenuAliasId: key, richMenuId: created.richMenuId });
  sql.push(`INSERT OR REPLACE INTO richmenus (key, rich_menu_id) VALUES ('${key}', '${created.richMenuId}');`);
  if (key === DEFAULT_MENU) defaultId = created.richMenuId;
  console.error(`○ ${key}: ${src.richMenuId} → ${created.richMenuId}`);
}
const of = process.argv.indexOf('--out');
if (of > 0) {
  const f = process.argv[of + 1], pairs = sql.map((l) => l.match(/VALUES (\(.*\));$/)[1]);
  writeFileSync(f, `${sql.join('\n')}\n`);
  // D1 に登録したあとの確認（d1-check.mjs で動かす）。予定と一致が同じ数なら、登録できている
  writeFileSync(f.replace(/(\.sql)?$/, '-check.sql'), `SELECT ${pairs.length} AS 予定, (SELECT COUNT(*) FROM richmenus WHERE (key,rich_menu_id) IN (VALUES ${pairs.join(',')})) AS 一致;\n`);
  console.error(`${sql.length} 件を ${process.argv[of + 1]} に書きました`); } else console.log(sql.join('\n'));
if (defaultId) console.error(`\n切替日に既定メニューを変えるとき: node scripts/set-default-menu.mjs ${defaultId}`);
