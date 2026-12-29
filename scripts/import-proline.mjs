// プロラインの書き出しデータをCRMに取り込む
//   集計だけ:    node scripts/import-proline.mjs <書き出し.json> --dry-run [--match import-data/match.json] [--objects 補足.json]
//   （--chunks に --after <前に作ったフォルダ> を付けると、前回のファイルに入っていない履歴だけにする。何度でも付けられる。
//     前の分が今回の書き出しに見つからないと止まる。止まったときにできる「<フォルダ>-lost.json」の 1 件ずつに理由を書き、--accept-lost でそのファイルを渡す）
//   SQLを作る:   node scripts/import-proline.mjs <書き出し.json> --out import-data/sql [--match …]
//   履歴だけを毎日少しずつ取り込む（無料プラン用）:
//     1. node scripts/import-proline.mjs <書き出し.json> --chunks import-data/chunks --prefix 20261219 [--match …] [--objects …]
//     2. node scripts/import-proline.mjs --upload import-data/chunks --bucket <R2の名前> --db <D1の名前> --yes
//        R2の import/proline/ に置くと、Workerのcronが1日6万行までD1に入れる（進み具合は管理画面の「友だち」に出る）
//   DBに流す:    node scripts/import-proline.mjs --apply import-data/sql --db <D1の名前> --yes
// 個人情報を扱うため、画面には件数だけを出す。シナリオの登録やメッセージの送信はしない。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { IMPORT_COLS } from '../src/importer.js';
import { chunks, convertAll, freshMessages, timeOf, toSql } from './lib/proline.mjs';

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const die = (m) => { console.error(m); process.exit(1); };

if (args.includes('--apply')) {
  const dir = opt('--apply'), db = opt('--db');
  if (!dir || !db || db.startsWith('--')) die('--apply <SQLのフォルダ> と --db <D1の名前> を指定してください');
  const files = readdirSync(dir).filter((f) => /^\d+\.sql$/.test(f)).sort();
  if (!files.length) die('SQLファイルがありません');
  if (!args.includes('--yes')) die(`${db} に ${files.length} ファイルを書き込みます。実行するには --yes を付けてください`);
  for (const f of files) {
    execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', db, '--remote', '--yes', `--file=${join(dir, f)}`], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(`○ ${f}`);
  }
  process.exit(0);
}

if (args.includes('--upload')) {
  const dir = opt('--upload'), bucket = opt('--bucket'), db = opt('--db');
  if (!dir || !bucket || !db || bucket.startsWith('--') || db.startsWith('--')) die('--upload <フォルダ> と --bucket <R2の名前> と --db <D1の名前> を指定してください');
  const list = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (!list.length) { console.log('増えた履歴はありません。アップロードも登録もしていません'); process.exit(0); }
  if (!args.includes('--yes')) die(`${bucket} に ${list.length} ファイルを置きます。実行するには --yes を付けてください`);
  const wr = (a) => new Promise((ok, ng) => execFile(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...a], (e) => (e ? ng(new Error(`wrangler ${a[0]} ${a[1]} に失敗しました`)) : ok())));
  const state = join(dir, 'uploaded.json'), sent = new Set(existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')) : []);
  const queue = list.filter((c) => !sent.has(c.key));
  let failed = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let c; (c = queue.shift());) {
      try { await wr(['r2', 'object', 'put', `${bucket}/${c.key}`, '--remote', `--file=${join(dir, c.file)}`, '--content-type=application/json']); sent.add(c.key); writeFileSync(state, JSON.stringify([...sent])); } catch (e) { failed++; console.error(e.message, c.key); }
    }
  }));
  console.log(`アップロード済み ${sent.size} / ${list.length}`);
  if (failed) die('失敗したものがあります。同じコマンドをもう一度実行すると、残りだけを送ります');
  // 全部そろってから取り込み待ちに登録する
  // wrangler の --file は、流している間 D1 が応えず、届いたメッセージが落ちるので使わない。何度流しても同じ
  if (list.some((c) => !/^[\w./-]+$/.test(c.key) || !Number.isSafeInteger(c.n))) die('manifest.json の中身が正しくありません');
  for (let i = 0; i < list.length; i += 100) await wr(['d1', 'execute', db, '--remote', '--yes', '--command', `INSERT OR IGNORE INTO import_chunks (key,n) VALUES ${list.slice(i, i + 100).map((c) => `('${c.key}',${c.n})`).join(',')}`]);
  console.log('取り込み待ちに登録しました');
  process.exit(0);
}

const file = args[0], out = opt('--out'), chunkDir = opt('--chunks'), prefix = opt('--prefix');
if (!file || file.startsWith('--') || (!args.includes('--dry-run') && !out && !chunkDir)) die('使い方はこのファイルの先頭を見てください');
let data;
try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { die('JSONとして読めませんでした（保存が途中の可能性があります）'); }
const match = opt('--match') ? JSON.parse(readFileSync(opt('--match'), 'utf8')) : {};
const objects = opt('--objects') ? JSON.parse(readFileSync(opt('--objects'), 'utf8')) : {};
const r = convertAll(data, { idMap: match.idMap, extra: match.extra, objects });

const count = (list, f) => { const c = {}; for (const x of list) { const k = f(x); c[k] = (c[k] || 0) + 1; } return c; };
const users = r.users, inMsg = r.messages.filter((m) => m.direction === 'in').length;
const raw = Object.values(data.rooms || {}).reduce((n, x) => n + x.length, 0);
const at = r.messages.reduce(([a, b], m) => [Math.min(a, m.at), Math.max(b, m.at)], [Infinity, -Infinity]);
const day = (t) => (Number.isFinite(t) ? new Date(t + 9 * 3600e3).toISOString().slice(0, 10) : '-');
const media = [...r.media.values()];
console.log(JSON.stringify({
  書き出し: { 友だち: data.contacts.length, 履歴のある人: Object.values(data.rooms || {}).filter((x) => x.length).length, 履歴: raw, 友だちにない部屋: r.orphanRooms },
  取り込む人: { 合計: users.length, 送信可能: users.filter((u) => !u.blocked).length, ブロック中: users.filter((u) => u.blocked).length, 導入前からの友だち: r.extra },
  ID未取得: { 合計: r.unresolved.length, 送信可能: r.unresolved.filter((u) => u.is_follow).length, ブロック中: r.unresolved.filter((u) => !u.is_follow).length, その履歴: r.unresolved.reduce((n, u) => n + u.messages, 0) },
  同じ人の重複: r.duplicates.length,
  メンバー_店舗別: count(users.filter((u) => u.member), (u) => u.store || '店舗なし・未決定'),
  見込み客_店舗別: count(users.filter((u) => !u.member), (u) => u.store || '店舗なし・未決定'),
  タグ別: count(r.tags, (t) => t[1]), 取り込まないタグ: r.dropped,
  要確認: count(r.review.flatMap((x) => x.issues), (x) => x),
  履歴: { 合計: r.messages.length, お客様から: inMsg, こちらから: r.messages.length - inMsg, 種類別: count(r.messages, (m) => m.kind), 期間: `${day(at[0])} 〜 ${day(at[1])}`, 日時が読めず除外: r.badMessages, 補足と合わない: r.objectMismatch },
  中身が書き出されていないリッチ画像とカード: r.messages.filter((m) => !m.media_url && ['imagemap', 'template'].includes(m.kind) && /"altText":"\[(リッチ画像|カード・ボタン)\]"/.test(m.body)).length,
  画像と動画: { ファイル数: media.length, お客様から: media.filter((m) => m.incoming).length, こちらから: media.filter((m) => !m.incoming).length, 種類別: count(media, (m) => m.kind) },
  データベース: { SQLの合計MB: Math.round([...toSql(r, 0)].reduce((n, s) => n + Buffer.byteLength(s), 0) / 1e6), 書き込み行数の目安: r.messages.length * 4 + users.length * 2 + r.tags.length * 2 },
}, null, 2));

if (chunkDir) {
  if (!/^\w+$/.test(prefix || '')) die('--prefix に書き出し日などの半角英数字を指定してください（例 20261219）');
  if (existsSync(chunkDir) && readdirSync(chunkDir).length) die(`${chunkDir} は空ではありません。別のフォルダを指定してください`);
  const list = []; let size = 0;
  const prev = [];
  // --after は何度でも付けられる（前日に先に入れた分がある場合など）
  for (const dir of args.flatMap((a, i) => (a === '--after' ? [args[i + 1]] : []))) for (const c of JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))) for (const row of JSON.parse(readFileSync(join(dir, c.file), 'utf8'))) prev.push(row);
  const { fresh, lost, moved } = freshMessages(r.messages, prev);
  // LINE の ID が前と変わった人がいると、前の履歴が別の人のトークに残る。1 人ずつ理由と直し方を書いたものだけを --accept-moved で通す
  // 前の分は書きかわらないので、次の差分でもまた出る。確かめ済みの理由は新しい一覧に写し、いつも最後の 1 つを渡せばよいようにする
  const movedKey = (x) => `${x.id} ${x.before} ${x.after}`, okMoved = new Map((opt('--accept-moved') ? JSON.parse(readFileSync(opt('--accept-moved'), 'utf8')) : []).filter((x) => String(x.理由 || '').trim()).map((x) => [movedKey(x), x]));
  const newMoved = moved.filter((x) => !okMoved.has(movedKey(x)));
  if (newMoved.length) {
    const f = `${chunkDir.replace(/[\\/]+$/, '')}-moved.json`;
    if (existsSync(f)) die(`LINE の ID が変わった人のうち、まだ理由の無い人がいます。${f} に書き足すか、古ければ消してからやり直してください`);
    mkdirSync(dirname(f), { recursive: true });
    const names = new Map(data.contacts.map((c) => [String(c.id), c.displayName]));
    writeFileSync(f, JSON.stringify(moved.map((x) => ({ ...x, 名前: names.get(x.id), 理由: okMoved.get(movedKey(x))?.理由 || '' })).concat([...okMoved.values()].filter((x) => !moved.some((y) => movedKey(y) === movedKey(x)))), null, 1));
    die(`前に取り込んだときと LINE の ID が変わった人が ${new Set(newMoved.map((x) => x.id)).size} 人います。前の履歴が別の人のトークに入っているおそれがあるので、取り込みのファイルは作っていません。${f} を 1 人ずつ確かめ、理由を書いて --accept-moved で渡してください`);
  }
  // 前に取り込んだ履歴が今回の書き出しに無い＝書き出しが欠けているおそれ。1 件ずつ理由を書いたものだけを --accept-lost で通す
  const accepted = opt('--accept-lost') ? new Set(JSON.parse(readFileSync(opt('--accept-lost'), 'utf8')).filter((x) => String(x.理由 || '').trim()).map((x) => x.key)) : new Set();
  const left = lost.filter((k) => !accepted.has(k)), lostFile = `${chunkDir.replace(/[\\/]+$/, '')}-lost.json`;
  if (left.length) {
    if (existsSync(lostFile)) die(`まだ理由の無いものが ${left.length} 件あります。${lostFile} に書き足すか、古ければ消してからやり直してください`);
    mkdirSync(dirname(lostFile), { recursive: true });
    writeFileSync(lostFile, JSON.stringify(lost.map((key) => ({ key, 理由: '' })), null, 1));
    die(`前に取り込んだ履歴のうち ${left.length} 件が、今回の書き出しに見つかりません（消された・書き換わった・書き出しが欠けている）。取り込みのファイルは作っていません。${lostFile} の 1 件ずつに理由を書き、--accept-lost でそのファイルを渡してください`);
  }
  // 総件数が分からない部屋。前の履歴があれば「前の分が全部ある」ことだけは確かめてあるが、新着が全部あるかは分からない
  const known = new Set(prev.map((row) => row[IMPORT_COLS.indexOf('ext_id')].split(':')[1])), unsure = { 初めての部屋: [], 前の分はある部屋: [] };
  for (const id of data.unsure || []) unsure[known.has(String(id)) ? '前の分はある部屋' : '初めての部屋'].push(id);
  mkdirSync(chunkDir, { recursive: true });
  for (const c of chunks(fresh)) {
    const name = `${prefix}-${String(list.length + 1).padStart(4, '0')}.json`;
    writeFileSync(join(chunkDir, name), c.json); size += Buffer.byteLength(c.json);
    list.push({ key: `import/proline/${name}`, file: name, n: c.n });
  }
  writeFileSync(join(chunkDir, 'manifest.json'), JSON.stringify(list));
  writeFileSync(join(chunkDir, 'media.json'), JSON.stringify(Object.fromEntries(r.media), null, 1));
  console.log(`履歴 ${fresh.length}件を ${list.length}ファイル（${(size / 1e6).toFixed(1)}MB）に分けました`);
  writeFileSync(join(chunkDir, 'unsure.json'), JSON.stringify(unsure));
  // 画面と比べる人を選ぶ。初めての部屋は全員、前の分はある部屋は、履歴の多い3人と、最後の1通が新しい5人
  const rooms = new Map(data.contacts.map((c) => { const t = (data.rooms?.[c.id] || []).map(timeOf).filter((x) => x != null); return [String(c.id), { id: c.id, 名前: c.displayName, 件数: t.length, 最初: t.reduce((a, b) => Math.min(a, b), Infinity), 最後: t.reduce((a, b) => Math.max(a, b), 0) }]; }));
  const old = unsure.前の分はある部屋.map((id) => rooms.get(String(id))).filter(Boolean), jst = (x) => (Number.isFinite(x) && x ? new Date(x + 9 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') : null);
  const pick = [...new Set([...unsure.初めての部屋.map((id) => rooms.get(String(id))).filter(Boolean), ...[...old].sort((a, b) => b.件数 - a.件数).slice(0, 3), ...[...old].sort((a, b) => b.最後 - a.最後).slice(0, 5)])];
  writeFileSync(join(chunkDir, 'compare.json'), JSON.stringify(pick.map((x) => ({ ...x, 最初: jst(x.最初), 最後: jst(x.最後) })), null, 1));
  console.log(`総件数で確かめられない部屋: 初めての部屋 ${unsure.初めての部屋.length}、前の分はある部屋 ${unsure.前の分はある部屋.length}。画面と比べる人: ${pick.length}（compare.json。名前と日時が入る）`);
}
if (out) {
  if (existsSync(out) && readdirSync(out).length) die(`${out} は空ではありません。別のフォルダを指定してください`);
  mkdirSync(out, { recursive: true });
  let n = 0, buf = '';
  const flush = () => { if (buf) writeFileSync(join(out, `${String(++n).padStart(4, '0')}.sql`), buf); buf = ''; };
  for (const s of toSql(r, Date.now())) { buf += s; if (buf.length > 5_000_000) flush(); }
  flush();
  writeFileSync(join(out, 'unresolved.json'), JSON.stringify(r.unresolved, null, 1));
  writeFileSync(join(out, 'review.json'), JSON.stringify(r.review, null, 1));
  writeFileSync(join(out, 'media.json'), JSON.stringify(Object.fromEntries(r.media), null, 1));
  console.log(`SQL ${n}ファイルと、確認用の一覧（unresolved / review / media）を ${out} に作りました`);
}
