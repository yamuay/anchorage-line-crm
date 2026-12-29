import { VIEWER, esc, page, thumb } from './html.js';
import { STORES } from './engine.js';
import { COUPONS } from './config/content.js';
import { RICH_MENUS } from './config/richmenus.js';
import { copyAllMedia } from './index.js';
import { importStatus } from './importer.js';
import { InputError, control, countTarget, createBroadcast, progress, runBroadcast, saveDraft, sendTest, upload } from './broadcast.js';
import { broadcastPage, json } from './broadcast-page.js';
import { MAX_MEDIA, REPLY_CLIENT, REPLY_CSS, cleanMedia, mediaLabels } from './reply-client.js';
import { changeScenario, saveScenario, testStep } from './scenario-edit.js';
import { scenariosPage } from './scenario-page.js';
import { login, ownerOnly } from './staff.js';
import { checkSendAt, keywordRules, quota, waiting } from './extras.js';
import { changeSettings, createLink, linksPage, settingsPage, statsPage } from './extra-pages.js';
import { MEDIA_FILES } from './media-files.js';
import { changeRules, rulesPage } from './rules.js';
import { addInflow, inflowSection } from './inflow.js';
import { REPLIES } from './config/content.js';
import { describe, flexButtons, inbox, markRead, serveContent, stickerId, thread, unreadCount } from './messages.js';

export const APP = 'アンカレ・ステップ';
const render = (me, unread, title, body, status = 200) => new Response(page(`${title}｜${APP}`, `<p class="brand">${APP}</p><nav><a href="/admin">友だち</a><a href="/admin/chat">トーク${unread ? ` <span class="unread">${unread}</span>` : ''}</a><a href="/admin/broadcast">一斉配信</a><a href="/admin/scenarios">シナリオ</a><a href="/admin/links">リンク</a><a href="/admin/rules">ルール</a><a href="/admin/stats">集計</a><a href="/admin/qr">入会QR</a><a href="/admin/media">画像・動画</a>${me.role === 'owner' ? '<a href="/admin/settings">設定</a>' : ''}</nav>${body}${VIEWER}`),
  { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
const SOURCE = { chat: '', scenario: '自動配信', reply: '自動応答', broadcast: '一斉配信', proline: 'プロライン' };
const PER_PAGE = 50;

function bubble(m) {
  const ok = m.media_url && /^(https:\/\/|\/media\/|\/admin\/chat-media\/)/.test(m.media_url);
  let b;
  if ((m.kind === 'image' || m.kind === 'imagemap') && ok) b = thumb('image', m.media_url);
  else if (m.kind === 'video' && ok) b = thumb('video', m.media_url);
  else if (m.kind === 'sticker' && stickerId(m)) b = `<img class="stamp" src="https://stickershop.line-scdn.net/stickershop/v1/sticker/${stickerId(m)}/android/sticker.png" alt="スタンプ" loading="lazy">`;
  else b = `<div class="bubble">${esc(describe(m))}${flexButtons(m).map((l) => `<div class="btnlabel">${esc(l)}</div>`).join('')}</div>`;
  const note = [m.kind === 'postback' ? 'ボタンの回答' : '', SOURCE[m.source] || ''].filter(Boolean).join('・');
  return `<div class="msg ${m.direction === 'out' ? 'out' : 'in'}">${b}<div class="meta">${fmt(m.at)}${note ? ` ${note}` : ''}</div></div>`;
}
const fmt = (ms) => (ms ? new Date(ms + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) : '');


export async function handleAdmin(req, env, engine, line) {
  const url = new URL(req.url);
  const p = url.pathname;
  const db = engine.db;
  const auth = await login(req, env, db, engine.now());
  if (auth.locked) return new Response(`ログインの失敗が続いたため、${Math.ceil(auth.locked / 60e3)}分ほどログインできません。`, { status: 429, headers: { 'retry-after': String(Math.ceil(auth.locked / 1000)), 'content-type': 'text/plain; charset=utf-8' } });
  if (auth.unavailable) return new Response('ただいま管理画面を使えません。しばらくしてからもう一度お試しください。', { status: 503, headers: { 'retry-after': '60', 'content-type': 'text/plain; charset=utf-8' } });
  const me = auth.me;
  // realm は半角しか使えない
  if (!me) return new Response('認証が必要です', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="ANCHORAGE STEP", charset="UTF-8"', 'content-type': 'text/plain; charset=utf-8' } });
  // 他のサイトからの送信操作を受け付けない
  const origin = req.headers.get('origin');
  if (req.method === 'POST' && origin && origin !== url.origin) return new Response('不正な送信元です', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const html = async (...a) => render(me, await unreadCount(db), ...a);
  const staff = me.role !== 'owner', denied = staff && ownerOnly(req.method, p);
  // ---- 一斉配信の画面からの操作（JSON・ファイル） ----
  const api = p.match(/^\/admin\/broadcast\/(upload|save|test|count|send|run)$/);
  if (api && req.method === 'POST') {
    if (denied) return Response.json({ error: 'この操作はオーナーだけができます。' }, { status: 403 });
    try {
      if (api[1] === 'upload') return Response.json(await upload(req, env, url));
      const body = await req.json();
      if (api[1] === 'save') return Response.json({ id: await saveDraft(db, body, engine.now()) });
      if (api[1] === 'test') return Response.json(await sendTest(engine, body.bubbles));
      if (api[1] === 'count') return Response.json({ count: await countTarget(db, body.target) });
      if (api[1] === 'send') {
        const id = await createBroadcast(db, body, engine.now(), engine.publicUrl);
        await engine.log(null, 'broadcast', `#${id} ${body.at ? `予約 ${body.at} ` : ''}${body.count}人 (${me.name})`);
        return Response.json({ id });
      }
      await runBroadcast(engine, Number(body.id) || 0);
      const now = await progress(db, Number(body.id) || 0);
      return now ? Response.json(now) : Response.json({ error: '配信が見つかりません。' }, { status: 404 });
    } catch (e) {
      if (!(e instanceof InputError)) console.error('broadcast', e);
      return Response.json({ error: e instanceof InputError ? e.message : `処理に失敗しました：${e.message}` }, { status: e instanceof InputError ? 400 : 500 });
    }
  }
  // ---- シナリオ編集の保存・テスト送信（JSON） ----
  const sapi = p.match(/^\/admin\/scenarios\/(save|test)$/);
  if (sapi && req.method === 'POST') {
    if (denied) return Response.json({ error: 'この操作はオーナーだけができます。' }, { status: 403 });
    try {
      const body = await req.json();
      return Response.json(sapi[1] === 'save' ? await saveScenario(engine, me, body) : await testStep(engine, body));
    } catch (e) {
      if (!(e instanceof InputError)) console.error('scenario', e);
      return Response.json({ error: e instanceof InputError ? e.message : `処理に失敗しました：${e.message}` }, { status: e instanceof InputError ? 400 : 500 });
    }
  }
  const form = req.method === 'POST' ? Object.fromEntries(await req.formData()) : {};
  if (denied || (staff && ownerOnly(req.method, p, form))) return html('操作できません', '<p>この操作はオーナーだけができます。</p>', 403);

  // ---- お客様が送った画像・動画 ----
  const cm = p.match(/^\/admin\/chat-media\/(\d+|p-[0-9a-f]{32})$/);
  if (cm) return serveContent(req, env, line, cm[1]);

  // ---- トーク一覧 ----
  if (p === '/admin/chat') {
    const pg = Math.max(0, Number.parseInt(url.searchParams.get('page'), 10) || 0);
    if (req.method === 'POST' && form.op === 'handled') {
      await db.prepare('UPDATE users SET handled_at=? WHERE user_id=?').bind(engine.now(), form.user || '').run();
      return new Response(null, { status: 303, headers: { location: '/admin/chat?tab=waiting' } });
    }
    const tabs = '<p><a href="/admin/chat">すべて</a> ／ <a href="/admin/chat?tab=waiting">未返信</a></p>';
    if (url.searchParams.get('tab') === 'waiting') {
      const list = await waiting(db, engine.now(), await keywordRules(db));
      const ago = (t) => { const h = Math.floor((engine.now() - t) / 3600e3); return h < 1 ? '1時間以内' : h < 24 ? `${h}時間` : `${Math.floor(h / 24)}日`; };
      return html('未返信', `<h2>未返信（${list.length}人）</h2>${tabs}<p class="small">スタッフがまだ返していない人を、待ち時間の長い順に表示します（30日以内）。自動の返信だけの人も含みます。返信がいらないものは「対応済み」にすると消えます。</p>
        <table><tr><th>名前</th><th>最後のメッセージ</th><th>待ち時間</th><th></th></tr>${list.slice(0, 100).map((r) => `<tr><td><a href="/admin/user/${esc(r.user_id)}#talk">${esc(r.display_name || '(名前なし)')}</a><br><span class="small">${esc(STORES[r.store]?.name || '')} ${r.member ? 'メンバー' : '見込み客'}</span></td><td>${esc(describe(r).slice(0, 80))}${r.n > 1 ? ` <span class="small">ほか${r.n - 1}件</span>` : ''}</td><td>${ago(r.since)}</td><td><form method="post"><input type="hidden" name="op" value="handled"><input type="hidden" name="user" value="${esc(r.user_id)}"><button class="sub">対応済み</button></form></td></tr>`).join('') || '<tr><td colspan="4">未返信はありません。</td></tr>'}</table>`);
    }
    const rows = await inbox(db, { limit: PER_PAGE + 1, offset: pg * PER_PAGE });
    return html('トーク', `<h2>トーク</h2>${tabs}<p class="small">お客様からメッセージが届いた人を、未読の多い順に表示します。ボタンの回答は自動で応答済みのため、未読に数えません。</p>
      <table><tr><th>名前</th><th>最後に届いたメッセージ</th><th>日時</th></tr>
      ${rows.slice(0, PER_PAGE).map((r) => `<tr><td><a href="/admin/user/${esc(r.user_id)}">${esc(r.display_name || '(名前なし)')}</a> ${r.unread ? `<span class="unread">${r.unread}</span>` : ''}<br><span class="small">${esc(STORES[r.store]?.name || '')} ${r.blocked ? 'ブロック' : r.member ? 'メンバー' : '見込み客'}</span></td><td>${esc(describe(r).slice(0, 80))}</td><td>${fmt(r.at)}</td></tr>`).join('') || '<tr><td colspan="3">まだ届いていません。</td></tr>'}</table>
      <p>${pg ? `<a href="?page=${pg - 1}">← 前へ</a>` : ''} ${rows.length > PER_PAGE ? `<a href="?page=${pg + 1}">次へ →</a>` : ''}</p>`);
  }

  // ---- 友だち詳細と操作 ----
  // 返信は /reply に送る。前の版にはこの行き先が無いので、開いたままの画面から送っても、添付を落とさずに 404 で断る
  const um = p.match(/^\/admin\/user\/([\w-]+)(\/reply)?$/);
  if (um) {
    const id = um[1];
    if (um[2] && !(req.method === 'POST' && form.op === 'reply')) return new Response(null, { status: 303, headers: { location: `/admin/user/${id}${url.search}` } });
    let flash = url.searchParams.get('sent') ? '送信しました。' : url.searchParams.get('scheduled') ? '送信を予約しました。' : '';
    let draft = {};
    // 新しい添付は、データベースの入り切り（flags の reply_media）が on のときだけ受け付ける。読めないときも止める
    // deploy や版では変わらない。止めても、予約ずみの添付は、そのまま時刻に送る
    let mediaOff = true;
    try { mediaOff = (await db.prepare("SELECT value FROM flags WHERE name='reply_media'").first())?.value !== 'on'; } catch (e) { console.error('reply_media', e?.name); }
    if (req.method === 'POST' && form.op === 'reply') {
      const target = await engine.getUser(id);
      const text = (form.text || '').trim(), image = (form.image || '').trim();
      draft = { text, image, at: form.at };
      let mediaError = '';
      try { draft.media = cleanMedia(form.media); } catch (e) { if (!(e instanceof InputError)) throw e; mediaError = e.message; }
      const media = draft.media || [];
      if (!target) flash = '';
      else if (target.blocked) flash = 'ブロックされているため送信できません。';
      else if (mediaError) flash = mediaError;
      else if (mediaOff && media.length) flash = '画像・動画の添付は、いま止めています。何も送っていません。添付だけを外しました。残っている本文・画像URL・送信日時でよければ、もう一度「返信する」を押してください。';
      else if (!text && !image && !media.length) flash = '本文を入れるか、画像・動画を選んでください。';
      else if (media.length + (image ? 1 : 0) > MAX_MEDIA) flash = `画像・動画は、画像URLも合わせて${MAX_MEDIA}つまでです。`;
      else if (image && !/^https:\/\/\S+$/.test(image)) flash = '画像URLは https:// で始まるものを入れてください。';
      else {
        try {
          if (form.at) {
            // 添付の無い予約は、media の列に触れない（migration 0012 の前でも、これまでどおり予約できる）
            const cols = ['user_id', 'text', 'image', 'send_at', 'by_name', 'created_at'], vals = [id, text, image, checkSendAt(form.at, engine.now()), me.name, engine.now()];
            if (media.length) { cols.push('media'); vals.push(JSON.stringify(media)); }
            await db.prepare(`INSERT INTO scheduled_messages (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...vals).run();
            await engine.log(id, 'admin', `予約 ${form.at} (${me.name})`);
            return new Response(null, { status: 303, headers: { location: `/admin/user/${id}?scheduled=1` } });
          }
          await engine.sendPush(id, await engine.replyMessages(target, { text, image, media }), 'chat');
          await engine.log(id, 'admin', `reply (${me.name})`);
          // 再読み込みで二重に送らないよう、送信後は表示用のページへ移す
          return new Response(null, { status: 303, headers: { location: `/admin/user/${id}?sent=1` } });
        } catch (e) { if (!(e instanceof InputError)) await engine.log(id, 'error', `返信: ${e.message}`); flash = `送信できませんでした。${e.message}`; }
      }
    } else if (req.method === 'POST' && form.op === 'notify_test') {
      const target = await engine.getUser(id);
      if (!target?.notify || target.blocked) flash = '先に「新着通知を受け取る」をオンにしてください。';
      else {
        try {
          await line.push(id, [{ type: 'text', text: `【テスト通知】\n${engine.notifyText(target, { kind: 'text', body: '新着メッセージの本文がここに表示されます' })}` }]);
          return new Response(null, { status: 303, headers: { location: `/admin/user/${id}?sent=1` } });
        } catch (e) { flash = `送信できませんでした。${e.message}`; }
      }
    } else if (req.method === 'POST') {
      if (form.op === 'notify' && (form.on === '1' || form.on === '0') && await engine.getUser(id)) { await engine.upsertUser(id, { notify: Number(form.on) }); flash = form.on === '1' ? '新着通知をオンにしました。' : '新着通知をオフにしました。'; }
      // 切替の「保留」があると、始めても古い位置のまま残る。先に「停止」で保留を消してもらう（STEP-016 A3 指摘2）
      const want = form.op === 'start' ? form.scenario : form.op === 'join_done' ? STORES[form.store]?.done : null;
      const held = want && await db.prepare("SELECT id FROM enrollments WHERE user_id=? AND scenario=? AND status='held'").bind(id, want).first();
      if (held) flash = '切替の「保留」があるため、始めていません。先に、下のシナリオの一覧で「停止」を押してから、もう一度行ってください。';
      else if (form.op === 'join_done' && STORES[form.store]) { flash = await engine.enroll(id, STORES[form.store].done) ? `${STORES[form.store].name}の入会完了を登録しました。` : '入会完了のシナリオが停止中のため、登録できません。「シナリオ」の画面で有効にしてください。'; }
      else if (form.op === 'start' && Object.hasOwn(await engine.scenarios(), form.scenario || '')) flash = await engine.enroll(id, form.scenario) ? 'シナリオに登録しました。' : 'このシナリオは停止中のため、登録できません。';
      if (form.op === 'stop') { await engine.stopScenario(id, form.scenario); flash = 'シナリオを止めました。'; }
      if (form.op === 'tag_add' && form.tag) { await engine.applyActions(id, { tagsAdd: [form.tag.trim()] }); flash = 'タグを付けました。'; }
      if (form.op === 'tag_remove') { await engine.applyActions(id, { tagsRemove: [form.tag] }); flash = 'タグを外しました。'; }
      if (form.op === 'menu' && RICH_MENUS[form.menu]) { await engine.setMenu(id, form.menu); flash = 'メニューを切り替えました。'; }
      if (form.op === 'unschedule') { await db.prepare("UPDATE scheduled_messages SET status='cancelled' WHERE id=? AND user_id=? AND status='waiting'").bind(Number(form.id) || 0, id).run(); flash = '予約を取り消しました。'; }
      if (form.op === 'coupon_use') {
        // 店頭でクーポン画面を見せてもらえなかったとき用。期限内・未使用のものだけ
        const now = engine.now();
        const r = await db.prepare('UPDATE coupons SET used_at=? WHERE token=? AND user_id=? AND used_at IS NULL AND expires_at>?').bind(now, form.token || '', id, now).run();
        if (r.meta?.changes) { const c = await db.prepare('SELECT kind FROM coupons WHERE token=?').bind(form.token).first(); await engine.log(id, 'coupon_used', `${c.kind} (${me.name})`); flash = 'クーポンを使用済みにしました。'; }
        else flash = 'このクーポンは使用済みか、期限が切れています。';
      }
      if (form.op === 'note') { await engine.upsertUser(id, { note: form.note }); flash = 'メモを保存しました。'; }
      await engine.log(id, 'admin', `${form.op} (${me.name})`);
      await engine.processDue({ maxRounds: 3, maxQueries: 20 });
    }
    const u = await engine.getUser(id);
    if (!u) return html('見つかりません', '<p>友だちが見つかりません。</p>', 404);
    const before = url.searchParams.get('before');
    const talk = await thread(db, id, { before, limit: PER_PAGE });
    await markRead(db, id);
    const tags = await engine.tags(id);
    const enr = (await db.prepare('SELECT * FROM enrollments WHERE user_id=? ORDER BY id DESC LIMIT 20').bind(id).all()).results;
    const ev = (await db.prepare('SELECT * FROM events WHERE user_id=? ORDER BY id DESC LIMIT 30').bind(id).all()).results;
    const templates = (await db.prepare('SELECT title, body FROM templates ORDER BY title').all()).results;
    const coupons = (await db.prepare('SELECT * FROM coupons WHERE user_id=? ORDER BY issued_at DESC LIMIT 20').bind(id).all()).results;
    const booked = (await db.prepare("SELECT * FROM scheduled_messages WHERE user_id=? AND status IN ('waiting','error','sending') ORDER BY id DESC LIMIT 10").bind(id).all()).results;
    const scenarios = await engine.scenarios();
    // 送れなかったあと（/reply）でも、ほかの操作は友だちの画面に送る。古い履歴を見ているときは、その位置のまま
    const at = /^\d+\.\d+$/.test(before || '') ? `?before=${before}` : '', here = `/admin/user/${esc(id)}${at}`;
    const opt = (obj, label) => Object.entries(obj).map(([k, v]) => `<option value="${esc(k)}">${esc(label(k, v))}</option>`).join('');
    return html(u.display_name || id, `
      ${flash ? `<p class="flash">${esc(flash)}</p>` : ''}
      <h2>${esc(u.display_name || '(名前なし)')}</h2>
      <div class="card">友だち追加：${fmt(u.followed_at)} ／ ${u.blocked ? 'ブロック中' : '友だち'} ／ 店舗：${esc(STORES[u.store]?.name || '-')} ／ ${u.member ? 'メンバー' : '見込み客'} ／ メニュー：${esc(u.rich_menu || '-')}<br>
        タグ：${tags.map((t) => `<form method="post" action="${here}" style="display:inline"><input type="hidden" name="op" value="tag_remove"><input type="hidden" name="tag" value="${esc(t)}"><span class="tag">${esc(t)} <button class="sub" style="padding:0 4px">×</button></span></form>`).join('') || 'なし'}</div>
      <h3 id="talk">トーク</h3>
      <div class="talk">${talk.older ? `<p><a href="/admin/user/${esc(id)}?before=${talk.older}#talk">↑ 古い履歴を見る</a></p>` : ''}${talk.list.map(bubble).join('') || 'まだトークはありません。'}${before ? `<p><a href="/admin/user/${esc(id)}#talk">↓ 最新に戻る</a></p>` : ''}</div>
      ${before ? '' : '<script>{const t=document.querySelector(".talk");t.scrollTop=t.scrollHeight}</script>'}
      <div class="card">${u.blocked ? 'ブロックされているため返信できません。' : `${REPLY_CSS}<form method="post" id="reply" autocomplete="off" action="/admin/user/${esc(id)}/reply${at}"><input type="hidden" name="op" value="reply"><input type="hidden" name="media">
        ${templates.length ? `<p>定型文 <select onchange="const t=this.form.text;t.setRangeText(this.value,t.selectionStart,t.selectionEnd,'end');this.selectedIndex=0;t.focus()"><option value="">選ぶと本文に入ります</option>${templates.map((t) => `<option value="${esc(t.body)}">${esc(t.title)}</option>`).join('')}</select></p>` : ''}
        <textarea name="text" maxlength="4500" placeholder="返信を入力">${esc(draft.text)}</textarea>
        ${mediaOff ? '<p class="small">画像・動画の添付は、いま止めています。</p>' : ''}<div${mediaOff ? ' hidden' : ''}><p><label>画像・動画を添付（合わせて${MAX_MEDIA}つまで） <input type="file" id="files" accept="image/jpeg,image/png,video/mp4" multiple></label> <span class="small" id="state"></span></p>
        <p class="small">画像はJPEG・PNG（10MBまで）、動画はMP4（200MBまで）。本文のあとに、並んでいる順で届きます。選んだファイルは、送らなくても、URLを知っている人なら見られる場所に保存されます。</p>
        <div class="att" id="att"></div></div><p id="msg" hidden></p>
        <details${draft.image ? ' open' : ''}><summary class="small">画像をURLで指定する</summary><p>画像URL（https）<input name="image" size="40" value="${esc(draft.image)}"></p></details><p>送信日時（空なら今すぐ） <input type="datetime-local" name="at" value="${esc(draft.at)}"></p><button>返信する</button>
        <p class="small">返信は、LINE公式アカウントの月間メッセージ通数に数えられます（1回につき1通）。予約は5分おきに確かめて送るため、最大5分ほど遅れます。</p></form>
        <script type="application/json" id="cfg">${json({ media: (!mediaOff && draft.media) || [], max: MAX_MEDIA, map: {} })}</script><script>${REPLY_CLIENT}</script>`}
        ${booked.map((b) => `<p class="small">${{ waiting: '予約中', sending: '送信中', error: '送信失敗' }[b.status]}：${fmt(b.send_at)} ${esc([(b.text || '').slice(0, 60), ...mediaLabels(b.media, b.image)].filter(Boolean).join(' '))} ${esc(b.error || '')}${b.status === 'waiting' ? ` <form method="post" action="${here}" style="display:inline"><input type="hidden" name="op" value="unschedule"><input type="hidden" name="id" value="${b.id}"><button class="sub">取消</button></form>` : ''}</p>`).join('')}</div>
      <div class="card" id="coupons"><b>クーポン</b>
        ${coupons.length ? `<table><tr><th>種類</th><th>発行</th><th>期限</th><th>状態</th></tr>${coupons.map((c) => {
          const now = engine.now();
          const state = c.used_at ? `使用済み（${fmt(c.used_at)}）` : c.expires_at <= now ? '期限切れ' : `未使用 <form method="post" action="${here}" style="display:inline" onsubmit="return confirm('使用済みにしますか？')"><input type="hidden" name="op" value="coupon_use"><input type="hidden" name="token" value="${esc(c.token)}"><button>使用済みにする</button></form>`;
          return `<tr><td><a href="/c/${esc(c.token)}" target="_blank" rel="noreferrer">${esc(COUPONS[c.kind]?.title || c.kind)}</a></td><td>${fmt(c.issued_at)}</td><td>${fmt(c.expires_at)}</td><td>${state}</td></tr>`;
        }).join('')}</table>` : '<p class="small">まだ発行していません。</p>'}</div>
      <div class="card"><b>入会完了（アンカレ・ラウンジ登録後に押す）</b><br>
        ${Object.entries(STORES).map(([k, s]) => `<form method="post" action="${here}" style="display:inline"><input type="hidden" name="op" value="join_done"><input type="hidden" name="store" value="${k}"><button>${esc(s.name)}</button></form>`).join(' ')}</div>
      <div class="card">
        <form method="post" action="${here}"><input type="hidden" name="op" value="start">シナリオ登録 <select name="scenario">${opt(Object.fromEntries(Object.entries(scenarios).filter(([, s]) => s.enabled)), (k, v) => `${k}: ${v.name}`)}</select> <button>登録</button></form><br>
        <form method="post" action="${here}"><input type="hidden" name="op" value="menu">メニュー切替 <select name="menu">${opt(RICH_MENUS, (k) => k)}</select> <button>切替</button></form><br>
        <form method="post" action="${here}"><input type="hidden" name="op" value="tag_add">タグ追加 <input name="tag"> <button>追加</button></form><br>
        <form method="post" action="${here}"><input type="hidden" name="op" value="note">メモ <input name="note" value="${esc(u.note || '')}" size="40"> <button>保存</button></form>
      </div>
      ${me.role !== 'owner' ? '' : `<div class="card"><b>新着通知（スタッフ用）：${u.notify ? 'オン' : 'オフ'}</b>
        <p class="small">オンにすると、お客様からメッセージが届いたときに、この人のLINEへ通知します。通知1回につき月間メッセージ通数を1通使います。同じお客様については、未読の間は30分に1回までです。</p>
        <form method="post" action="${here}" style="display:inline"><input type="hidden" name="op" value="notify"><input type="hidden" name="on" value="${u.notify ? 0 : 1}"><button${u.notify ? ' class="sub"' : ''}>${u.notify ? '通知をやめる' : '新着通知を受け取る'}</button></form>
        ${u.notify ? `<form method="post" action="${here}" style="display:inline"><input type="hidden" name="op" value="notify_test"><button>テスト通知を送る（1通）</button></form>` : ''}</div>`}
      <h3>シナリオ</h3><table><tr><th>シナリオ</th><th>進行</th><th>次の送信</th><th>状態</th><th></th></tr>
        ${enr.map((e) => `<tr><td>${esc(e.scenario)}: ${esc(scenarios[e.scenario]?.name || '（削除済み）')}</td><td>${e.step}/${scenarios[e.scenario]?.steps.length ?? '?'}</td><td>${e.status === 'active' ? fmt(e.next_at) : ''}</td><td>${esc(e.status)}${e.status === 'active' && scenarios[e.scenario]?.enabled === false ? '（シナリオ停止中）' : ''}</td>
        <td>${['active', 'held'].includes(e.status) ? `<form method="post" action="${here}"><input type="hidden" name="op" value="stop"><input type="hidden" name="scenario" value="${esc(e.scenario)}"><button class="sub">停止</button></form>` : ''}</td></tr>`).join('')}</table>
      <h3>履歴</h3><table>${ev.map((e) => `<tr><td>${fmt(e.at)}</td><td>${esc(e.kind)}</td><td>${esc(e.detail)}</td></tr>`).join('')}</table>`);
  }

  // ---- 一斉配信 ----
  if (p === '/admin/broadcast') return html('一斉配信', await broadcastPage(db, url, me, url.searchParams.get('id') ? null : await quota(line), env.PUBLIC_URL));
  // ---- シナリオ ----
  if (p === '/admin/scenarios') {
    let error = '';
    if (req.method === 'POST') {
      try {
        const r = await changeScenario(engine, me, form);
        return new Response(null, { status: 303, headers: { location: `/admin/scenarios?${r.id ? `id=${r.id}&` : ''}done=${r.msg}` } });
      } catch (e) { if (!(e instanceof InputError)) throw e; error = e.message; }
    }
    return html('シナリオ', await scenariosPage(engine, url, me, error), error ? 400 : 200);
  }
  // ---- リンク・集計・設定 ----
  if (p === '/admin/links') {
    const scenarios = await engine.scenarios();
    let flash = '';
    if (req.method === 'POST' && form.op === 'inflow') {
      try { await addInflow(db, form, scenarios, engine.now()); flash = '流入リンクを作りました。'; } catch (e) { if (!(e instanceof InputError)) throw e; flash = e.message; }
    } else if (req.method === 'POST') flash = await createLink(db, form, engine.now());
    return html('リンク', `${await linksPage(db, env, url, me, flash)}${url.searchParams.get('id') ? '' : await inflowSection(db, env, me, scenarios)}`);
  }
  if (p === '/admin/rules') {
    const scenarios = await engine.scenarios();
    const flash = req.method === 'POST' ? await changeRules(db, form, scenarios, engine.now()) : '';
    return html('IF-THENルール', await rulesPage(db, me, { replies: Object.keys(REPLIES), scenarios, flash }));
  }
  if (p === '/admin/stats') return html('集計', await statsPage(db, engine.now(), await quota(line)));
  if (p === '/admin/settings') {
    const res = await html('設定', await settingsPage(engine, req.method === 'POST' ? await changeSettings(engine, form) : {}, { q: url.searchParams.get('staff_q') || '', pick: url.searchParams.get('pick') || '' }));
    res.headers.set('cache-control', 'no-store');
    return res;
  }
  if (p === '/admin/broadcast/delete' && req.method === 'POST') {
    await db.prepare("DELETE FROM broadcasts WHERE id=? AND status='draft'").bind(Number(form.id) || 0).run();
    return new Response(null, { status: 303, headers: { location: '/admin/broadcast#drafts' } });
  }
  if (p === '/admin/broadcast/control' && req.method === 'POST') {
    await control(db, Number(form.id) || 0, form.op, engine.now());
    return new Response(null, { status: 303, headers: { location: `/admin/broadcast?${form.op === 'unschedule' ? 'draft' : 'id'}=${Number(form.id) || 0}` } });
  }

  // ---- 画像・動画のR2コピー ----
  if (p === '/admin/media') {
    if (!env.MEDIA) return html('画像・動画', '<p>R2が設定されていません。</p>');
    let result = '';
    if (req.method === 'POST') {
      const r = await copyAllMedia(env, MEDIA_FILES);
      result = `<p class="flash">コピー済み ${r.done.length}件 ／ 失敗 ${r.failed.length}件 ${esc(r.failed.join(', '))}</p>`;
    }
    const have = [];
    for (const f of MEDIA_FILES) if (await env.MEDIA.head(f)) have.push(f);
    return html('画像・動画', `${result}<h2>画像・動画</h2><div class="card">R2に保存済み ${have.length} / ${MEDIA_FILES.length}件</div>
      ${me.role === 'owner' ? '<form method="post"><button>プロラインからまとめてコピー</button></form>' : ''}
      <table>${MEDIA_FILES.map((f) => `<tr><td>${f.endsWith('.mp4') ? thumb('video', `/media/${f}`, '/media/video-preview.jpg') : thumb('image', `/media/${f}`)}</td><td class="small">${esc(f)}</td><td>${have.includes(f) ? '保存済み' : '未コピー'}</td></tr>`).join('')}</table>`);
  }

  // ---- 入会申込QR ----
  if (p === '/admin/qr') {
    const base = env.PUBLIC_URL;
    return html('入会QR', `<h2>入会申込QRコード用のURL</h2><p>このURLをQRコードにして店舗に掲示します（LINE公式アカウントの管理画面やQRコード作成ツールで作れます）。読み取るとLINEが開き、申込メッセージを送ると入会フォームのURLが届きます。</p>
      <table>${Object.entries(STORES).map(([k, s]) => `<tr><td>${esc(s.name)}</td><td><a href="${base}/j/${k}">${base}/j/${k}</a></td></tr>`).join('')}</table>`);
  }

  // ---- 履歴取り込みの再実行（失敗したファイルを待ちに戻す。オーナーのみ） ----
  if (p === '/admin/import/retry' && req.method === 'POST') {
    await db.prepare("UPDATE import_chunks SET status='pending', attempts=0, error=NULL WHERE status='error'").run();
    return new Response(null, { status: 303, headers: { location: '/admin' } });
  }

  // ---- 友だち一覧・検索 ----
  // 一覧は /admin（と /admin/friends）だけ。未実装の /admin/... は一覧に化けさせず 404 にする
  if (!['/admin', '/admin/', '/admin/friends'].includes(p)) return html('見つかりません', '<h2>ページが見つかりません</h2><p>このページはまだありません。<a href="/admin">友だち一覧へ戻る</a></p>', 404);
  const q = url.searchParams.get('q') || '';
  const rows = (q
    ? await db.prepare('SELECT * FROM users WHERE display_name LIKE ? ORDER BY followed_at DESC LIMIT 100').bind(`%${q}%`).all()
    : await db.prepare('SELECT * FROM users ORDER BY followed_at DESC LIMIT 50').all()).results;
  const stat = await db.prepare("SELECT COUNT(*) AS total, SUM(blocked) AS blocked, SUM(CASE WHEN member=1 AND blocked=0 THEN 1 ELSE 0 END) AS members FROM users").first();
  const queued = await db.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE status='active'").first();
  const im = await importStatus(db, engine.now());
  return html('友だち', `<h2>友だち</h2>
    ${im ? `<div class="card"><b>プロラインの履歴の取り込み：${im.pending ? '進行中' : im.errors ? '失敗あり' : '完了'}</b><br>${im.finished.toLocaleString('ja-JP')} / ${im.total.toLocaleString('ja-JP')}件（ファイル ${im.done} / ${im.chunks}）${im.errors ? ` ／ 失敗 ${im.errors}ファイル` : ''}${im.eta ? ` ／ 完了予定 ${fmt(im.eta).slice(0, 10)}ごろ` : ''}${im.last_at ? ` ／ 最後の取り込み ${fmt(im.last_at)}` : ''}${im.errors && me.role === 'owner' ? '<form method="post" action="/admin/import/retry" style="margin-top:6px"><button>失敗したファイルを再実行</button></form>' : ''}</div>` : ''}
    <div class="card">合計 ${stat.total ?? 0}人 ／ ブロック ${stat.blocked ?? 0}人 ／ メンバー ${stat.members ?? 0}人 ／ 配信待ちシナリオ ${queued.n}件</div>
    <form><input name="q" value="${esc(q)}" placeholder="名前で検索"> <button>検索</button></form>
    <table><tr><th>名前</th><th>追加日</th><th>店舗</th><th>状態</th></tr>
    ${rows.map((u) => `<tr><td><a href="/admin/user/${esc(u.user_id)}">${esc(u.display_name || u.user_id)}</a></td><td>${fmt(u.followed_at)}</td><td>${esc(STORES[u.store]?.name || '')}</td><td>${u.blocked ? 'ブロック' : u.member ? 'メンバー' : '見込み客'}</td></tr>`).join('')}</table>`);
}
