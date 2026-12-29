// 切替当日に使うSQLを作る（このスクリプト自体は通信も書き込みもしない）。画面には件数だけを出す
// 使い方:
//   node scripts/cutover.mjs <書き出し.json> --from "2027-01-06 08:20" --until "2027-01-06 09:00" --match <match.json> --scenarios <scenarios.json> [--menus <menus.json>] [--out import-data/cutover]
//     --from   プロラインを止め始めた日時（最初の通を「工事中」にした時刻。日本時間）。これより 30 分以上前に予定が過ぎていた人は、止まっていると見なして再開しない
//     --until  プロラインの配信を止め終わった日時。これより前にプロラインが送った分は、送信済みとして数える
//     --scenarios  画面で編集したシナリオ。直前に次で書き出す（編集後の位置から再開するために必要）
//       node scripts/d1-check.mjs --save import-data/scenarios.json "SELECT id,data,enabled,rev FROM scenarios"
//     --menus  link-menus.mjs --read の結果。お客様に今表示されているメニューを引き継ぐ
// できるファイル（この順に流す）:
//   1-clear-test.sql  テスト用のデータを消す（取り込んだプロラインの履歴とリッチメニューの登録は残す）
//   2-users.sql       友だち・店舗・会員状態・タグを入れる
//   3-held.sql        配信途中のシナリオを「保留」で入れる（まだ送信されない）
//   check.sql         3-held.sql のあとの確認（読むだけ）。保留の数が予定と違う・前の回の続きが残っているときは進まない
//   tried.sql         切り戻しで、プロラインを「稼働中」に戻す前に流す（読むだけ）。CRM が送った分と、送れたか分からない分の一覧
//   moved.sql         切り戻しで、tried.sql と一緒に流す（読むだけ）。CRM だけが受けた友だち追加・申込み・ボタン・メッセージの一覧
//   state.sql         切り戻しで、「稼働中」に戻す前に 1 人ずつ直すための一覧（読むだけ）。CRM で動きがあった人の今の位置と、プロラインですること
//   stop.sql          元に戻すとき用。管理画面の「配信をすべて止める」と同じ（シナリオ・一斉配信・ルールの自動メッセージを止める）
//   late.json         1人ずつ確かめる人。止め始めた日の前の日の 17:30 からシナリオの通以外の動きがあった人、止め終わったあとに動きがあった人、履歴が 1 件も無い人（名前とIDが入る。画面には人数だけ）。配信を始める前に1人ずつ確かめる
//   当日の 2 回目（最後の差分）は、--since <最初に作ったフォルダ> を付ける。できるもの:
//     last-users.sql  1 回目のあとに増えた人・変わった人を直し、保留を 2 回目の内容で入れ直す（CRM が先に動かした人は変えない）
//     check-last.sql  1人ずつ決める人（読むだけ）。CRM が先に動かした人と、2 回目の書き出しにいない人
//     4-start.sql     保留を解除して配信を始める。last-users.sql が終わっていないと、エラーで止まる（1 回目のフォルダには作らない）
//     check-start.sql 4-start.sql のあと、「配信を再開する」の前の確認（読むだけ）。保留が残っているときは再開しない
//     tried.sql       2 回目の内容に合わせたもの。このあとはこちらを使う
//   このスクリプトは、最初の切替だけに使う。一度戻してから、もう一度切り替えるときには使わない（docs/cutover-guide.md の5）
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { convertAll, parseJst, timeOf } from './lib/proline.mjs';
import { buildCutover } from './lib/cutover.mjs';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const die = (m) => { console.error(m); process.exit(1); };
const json = (f) => (f ? JSON.parse(readFileSync(f, 'utf8')) : {});
const until = parseJst(opt('--until')), from = parseJst(opt('--from')), out = opt('--out');
if (!args[0] || args[0].startsWith('--') || until == null || from == null || !opt('--match') || !opt('--scenarios')) die('使い方はこのファイルの先頭を見てください');
if (from > until || until - from > 4 * 3600e3) die('--from（止め始めた時刻）と --until（止め終わった時刻）を確かめてください');
const data = json(args[0]), match = json(opt('--match'));
const scenarios = json(opt('--scenarios'))[0]?.results;
if (!Array.isArray(scenarios)) die('--scenarios のファイルが正しくありません。書き出し直してください');
const since = opt('--since'), first = since ? json(join(since, 'first.json')) : null;
if (since && (!first.state || first.until !== until || first.from !== from)) die('--since には、同じ --from と --until で当日の最初に作ったフォルダを指定してください');
// 朝の書き出しをまちがえてもう一度使うと、そのあとに増えた人が漏れる
if (since && !(Date.parse(data.exported_at) > Date.parse(first.exported_at))) die('--since の書き出しが、1 回目より新しくありません。もう一度書き出したファイルを指定してください');
const newest = Object.values(data.rooms).flat().reduce((a, m) => Math.max(a, timeOf(m) || 0), 0);
const r = convertAll(data, { idMap: match.idMap, extra: match.extra });
const c = buildCutover(data, r, { until, from, idMap: match.idMap, menus: json(opt('--menus')), scenarios, now: Date.now(), first });
const count = (l, f) => l.reduce((a, x) => { const k = f(x); a[k] = (a[k] || 0) + 1; return a; }, {});
console.log(JSON.stringify({
  履歴の最新: new Date(newest + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
  友だち: { 合計: c.users.length, 送信可能: c.users.filter((u) => !u.blocked).length, ブロック中: c.users.filter((u) => u.blocked).length, メンバー: c.users.filter((u) => u.member).length },
  タグ: r.tags.length, メニュー: count(c.users.filter((u) => !u.blocked), (u) => u.rich_menu || '未決定'),
  再開する人: new Set(c.held.map((h) => h.user_id)).size, 再開するシナリオ: count(c.held, (h) => h.scenario),
  ...(first ? { 最初の回のあとに増えた人と変わった人: c.more.length, 今回の書き出しにいない人: c.gone.length } : {}),
  ...(c.mass.length ? { 一斉配信と見なして一覧から除いた通と人数: c.mass } : {}),
  前の日の夕方から動きがあった人: c.late.filter((x) => !x.履歴なし).length, うち止め始める前だけ: c.late.filter((x) => x.止め始める前だけ).length, うち新しい友だち: c.late.filter((x) => x.新しい友だち && !x.履歴なし).length, 履歴が1件も無い人: c.late.filter((x) => x.履歴なし).length,
  IDがなく再開できない人: c.noId, 店舗が未決定のメンバー: c.users.filter((u) => u.member && !u.blocked && !u.store).length,
}, null, 2));
if (c.off.length) console.error(`注意: 停止中のシナリオがあります（番号 ${c.off.join('、')}）。有効にするまで、途中の人にも送られません`);
if (newest < until - 24 * 3600e3) console.error('注意: 書き出しが --until より1日以上古いため、本番では使わず取り直してください');
if (out) {
  if (existsSync(out) && readdirSync(out).length) die(`${out} は空ではありません。別のフォルダを指定してください`);
  mkdirSync(out, { recursive: true });
  for (const [f, sql] of Object.entries(c.files)) writeFileSync(join(out, f), sql);
  writeFileSync(join(out, 'late.json'), JSON.stringify(c.late, null, 1));
  if (c.plan) writeFileSync(join(out, 'plan.json'), JSON.stringify(c.plan));
  if (!first) writeFileSync(join(out, 'first.json'), JSON.stringify({ until, from, now: c.run, exported_at: data.exported_at, held: c.held, state: c.state }));
  console.log(`${Object.keys(c.files).join(' / ')} を ${out} に作りました（まだ何も書き込んでいません）`);
}
