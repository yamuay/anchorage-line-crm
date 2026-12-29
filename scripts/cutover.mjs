// 切替当日に使うSQLを作る（このスクリプト自体は通信も書き込みもしない）。画面には件数だけを出す
// 使い方:
//   node scripts/cutover.mjs <書き出し.json> --until "2027-01-06 09:00" --match <match.json> --scenarios <scenarios.json> [--menus <menus.json>] [--out import-data/cutover]
//     --until  プロラインの配信を止めた日時（日本時間）。これ以降の予定だけをCRMで再開する
//     --scenarios  画面で編集したシナリオ。直前に次で書き出す（編集後の位置から再開するために必要）
//       npx wrangler d1 execute anchorage-line-crm --remote --json --command "SELECT id,data,enabled,rev FROM scenarios" > import-data/scenarios.json
//     --menus  link-menus.mjs --read の結果。お客様に今表示されているメニューを引き継ぐ
// できるファイル（この順に流す）:
//   1-clear-test.sql  テスト用のデータを消す（取り込んだプロラインの履歴とリッチメニューの登録は残す）
//   2-users.sql       友だち・店舗・会員状態・タグを入れる
//   3-held.sql        配信途中のシナリオを「保留」で入れる（まだ送信されない）
//   4-start.sql       保留を解除して配信を始める。プロラインの配信停止と本番の動作確認が済んでから流す
//   check.sql         3-held.sql のあとの確認（読むだけ）。保留の数が予定と違う・前の回の続きが残っているときは進まない
//   check-start.sql   4-start.sql のあと、「配信を再開する」の前の確認（読むだけ）。保留が残っているときは再開しない
//   tried.sql         切り戻しで、プロラインを「稼働中」に戻す前に流す（読むだけ）。CRM が送った分と、送れたか分からない分の一覧
//   stop.sql          元に戻すとき用。管理画面の「配信をすべて止める」と同じ（シナリオ・一斉配信・ルールの自動メッセージを止める）
//   late.json         プロラインを止めたあとに動きがあった人（名前とIDが入る。画面には人数だけ）。配信を始める前に1人ずつ確かめる
//   当日の 2 回目（最後の差分）は、--since <最初に作ったフォルダ> を付ける。増えた友だちだけの new-users.sql と late.json ができる
//   一度戻してから、もう一度切り替えるときは --again を付ける。1-clear-test.sql の代わりに、お客様のデータを消さない 1-again.sql と、その前に流して控える 0-carry.sql（読むだけ）ができる
//     --again のときは、今の CRM の友だちも書き出して --crm に付ける（プロラインとの違いを diff.json に出す。ID が入る）
//       npx wrangler d1 execute anchorage-line-crm --remote --json --command "SELECT user_id,blocked,store,member,(SELECT json_group_array(tag) FROM user_tags t WHERE t.user_id=u.user_id) AS tags FROM users u" > import-data/crm-users.json
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { convertAll, parseJst, timeOf } from './lib/proline.mjs';
import { buildCutover } from './lib/cutover.mjs';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const die = (m) => { console.error(m); process.exit(1); };
const json = (f) => (f ? JSON.parse(readFileSync(f, 'utf8')) : {});
const until = parseJst(opt('--until')), out = opt('--out');
if (!args[0] || args[0].startsWith('--') || until == null || !opt('--match') || !opt('--scenarios')) die('使い方はこのファイルの先頭を見てください');
const data = json(args[0]), match = json(opt('--match'));
const scenarios = json(opt('--scenarios'))[0]?.results;
if (!Array.isArray(scenarios)) die('--scenarios のファイルが正しくありません。書き出し直してください');
const again = args.includes('--again'), crm = again ? json(opt('--crm'))[0]?.results : [];
if (!Array.isArray(crm)) die('--again のときは、今の CRM の友だちを書き出したファイルを --crm に付けてください（このファイルの先頭を見てください）');
// 古い・中身の無い書き出しを渡すと「違いは 0 人」に見えるので、形を確かめる
if (again && (!crm.length || crm.some((u) => !/^U[0-9a-f]{32}$/.test(u.user_id) || ![0, 1].includes(u.blocked) || !('store' in u) || !('member' in u) || !Array.isArray(JSON.parse(u.tags ?? 'null'))))) die('--crm のファイルが空か、項目が足りません。このファイルの先頭のコマンドで書き出し直してください');
const since = opt('--since'), known = since ? json(join(since, 'users.json')) : null;
if (since && (again || !Array.isArray(known) || !known.length)) die('--since には、当日の最初に作ったフォルダを指定してください（--again とは一緒に使えません）');
const newest = Object.values(data.rooms).flat().reduce((a, m) => Math.max(a, timeOf(m) || 0), 0);
const r = convertAll(data, { idMap: match.idMap, extra: match.extra });
const c = buildCutover(data, r, { until, idMap: match.idMap, menus: json(opt('--menus')), scenarios, now: Date.now(), again, crm, known });
const count = (l, f) => l.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});
console.log(JSON.stringify({
  履歴の最新: new Date(newest + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
  友だち: { 合計: c.users.length, 送信可能: c.users.filter((u) => !u.blocked).length, ブロック中: c.users.filter((u) => u.blocked).length, メンバー: c.users.filter((u) => u.member).length },
  タグ: r.tags.length, メニュー: count(c.users.filter((u) => !u.blocked), (u) => u.rich_menu || '未決定'),
  再開する人: new Set(c.held.map((h) => h.user_id)).size, 再開するシナリオ: count(c.held, (h) => h.scenario),
  ...(known ? { 最初の回のあとに増えた友だち: c.more.length } : {}),
  停止後に動きがあった人: c.late.length, うち新しい友だち: c.late.filter((x) => x.新しい友だち).length,
  ...(again ? { CRMの友だち: crm.length, CRMだけにいる人: crm.filter((u) => !c.users.some((x) => x.user_id === u.user_id)).length, CRMとプロラインで違う人: { 合計: c.diff.length, ブロック: c.diff.filter((d) => d.blocked).length, 会員か店舗: c.diff.filter((d) => 'member' in d || 'store' in d).length, タグ: c.diff.filter((d) => d.タグ).length } } : {}),
  IDがなく再開できない人: c.noId, 店舗が未決定のメンバー: c.users.filter((u) => u.member && !u.blocked && !u.store).length,
}, null, 2));
if (c.off.length) console.error(`注意: 停止中のシナリオがあります（番号 ${c.off.join('、')}）。有効にするまで、途中の人にも送られません`);
if (newest < until - 24 * 3600e3) console.error('注意: 書き出しが --until より1日以上古いため、本番では使わず取り直してください');
if (out) {
  if (existsSync(out) && readdirSync(out).length) die(`${out} は空ではありません。別のフォルダを指定してください`);
  mkdirSync(out, { recursive: true });
  for (const [f, sql] of Object.entries(c.files)) writeFileSync(join(out, f), sql);
  writeFileSync(join(out, 'late.json'), JSON.stringify(c.late, null, 1));
  writeFileSync(join(out, 'users.json'), JSON.stringify(c.users.map((u) => u.user_id)));
  if (again) writeFileSync(join(out, 'diff.json'), JSON.stringify(c.diff, null, 1));
  // link-menus.mjs --apply に渡す（送信できる人だけ）
  writeFileSync(join(out, 'users-menu.json'), JSON.stringify(Object.fromEntries(c.users.filter((u) => !u.blocked && u.rich_menu).map((u) => [u.user_id, u.rich_menu]))));
  console.log(`${Object.keys(c.files).join(' / ')} を ${out} に作りました（まだ何も書き込んでいません）`);
}
