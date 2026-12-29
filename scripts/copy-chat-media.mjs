// トーク内の画像・動画を、プロラインの保存先からR2（管理画面だけで見られる chat/ 以下）へコピーする
// 使い方: node scripts/copy-chat-media.mjs <media.json> --bucket <R2のバケット名> [--check]
//   --check は書き込まず、取得できるかと合計サイズだけ調べる。途中で止まっても、再実行すると続きから進む
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProlineS3 } from './lib/proline.mjs';

const ex = promisify(execFile), args = process.argv.slice(2), check = args.includes('--check');
const bucket = args[args.indexOf('--bucket') + 1];
if (!args[0] || args[0].startsWith('--') || (!check && (!args.includes('--bucket') || !bucket))) { console.error('使い方はこのファイルの先頭を見てください'); process.exit(1); }
const doneFile = `${args[0]}.${bucket}.done`;
const done = new Set(!check && existsSync(doneFile) ? readFileSync(doneFile, 'utf8').split('\n') : []);
const queue = Object.entries(JSON.parse(readFileSync(args[0], 'utf8'))).filter(([id, m]) => /^p-[0-9a-f]{32}$/.test(id) && isProlineS3(m.url) && !done.has(id));
const total = queue.length, dir = mkdtempSync(join(tmpdir(), 'chat-media-'));
let ok = 0, bytes = 0; const failed = [];
async function one([id, m]) {
  const r = await fetch(m.url, { method: check ? 'HEAD' : 'GET' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (check) { bytes += Number(r.headers.get('content-length')) || 0; return; }
  const f = join(dir, id), buf = Buffer.from(await r.arrayBuffer());
  writeFileSync(f, buf);
  const head = buf.subarray(0, 12).toString('latin1');
  const type = head.startsWith('\xff\xd8') ? 'image/jpeg' : head.startsWith('\x89PNG') ? 'image/png' : head.startsWith('GIF8') ? 'image/gif' : head.slice(4, 8) === 'ftyp' ? 'video/mp4' : 'application/octet-stream';
  try {
    await ex(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'r2', 'object', 'put', `${bucket}/chat/${id}`, '--file', f, '--content-type', type, '--remote'], { maxBuffer: 1e7 });
  } finally { rmSync(f, { force: true }); }
  appendFileSync(doneFile, `${id}\n`); bytes += buf.length;
}
await Promise.all(Array.from({ length: check ? 16 : 4 }, async () => {
  for (let x; (x = queue.shift());) {
    let err;
    for (let i = 0; i < 3; i++) { try { await one(x); err = null; break; } catch (e) { err = e; } }
    if (err) failed.push([x[0], String(err.message).slice(0, 80)]); else ok++;
  }
}));
rmSync(dir, { recursive: true, force: true });
const why = {}; for (const [, e] of failed) why[e] = (why[e] || 0) + 1;
console.log(JSON.stringify({ 対象: total, 成功: ok, 失敗: failed.length, 失敗の理由: why, 合計MB: Math.round(bytes / 1e6), 済みで省略: done.size ? done.size - 1 : 0, 失敗した画像: failed.map(([id]) => id) }));
process.exit(failed.length ? 1 : 0);
