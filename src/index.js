import { Line, verifySignature } from './line.js';
import { Engine, STORES } from './engine.js';
import { KEYWORDS } from './config/content.js';
import { COUPONS } from './config/content.js';
import { VIDEO_PREVIEW_B64 } from './preview.js';
import { handleAdmin } from './admin.js';
import { esc, page } from './html.js';
import { runImport } from './importer.js';
import { runPending, startDue } from './broadcast.js';
import { REPLY_CRON, runReplies } from './reply.js';
import { openLink } from './links.js';
import { cleanLoginFailures } from './staff.js';
import { inflowCallback, openInflow } from './inflow.js';

const S3_BASE = 'https://autolinejp.s3.amazonaws.com/u6iW0tc8ZM/';

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    env.PUBLIC_URL = env.PUBLIC_URL || url.origin;
    const line = new Line(env.LINE_CHANNEL_ACCESS_TOKEN, undefined, !!env.SEND_STOP);
    const engine = new Engine(env, line);
    const p = url.pathname;

    // 旧URL（crm.anchorage.asia）→ 正URL（step.anchorage.asia）へ 301。パスとクエリはそのまま。
    // LINE の Webhook は転送を追わないため、/webhook だけは旧URLでもそのまま処理する。
    const moved = legacyRedirect(url, env);
    if (moved && p !== '/webhook') return Response.redirect(moved, 301);

    if (p === '/') return Response.redirect(`${url.origin}/admin`, 302);

    if (p === '/webhook' && req.method === 'POST') {
      const body = await req.text();
      if (!(await verifySignature(env.LINE_CHANNEL_SECRET, body, req.headers.get('x-line-signature')))) return new Response('bad signature', { status: 401 });
      const { events = [] } = JSON.parse(body);
      ctx.waitUntil((async () => {
        for (const ev of events) {
          try { await engine.handleEvent(ev); } catch (e) { console.error('event', e); }
        }
        await engine.processDue({ maxRounds: 5 });
      })());
      return new Response('ok');
    }

    if (p.startsWith('/media/')) return serveMedia(req, env, decodeURIComponent(p.slice(7)));

    // 入会申込QRコード：/j/ohashi → LINEのトークに申込キーワードを入力した状態で開く
    const j = p.match(/^\/j\/(\w+)$/);
    if (j && STORES[j[1]]) {
      const kw = Object.keys(KEYWORDS).find((k) => k.includes(STORES[j[1]].tag) && k.startsWith('メンバー登録申込'));
      return Response.redirect(`https://line.me/R/oaMessage/${encodeURIComponent(env.LINE_OA_ID)}/?${encodeURIComponent(kw)}`, 302);
    }

    // 流入リンク：LINEログインで本人を確かめてからタグを付ける
    if (p === '/f/callback') return inflowCallback(req, env, engine);
    const f = p.match(/^\/f\/(\w{8})$/);
    if (f) return openInflow(req, env, engine, f[1]);

    // クリック計測用の短いURL
    const l = p.match(/^\/l\/(\w{8})(?:\/([\w-]{1,40}))?$/);
    if (l) {
      const { res, after } = await openLink(req, engine, l[1], l[2]);
      if (after) ctx.waitUntil(after.catch((e) => console.error('click', e)));
      return res;
    }

    const c = p.match(/^\/c\/(\w+)(\/use)?$/);
    if (c) return couponPage(engine, c[1], !!c[2] && req.method === 'POST');

    if (p === '/admin' || p.startsWith('/admin/')) return handleAdmin(req, env, engine, line);

    return new Response('Not found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    const engine = new Engine(env, new Line(env.LINE_CHANNEL_ACCESS_TOKEN, undefined, !!env.SEND_STOP));
    if (engine.line.stopped) { console.log('送信を止めているので、定期実行は何もしません'); return; }
    // 1人あての返信・予約は、別の回（1分ずらした定期実行）で送る。枠を分け合わないので、互いに遅らせない
    if (event.cron === REPLY_CRON) { ctx.waitUntil(runReplies(engine)); return; }
    ctx.waitUntil((async () => {
      let busy = false;
      try { await engine.processDue(); await startDue(engine); busy = await runPending(engine); } finally {
        // 一斉配信の途中や、配信が重なったときは、履歴の取り込みを次の回に回す
        if (!busy && engine.db.count < 38) await runImport(env);
      }
    })());
    // 取り込みや配信が失敗しても、ログイン失敗の記録の掃除は別に行う（Codex STEP-003-A2 指摘5）
    ctx.waitUntil(cleanLoginFailures(env.DB, Date.now()).catch((e) => console.error('login cleanup', e?.message || e)));
  },
};

// 旧ホストへのリクエストなら、正URLでの同じパス・クエリを返す（それ以外は null）
export function legacyRedirect(url, env) {
  const legacy = String(env.LEGACY_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!legacy.includes(url.hostname.toLowerCase())) return null;
  let target;
  try { target = new URL(env.PUBLIC_URL); } catch { return null; }
  if (target.hostname.toLowerCase() === url.hostname.toLowerCase()) return null;
  return `${target.origin}${url.pathname}${url.search}`;
}

async function serveMedia(req, env, file) {
  if (!/^[\w.-]+$/.test(file)) return new Response('bad', { status: 400 });
  if (file === 'video-preview.jpg') {
    const bin = Uint8Array.from(atob(VIDEO_PREVIEW_B64), (ch) => ch.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' } });
  }
  if (env.MEDIA) {
    // iPhoneの動画再生は一部分ずつ（Range）読む
    const ranged = req.headers.has('range');
    let obj;
    try { obj = await env.MEDIA.get(file, ranged ? { range: req.headers } : undefined); } catch { return new Response('range', { status: 416 }); }
    if (obj && ranged && obj.range) {
      const offset = obj.range.suffix != null ? obj.size - obj.range.suffix : obj.range.offset || 0;
      const length = obj.range.suffix ?? obj.range.length ?? obj.size - offset;
      return new Response(obj.body, { status: 206, headers: { 'content-type': obj.httpMetadata?.contentType || guessType(file), 'cache-control': 'public, max-age=86400', 'accept-ranges': 'bytes', 'content-range': `bytes ${offset}-${offset + length - 1}/${obj.size}`, 'content-length': String(length) } });
    }
    if (obj) return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType || guessType(file), 'cache-control': 'public, max-age=86400', 'accept-ranges': 'bytes' } });
  }
  // R2にまだ無いものはプロライン側の保存先から取得（解約前の移行期間用）
  const res = await fetch(S3_BASE + file);
  if (!res.ok) return new Response('not found', { status: 404 });
  if (env.MEDIA) {
    // 取得したついでにR2へ保存（以後はR2から配信）
    const buf = await res.arrayBuffer();
    await env.MEDIA.put(file, buf, { httpMetadata: { contentType: guessType(file) } });
    return new Response(buf, { headers: { 'content-type': guessType(file), 'cache-control': 'public, max-age=86400' } });
  }
  return new Response(res.body, { headers: { 'content-type': guessType(file), 'cache-control': 'public, max-age=3600' } });
}

// 設定ファイルに出てくる画像・動画をまとめてR2へコピー（管理画面から実行）
export async function copyAllMedia(env, files) {
  const done = [], failed = [];
  for (const file of files) {
    if (await env.MEDIA.head(file)) { done.push(file); continue; }
    const res = await fetch(S3_BASE + file);
    if (!res.ok) { failed.push(`${file} (${res.status})`); continue; }
    await env.MEDIA.put(file, res.body, { httpMetadata: { contentType: guessType(file) } });
    done.push(file);
  }
  return { done, failed };
}
const guessType = (f) => (f.endsWith('.mp4') ? 'video/mp4' : f.endsWith('.png') ? 'image/png' : 'image/jpeg');

async function couponPage(engine, token, use) {
  const db = engine.db;
  const c = await db.prepare('SELECT * FROM coupons WHERE token=?').bind(token).first();
  if (!c) return new Response(page('クーポン', '<p>クーポンが見つかりません。</p>'), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const def = COUPONS[c.kind];
  const now = engine.now();
  if (use && !c.used_at && c.expires_at > now) {
    await db.prepare('UPDATE coupons SET used_at=? WHERE token=?').bind(now, token).run();
    await engine.log(c.user_id, 'coupon_used', c.kind);
    c.used_at = now;
  }
  const fmt = (ms) => new Date(ms + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16);
  const state = c.used_at ? `<div class="badge used">使用済み（${fmt(c.used_at)}）</div>`
    : c.expires_at <= now ? '<div class="badge used">有効期限が切れました</div>'
    : `<div class="badge">有効期限：${fmt(c.expires_at)} まで</div>
       <form method="post" action="/c/${esc(token)}/use" onsubmit="return confirm('スタッフが操作します。使用済みにしますか？')">
         <button class="use">スタッフ用：使用済みにする</button></form>`;
  const body = `<div class="coupon" style="border-color:${def.color}">
    <h1 style="background:${def.color}">${esc(def.title)}</h1>
    <img src="${esc(def.image.startsWith('https://') ? def.image : `/media/${def.image}`)}" alt="">
    ${state}
    <p class="desc">${esc(def.body).replaceAll('\n', '<br>')}</p></div>`;
  return new Response(page(def.title, body), { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
