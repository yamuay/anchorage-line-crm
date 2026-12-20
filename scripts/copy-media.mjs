// プロライン側に保存されている画像・動画をR2にコピーする（プロライン解約前に1回実行）
// 使い方: node scripts/copy-media.mjs   （npx wrangler login 済みであること）
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';

const S3 = 'https://autolinejp.s3.amazonaws.com/u6iW0tc8ZM/';
const files = new Set();
for (const f of readdirSync('src/config')) {
  for (const m of readFileSync(`src/config/${f}`, 'utf8').matchAll(/['"]((?:image|video)_[0-9a-f]{32}\.\w+)['"]/g)) files.add(m[1]);
}
mkdirSync('.media', { recursive: true });
for (const file of files) {
  const res = await fetch(S3 + file);
  if (!res.ok) { console.error(`× ${file} ${res.status}`); continue; }
  writeFileSync(`.media/${file}`, Buffer.from(await res.arrayBuffer()));
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `anchorage-line-media/${file}`, '--file', `.media/${file}`, '--remote'], { stdio: 'inherit' });
  console.error(`○ ${file}`);
}
console.error(`${files.size}件を処理しました`);
