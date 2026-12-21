// プロラインの過去の一斉配信を、CRMの下書きとして取り込む
// 使い方: node scripts/import-drafts.mjs <drafts.json> --media <保存先フォルダ> [--base https://step.anchorage.asia] [--apply [--local]]
//   JSONの形: { drafts: [{ proline_id, title, sent_at, bubbles: [{type:'text',text} | {type:'image',url} | {type:'video',url}] }] }
//   --apply なし: 画像・動画の保存とSQLの作成だけ。--apply: R2へ保存し、D1へ登録する（同じものは二重に入らない）
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseJst, sourceUrl } from './lib/proline.mjs';
import { cleanBubbles, FIELDS } from '../src/broadcast.js';

const ex = promisify(execFile), args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const dir = opt('--media'), base = opt('--base', 'https://step.anchorage.asia');
if (!args[0] || !dir) { console.error('使い方はこのファイルの先頭を見てください'); process.exit(1); }
const { drafts } = JSON.parse(readFileSync(args[0], 'utf8'));
mkdirSync(dir, { recursive: true });
const run = async (list, n, fn) => { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = q.shift());) await fn(x); })); };
const kind = (f) => { const b = readFileSync(f).subarray(0, 12); return b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 1, 4) === 'PNG' ? 'image/png' : b.toString('latin1', 4, 8) === 'ftyp' ? 'video/mp4' : null; };
const fileOf = (url) => { const n = new URL(url).pathname.split('/').pop(); if (!/^[\w.-]+$/.test(n)) throw new Error('使えないファイル名'); return n; };

// 画像・動画を手元に保存し、1MBを超える画像と動画には、LINEの一覧用プレビューを作る
const media = new Map(), failed = [];
await run([...new Map(drafts.flatMap((d) => d.bubbles).filter((b) => b.url).map((b) => [fileOf(b.url), b.url]))], 6, async ([name, url]) => {
  const f = join(dir, name);
  try {
    if (!existsSync(f)) {
      let r = await fetch(url); if (!r.ok) r = await fetch(sourceUrl(url));
      if (!r.ok) throw new Error(String(r.status));
      writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    }
    const type = kind(f); if (!type) throw new Error('種類が不明');
    const m = { name, type, preview: null };
    if (type === 'video/mp4' || readFileSync(f).length > 1_000_000) {
      m.preview = `pre-${name.replace(/\.\w+$/, '')}.jpg`;
      const seek = type === 'video/mp4' ? ['-ss', '0.5'] : [];
      await ex('ffmpeg', ['-y', '-loglevel', 'error', ...seek, '-i', f, '-frames:v', '1', '-vf', "scale='min(1024,iw)':-2", '-q:v', '4', join(dir, m.preview)]);
      if (readFileSync(join(dir, m.preview)).length > 1_000_000) throw new Error('プレビューが大きすぎます');
    }
    media.set(name, m);
  } catch (e) { failed.push(`${name}: ${e.message}`); }
});

const q = (s) => (s == null ? 'NULL' : `'${String(s).replaceAll("'", "''")}'`), now = Date.now();
const rows = [], notes = [];
for (const d of drafts) {
  if (!d.bubbles.length) { notes.push(`中身なし: ${d.title}`); continue; }
  const bubbles = cleanBubbles(d.bubbles.map((b) => {
    if (b.type === 'text') return { type: 'text', text: b.text.replace(/\[\[(linenamesan|snsnamesan)\]\]/g, '[[name]]') };
    const m = media.get(fileOf(b.url));
    return m ? { type: b.type, url: `${base}/media/${m.name}`, ...(m.preview ? { preview: `${base}/media/${m.preview}` } : {}) } : { type: b.type, url: '' };
  }), { strict: false });
  const unknown = bubbles.flatMap((b) => b.text?.match(/\[\[[^\]]*\]\]/g) || []).filter((f) => !Object.hasOwn(FIELDS, f));
  if (unknown.length) notes.push(`使えない差し込みあり: ${d.title} ${unknown.join(' ')}`);
  rows.push(`INSERT OR IGNORE INTO broadcasts (status,title,bubbles,source,original_at,created_at,updated_at) VALUES ('draft',${q(d.title)},${q(JSON.stringify(bubbles))},${q(`proline:${d.proline_id}`)},${parseJst(d.sent_at) ?? 'NULL'},${now},${now});`);
}
const sql = join(dir, 'drafts.sql'); writeFileSync(sql, `${rows.join('\n')}\n`);
console.log(JSON.stringify({ 下書き: rows.length, 画像と動画: media.size, 作ったプレビュー: [...media.values()].filter((m) => m.preview).length, 取得失敗: failed, 注意: notes }, null, 2));
if (!args.includes('--apply')) process.exit(failed.length ? 1 : 0);

const where = args.includes('--local') ? '--local' : '--remote', wr = (...a) => ex(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...a], { maxBuffer: 1e7 });
const files = [...media.values()].flatMap((m) => [[m.name, m.type], ...(m.preview ? [[m.preview, 'image/jpeg']] : [])]);
let up = 0;
await run(files, where === '--local' ? 1 : 5, async ([name, type]) => { await wr('r2', 'object', 'put', `anchorage-line-media/${name}`, '--file', join(dir, name), '--content-type', type, where); up++; });
await wr('d1', 'execute', 'anchorage-line-crm', where, '--yes', '--file', sql);
console.log(`R2に${up}個保存し、下書きを登録しました（${where}）`);
