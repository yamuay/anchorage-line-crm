// 設定（定型文・キーワード・スタッフ）、リンク、集計の画面
import { esc } from './html.js';
import { InputError } from './broadcast.js';
import { KEYWORDS, STORES } from './config/content.js';
import { loadScenarios } from './scenarios.js';
import { addLink } from './links.js';
import { addStaff, nextLogin, resetStaff, sendLogin, setNotify, staffCandidates, withIcons } from './staff.js';
import { setDelivery, stopStatus } from './stop.js';
import { canPartial, keywordRules, monthly, saveKeyword } from './extras.js';

const fmt = (ms) => (ms ? new Date(ms + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) : '');
const post = (path, hidden, inner, ask) => `<form method="post" action="${path}"${ask ? ` onsubmit="return confirm('${ask}')"` : ''} style="display:inline">${Object.entries(hidden).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}${inner}</form>`;

// 設定の変更。結果の文と、作ったばかりのパスワード（この1回だけ画面に出す）を返す
export async function changeSettings(engine, form) {
  const db = engine.db, now = engine.now();
  const id = Number(form.id) || 0;
  try {
    if (form.op === 'template_save') {
      const title = String(form.title || '').trim().slice(0, 100), body = String(form.body || '').trim();
      if (!title || !body || body.length > 4500) throw new InputError('名前と本文を入れてください（本文は4500文字まで）。');
      if (id) await db.prepare('UPDATE templates SET title=?, body=?, updated_at=? WHERE id=?').bind(title, body, now, id).run();
      else await db.prepare('INSERT INTO templates (title,body,updated_at) VALUES (?,?,?)').bind(title, body, now).run();
      return { flash: '定型文を保存しました。' };
    }
    if (form.op === 'template_delete') { await db.prepare('DELETE FROM templates WHERE id=?').bind(id).run(); return { flash: '定型文を削除しました。' }; }
    if (form.op === 'keyword_save') { await saveKeyword(db, form, now); return { flash: 'キーワードを保存しました。' }; }
    if (form.op === 'keyword_delete') { await db.prepare('DELETE FROM keyword_rules WHERE keyword=?').bind(form.keyword || '').run(); return { flash: 'キーワードを削除しました。' }; }
    if (form.op === 'delivery' && ['stop', 'go'].includes(form.to)) {
      // 切替で入れた「保留」が残ったまま再開すると、新しい人だけが動き、移した人が止まったままになる（STEP-016 A4 指摘6）
      // 切替のデータを入れたあとは、最後の差分（last-users.sql）が終わるまで再開しない
      if (form.to === 'go' && await db.prepare("SELECT 1 FROM flags WHERE name='cutover' AND NOT EXISTS (SELECT 1 FROM flags WHERE name='cutover_done')").first()) return { flash: '切替の最後の差分がまだ終わっていないため、再開していません。担当のClaudeに確かめてもらってください。' };
      if (form.to === 'go') { const { held } = await stopStatus(db); if (held) return { flash: `切替の「保留」が ${held}件残っているため、再開していません。担当のClaudeに、保留の解除（4-start.sql）を確かめてもらってください。` }; }
      await setDelivery(db, form.to === 'stop'); await engine.log(null, 'delivery', form.to);
      return { flash: form.to === 'stop' ? '配信をすべて止めました。' : '配信を再開しました。' };
    }
    if (form.op === 'staff_add') return { flash: 'スタッフを追加しました。', issued: await addStaff(db, form, now) };
    if (form.op === 'staff_reset') return { flash: '新しいパスワードを作りました。', issued: await resetStaff(db, id) };
    if (form.op === 'staff_notify') return { flash: await setNotify(db, id, form.on === '1') };
    if (form.op === 'staff_send') return { flash: await sendLogin(engine, id) };
    if (form.op === 'staff_delete') { await db.prepare('DELETE FROM staff WHERE id=?').bind(id).run(); return { flash: 'スタッフを削除しました。もうログインできません。' }; }
    return { flash: '' };
  } catch (e) { if (e instanceof InputError) return { flash: e.message }; throw e; }
}

// 配信をまとめて止めるスイッチと、Webhookの切り戻し手順（詳しくは docs/webhook-failover.md）
const failover = (st, S) => `<h3 id="failover">配信の停止と、Webhookの切り戻し（目安15分）</h3>
  <div class="card"><b>配信：${st.stopped ? '停止中' : '動いています'}</b>
  <p class="small">送信待ちのシナリオ ${st.waiting}件${st.held ? ` ／ 切替の保留 ${st.held}件` : ''} ／ 送信中・予約中の一斉配信 ${st.broadcasts}件 ／ 一斉配信の結果を待っている人 ${st.moving}人 ／ 1人あての予約返信 ${st.replies}件</p>
  ${st.stopped ? post(`${S}#failover`, { op: 'delivery', to: 'go' }, '<button>配信を再開する</button>', '止めていた間に時刻が過ぎたものは、再開するとすぐに送られます。プロラインに戻していたときは押さないでください。再開しますか？') : post(`${S}#failover`, { op: 'delivery', to: 'stop' }, '<button>配信をすべて止める</button>', 'シナリオと一斉配信をすべて止めます。止めますか？')}
  <p class="small">止まるもの：シナリオ、一斉配信、IF-THENルールのメッセージ。止まらないもの：お客様への自動返信、スタッフの返信、1人あての予約返信、新着通知。止めても、続きの位置と予約の時刻は残ります。</p></div>
  <div class="card"><p class="small">アンカレ・ステップが応答しない・二重に届くなどのときに、LINEの受け口をプロラインへ戻す手順です。プロラインを解約するまで使えます。担当：オーナー（Ryota）。</p>
  <ol><li>上の「配信をすべて止める」を押し、「停止中」と出ることを確かめる（二重に届くのを防ぐため、必ず最初に）</li>
  <li>LINE Developers で本番チャネル（@anchoragekick）を開き、「Messaging API設定」の Webhook URL を、控えておいたプロラインのURLに書き換えて「更新」→「検証」（成功を確認）</li>
  <li>この画面を開き直し、「停止中」のままで、「一斉配信の結果を待っている人」が 0 人になったことを確かめる（シナリオとルールの分は、この数に入りません。15分以上たっても残るときは、届いたか分からない人として控え、次へ進みます。止める直前に送り始めたものは取り消せません）。1人あての予約返信は止まらないので、いらないものは友だちの画面で取り消す</li>
  <li>自分のLINEから本番アカウントに「こんにちは」を1通送り、プロラインの自動返信が届くことを確認</li>
  <li>担当のClaudeに、リッチメニューを元に戻すことを頼む。<b>止めてから15分以上たったら</b>、2つの一覧を頼む（①アンカレ・ステップから送った分と「送れたか分からない分」 ②アンカレ・ステップだけが受けた動きと、止めたシナリオ。早く作ると、止めた瞬間に動いていた分が入りません）</li>
  <li>②を見て、入会した人と店舗を答えた人だけを、プロラインで先に直す（見込み客向けのシナリオから外し、タグと店舗のメニューを直し、どこまで届いたかを見てから移す。移す先は、下のリンクの文書の「人ごとの移す先」の表のとおり）。ほかの「止めたシナリオ」の人は会員に移さず、止めた理由を見て、プロラインでも止めるか、続けるかを決める</li>
  <li>そのあとで、①を見て、通ごとに戻すかを決めてから、プロラインで「稼働中」に戻す。「送信済み」の人がいる通は、戻すとその人にもう一度届くことがあり、「不明」の人がいる通は、届いたかを確かめるまで「工事中」のままにする</li>
  <li>②の残りの人（友だち追加・入会申込み・返していないメッセージ）を、プロラインの画面で直す（同じ文書の「残りの人と一斉配信」）。予約していた一斉配信は、ここで取り消し、要るものはプロラインで作り直す。店舗の入会申込QRを新しいものに替えていたら、元のQRに戻す</li></ol>
  <p class="small">この画面が開かないときの止め方と詳しい手順：<a href="https://github.com/yamuay/anchorage-line-crm/blob/main/docs/webhook-failover.md" target="_blank" rel="noopener">docs/webhook-failover.md（GitHub）</a></p></div>`;

export async function settingsPage(engine, { flash, issued } = {}, { q = '', pick = '' } = {}) {
  const { db, line } = engine;
  const S = '/admin/settings';
  const templates = (await db.prepare('SELECT * FROM templates ORDER BY title').all()).results;
  const rules = await keywordRules(db);
  const staff = (await db.prepare('SELECT s.id, s.login, s.name, s.role, s.user_id, u.notify FROM staff s LEFT JOIN users u ON u.user_id=s.user_id ORDER BY s.id').all()).results;
  const chosen = pick && !issued ? await db.prepare('SELECT user_id, display_name FROM users WHERE user_id=? AND user_id NOT IN (SELECT user_id FROM staff WHERE user_id IS NOT NULL)').bind(pick).first() : null;
  const found = chosen ? [] : await withIcons(line, await staffCandidates(db, q)), next = await nextLogin(db);
  const roles = '<select name="role"><option value="staff">スタッフ</option><option value="owner">オーナー（すべて操作可）</option></select>';
  const fields = (name, login) => `<p>名前 <input name="name" maxlength="50" value="${esc(name)}"><br><span class="small">管理画面に表示される名前です。</span></p><p>ログインID <input name="login" maxlength="30" value="${esc(login)}" autocapitalize="off"><br><span class="small">そのスタッフがログインするときに入力するIDです。自由に決めて構いません（半角の英小文字・数字）。</span></p>`;
  const tForm = (t = {}) => post(S, { op: 'template_save', id: t.id || '' }, `<p><input name="title" maxlength="100" placeholder="名前（例：体験の持ち物）" value="${esc(t.title)}" style="width:60%"></p><textarea name="body" maxlength="4500" placeholder="本文。[[name]] はお名前、[[store]] は店舗名に変わります">${esc(t.body)}</textarea><button>保存</button>`);
  const match = (v) => `<select name="match"><option value="exact"${v === 'exact' ? ' selected' : ''}>完全一致</option><option value="partial"${v === 'partial' ? ' selected' : ''}>部分一致</option></select>`;
  return `${flash ? `<p class="flash">${esc(flash)}</p>` : ''}
    <h2>設定</h2><p><a href="#templates">返信の定型文</a> ／ <a href="#keywords">キーワード応答</a> ／ <a href="#staff">スタッフ</a> ／ <a href="#failover">配信の停止と切り戻し</a></p>
    <h3 id="templates">返信の定型文</h3><p class="small">友だちの画面の返信欄で選べます。</p>
    ${templates.map((t) => `<details class="card"><summary>${esc(t.title)}</summary>${tForm(t)} ${post(S, { op: 'template_delete', id: t.id }, '<button class="sub">削除</button>', 'この定型文を削除しますか？')}</details>`).join('')}
    <div class="card"><b>追加</b>${tForm()}</div>
    <h3 id="keywords">キーワード応答</h3><p class="small">部分一致にすると、文の途中にキーワードが入っていても返信します。質問の可能性があるため、スタッフにも通知し、未返信一覧に残します。</p>
    <table><tr><th>キーワード</th><th>返信</th><th>一致のしかた</th></tr>
    ${Object.keys(KEYWORDS).map((k) => `<tr><td>${esc(k)}</td><td class="small">最初からある応答</td><td>${canPartial(k) ? post(S, { op: 'keyword_save', keyword: k }, `${match(rules.find((r) => r.keyword === k)?.match || 'exact')} <button>変更</button>`) : '完全一致'}</td></tr>`).join('')}
    ${rules.filter((r) => r.body).map((r) => `<tr><td>${esc(r.keyword)}</td><td>${esc(r.body.slice(0, 80))}</td><td>${r.match === 'partial' ? '部分一致' : '完全一致'} ${post(S, { op: 'keyword_delete', keyword: r.keyword }, '<button class="sub">削除</button>', 'このキーワードを削除しますか？')}</td></tr>`).join('')}</table>
    <div class="card"><b>追加（同じキーワードは上書き）</b>${post(S, { op: 'keyword_save' }, `<p><input name="keyword" maxlength="50" placeholder="キーワード（例：駐車場）"> ${match('exact')}</p><textarea name="body" maxlength="4500" placeholder="返信の本文"></textarea><button>追加</button>`)}</div>
    <h3 id="staff">スタッフのログイン</h3>
    ${issued ? `<div class="card flash"><b>${esc(flash)}<br>ログイン情報（この画面を閉じると、二度と表示できません）</b><p>ID：<code>${esc(issued.login)}</code><br>パスワード：<code>${esc(issued.password)}</code></p><p class="small">本人にだけ、直接伝えてください。</p></div>` : ''}<p class="small">スタッフは、トークの返信、友だちの操作、一斉配信の下書きとテスト送信ができます。一斉配信の本送信と、設定の変更はできません。パスワードは自動で作ります。</p>
    <div style="overflow-x:auto"><table><tr><th>名前</th><th>ログインID</th><th>権限</th><th>新着通知</th><th></th></tr>${staff.map((s) => `<tr><td>${s.user_id ? `<a href="/admin/user/${esc(s.user_id)}">${esc(s.name)}</a>` : esc(s.name)}</td><td>${esc(s.login)}</td><td>${s.role === 'owner' ? 'オーナー' : 'スタッフ'}</td><td>${s.user_id ? `${s.notify ? 'オン' : 'オフ'} ${post(S, { op: 'staff_notify', id: s.id, on: s.notify ? 0 : 1 }, `<button class="sub">${s.notify ? 'オフにする' : 'オンにする'}</button>`)}` : '-'}</td><td>${s.user_id ? post(S, { op: 'staff_send', id: s.id }, '<button>ログイン案内を送る</button>', '本人のLINEに、URLとログインIDを送ります（1通）。パスワードは送りません。送信しますか？') : ''} ${post(S, { op: 'staff_reset', id: s.id }, '<button class="sub">パスワードを作り直す</button>', '今のパスワードは使えなくなります。作り直しますか？')} ${post(S, { op: 'staff_delete', id: s.id }, '<button class="sub">削除</button>', 'このスタッフを削除しますか？')}</td></tr>`).join('') || '<tr><td colspan="5">まだいません。</td></tr>'}</table></div>
    ${chosen ? `<div class="card"><b>${esc(chosen.display_name || '(名前なし)')}さんを追加</b>${post(`${S}?pick=${esc(chosen.user_id)}#staff`, { op: 'staff_add', user: chosen.user_id }, `${fields(chosen.display_name, next)}<p><label><input type="checkbox" name="notify" value="1"> お客様からの新着通知を、この人のLINEで受け取る（通知1回につき1通）</label></p><p>${roles} <button>追加する</button></p>`)}<p><a href="${S}#staff">← 選び直す</a></p></div>`
    : `<div class="card"><b>友だちから追加</b><form action="${S}#staff"><p><input name="staff_q" value="${esc(q)}" maxlength="50" placeholder="LINEの名前で検索"> <button>検索</button></p></form>
      <p class="small">${q ? `「${esc(q)}」の検索結果（20人まで）` : '「スタッフ」タグが付いている人（20人まで）'}</p>
      <table>${found.map((u) => `<tr><td style="width:44px">${u.icon ? `<img src="${esc(u.icon)}" alt="" width="40" height="40" loading="lazy" referrerpolicy="no-referrer" style="border-radius:50%">` : ''}</td><td>${esc(u.display_name || '(名前なし)')}<br><span class="small">${esc(STORES[u.store]?.name || '')}</span></td><td>${u.login ? `追加済み（${esc(u.login)}）` : `<a class="btn" href="${S}?pick=${esc(u.user_id)}#staff">選ぶ</a>`}</td></tr>`).join('') || `<tr><td>${q ? '見つかりませんでした。LINEの表示名の一部で探してください。' : 'まだいません。名前で検索してください。'}</td></tr>`}</table></div>`}
    <details class="card"><summary>友だちにいない人を追加</summary>${post(`${S}#staff`, { op: 'staff_add' }, `${fields('', next)}<p>${roles} <button>追加する</button></p>`)}</details>
    ${failover(await stopStatus(db), S)}`;
}

export async function linksPage(db, env, url, me, flash) {
  const id = Number(url.searchParams.get('id')) || 0, base = env.PUBLIC_URL;
  if (id) {
    const l = await db.prepare('SELECT * FROM links WHERE id=?').bind(id).first();
    if (!l) return '<p>リンクが見つかりません。</p>';
    const who = (await db.prepare('SELECT c.*, u.display_name FROM link_clicks c LEFT JOIN users u ON u.user_id=c.user_id WHERE c.link_id=? ORDER BY c.at DESC LIMIT 500').bind(id).all()).results;
    return `<h2>${esc(l.label || '配信中のリンク')}</h2><div class="card">クリック ${l.clicks}回${l.tag ? ` ／ 付けるタグ：${esc(l.tag)}` : ''}${l.scenario ? ` ／ 始めるシナリオ：${esc((await loadScenarios(db))[l.scenario]?.name || l.scenario)}` : ''}<br><span class="small">行き先：${esc(l.url)}<br>計測用：${esc(`${base}/l/${l.code}`)}</span></div>
      <h3>クリックした人（${who.length}人）</h3><table><tr><th>名前</th><th>回数</th><th>最初のクリック</th></tr>${who.map((w) => `<tr><td><a href="/admin/user/${esc(w.user_id)}">${esc(w.display_name || '(名前なし)')}</a></td><td>${w.n}</td><td>${fmt(w.at)}</td></tr>`).join('') || '<tr><td colspan="3">人ごとの記録はありません。</td></tr>'}</table><p><a href="/admin/links">← リンク一覧</a></p>`;
  }
  const rows = (await db.prepare('SELECT l.*, b.title FROM links l LEFT JOIN broadcasts b ON b.id=l.broadcast_id WHERE l.kind IS NULL ORDER BY l.id DESC LIMIT 200').all()).results;
  const add = `https://line.me/R/ti/p/${encodeURIComponent(env.LINE_OA_ID || '')}`;
  return `${flash ? `<p class="flash">${esc(flash)}</p>` : ''}<h2>リンクのクリック計測</h2>
    <p class="small">チラシやInstagramなど、置き場所ごとにリンクを作ると、どこから開かれたかを比べられます。数えるのはクリックの回数で、友だち追加の人数ではありません。</p>
    ${me.role === 'owner' ? `<div class="card"><form method="post" action="/admin/links"><p><input name="label" maxlength="100" placeholder="名前（例：駅前チラシ）"></p><p><input name="url" type="url" value="${esc(add)}" style="width:100%;box-sizing:border-box"></p><button>リンクを作る</button></form><p class="small">最初に入っているのは、友だち追加のURLです。</p></div>` : ''}
    <table><tr><th>名前</th><th>計測用URL</th><th>クリック</th><th>最後</th></tr>${rows.map((l) => `<tr><td><a href="?id=${l.id}">${esc(l.label || `配信：${l.title || ''}`)}</a></td><td class="small">${esc(`${base}/l/${l.code}`)}</td><td>${l.clicks}</td><td>${fmt(l.last_at)}</td></tr>`).join('') || '<tr><td colspan="4">まだありません。</td></tr>'}</table>`;
}
export async function createLink(db, form, now) {
  try { await addLink(db, form, now); return 'リンクを作りました。'; } catch (e) { if (e instanceof InputError) return e.message; throw e; }
}

export const quotaText = (q) => (!q ? '取得できませんでした' : q.limit == null ? `${q.used.toLocaleString('ja-JP')}通を使用（上限なし）` : `${q.used.toLocaleString('ja-JP')} / ${q.limit.toLocaleString('ja-JP')}通を使用 ／ 残り ${Math.max(0, q.limit - q.used).toLocaleString('ja-JP')}通`);

export async function statsPage(db, now, q) {
  const rows = await monthly(db, now);
  return `<h2>集計</h2><div class="card"><b>今月のメッセージ通数</b><br>${quotaText(q)}<br><span class="small">LINEが公表する概算です。</span></div>
    <table><tr><th>月</th><th>友だち追加</th><th>ブロック</th><th>体験クーポン発行</th><th>体験クーポン使用</th><th>入会完了</th></tr>
    ${rows.map((r) => `<tr><td>${r.month}</td><td>${r.added}</td><td>${r.blocked}</td><td>${r.trial}</td><td>${r.trial_used}</td><td>${r.joined}</td></tr>`).join('')}</table>
    <p class="small">人数で数えます。友だち追加以外は、アンカレ・ステップで受け取った分だけです（プロライン時代の分は含みません）。</p>`;
}
