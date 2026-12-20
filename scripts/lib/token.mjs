// 本番のトークンを一時ファイル { "LINE_SOURCE_ACCESS_TOKEN": "…" } から読む。本番アカウントのものでなければ止める。値は表示しない
import { readFileSync } from 'node:fs';
export async function productionToken(file) {
  let token;
  try { token = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).LINE_SOURCE_ACCESS_TOKEN.trim(); } catch { console.error('一時ファイルからトークンを読めませんでした'); process.exit(1); }
  const r = await fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: `Bearer ${token}` } });
  const b = await r.json().catch(() => ({}));
  if (r.status !== 200 || b.premiumId !== '@anchoragekick') { console.error(`本番アカウント（@anchoragekick）のトークンではないため中止しました（${r.status}）`); process.exit(1); }
  return token;
}
