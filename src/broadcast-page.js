// 一斉配信の画面
import { esc, thumb } from './html.js';
import { STORES } from './config/content.js';
import { loadScenarios } from './scenarios.js';
import { quotaText } from './extra-pages.js';
import { MAP } from './emoji.js';
import { CLIENT, RUNNER } from './broadcast-client.js';
import { FIELDS, MAX_BUBBLES, MAX_TEXT, TARGETS, targetCounts, targetLabel, progress } from './broadcast.js';

const fmt = (ms) => (ms ? new Date(ms + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) : '');
const STATUS = { scheduled: '予約中', preparing: '準備中', sending: '送信中', paused: '一時停止', done: '完了', cancelled: '中止' };
export const json = (v) => JSON.stringify(v).replaceAll('<', '\\u003c');
export const EMOJI = [...new Set(['😊', '😄', '😆', '😍', '🤩', '😉', '😂', '🥺', '😭', '😅', '🙏', '👍', '👏', '💪', '🙌', '👋', '🎉', '✨', '🔥', '❤️', '🥊', '🥋', '🏃', '🏆', '📅', '⏰', '📍', '📣', '🎁', '🆕', '⭐', '✅', '⚠️', '➡️', '⬇️', ...Object.values(MAP)])];

export const CSS = `<style>
.bc{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:16px;align-items:start}@media(max-width:760px){.bc{grid-template-columns:minmax(0,1fr)}}
.bb{border:1px solid #ddd;border-radius:8px;padding:10px;margin:10px 0;background:#fafafa}.bb header{display:flex;gap:6px;align-items:center;margin-bottom:8px}.bb header b{flex:1}
.bb textarea{box-sizing:border-box;min-height:150px}.bb input[type=url]{width:100%;box-sizing:border-box}.tools{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
.tools button,.bb header button{background:#fff;color:#222;border:1px solid #bbb;padding:5px 9px;font-size:13px}
.emo{display:flex;flex-wrap:wrap;gap:2px;max-height:150px;overflow:auto;border:1px solid #ddd;border-radius:6px;background:#fff;padding:4px;margin-bottom:6px}.emo[hidden]{display:none}.emo button{background:none;border:0;font-size:22px;padding:3px 5px;color:#222}
.phone{position:sticky;top:8px}.phone .talk{max-height:70vh;min-height:200px}.cover{margin:8px 0}.ph{width:170px;height:110px;background:#fff8;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:12px}
.err{background:#fde7e7;padding:8px;border-radius:6px;white-space:pre-wrap}#msg{white-space:pre-wrap}.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}progress{width:100%;height:18px}.wide{width:100%;box-sizing:border-box}
button:disabled{opacity:.4;cursor:default}</style>`;

async function lists(db, me) {
  const drafts = (await db.prepare("SELECT id,title,bubbles,original_at,updated_at,source FROM broadcasts WHERE status='draft' ORDER BY source IS NOT NULL, COALESCE(original_at, updated_at) DESC LIMIT 200").all()).results;
  const past = (await db.prepare("SELECT id,title,status,target,total,created_at,send_at FROM broadcasts WHERE status<>'draft' ORDER BY status='scheduled' DESC, id DESC LIMIT 50").all()).results;
  const pics = (d) => JSON.parse(d.bubbles).filter((b) => b.url).map((b) => thumb(b.type, b.url, b.preview || (b.type === 'video' ? '/media/video-preview.jpg' : '')).replace('class="thumb', 'class="thumb s')).join(' ');
  const draft = (d) => `<tr><td><a href="/admin/broadcast?draft=${d.id}">${esc(d.title)}</a></td><td>${pics(d)}</td><td>${d.source ? `${fmt(d.original_at)} プロラインで配信` : `${fmt(d.updated_at)} 保存`}</td>
    <td>${me.role !== 'owner' ? '' : `<form method="post" action="/admin/broadcast/delete" onsubmit="return confirm('この下書きを削除しますか？元に戻せません。')"><input type="hidden" name="id" value="${d.id}"><button class="sub">削除</button></form>`}</td></tr>`;
  const sent = (b) => `<tr><td><a href="/admin/broadcast?id=${b.id}">${esc(b.title)}</a></td><td>${esc(targetLabel(b.target))}</td><td>${b.total}</td><td>${fmt(b.send_at || b.created_at)}</td><td>${STATUS[b.status] || ''}</td></tr>`;
  const booked = past.filter((b) => b.status === 'scheduled').sort((x, y) => x.send_at - y.send_at);
  return `${booked.length ? `<h3>予約中</h3><table><tr><th>タイトル</th><th>送信先</th><th>人数</th><th>送信日時</th><th>状態</th></tr>${booked.map(sent).join('')}</table>` : ''}<h3 id="drafts">下書き</h3><table><tr><th>タイトル</th><th>画像・動画</th><th>日時</th><th></th></tr>${drafts.map(draft).join('') || '<tr><td colspan="4">下書きはありません。</td></tr>'}</table>
    <h3>配信の履歴</h3><table><tr><th>タイトル</th><th>送信先</th><th>人数</th><th>日時</th><th>状態</th></tr>${past.filter((b) => b.status !== 'scheduled').map(sent).join('') || '<tr><td colspan="5">まだありません。</td></tr>'}</table>`;
}

async function statusPage(db, id, me) {
  const p = await progress(db, id);
  if (!p || p.status === 'draft') return '<p>配信が見つかりません。</p>';
  const button = (op, label, ask, sub) => me.role !== 'owner' ? '' : `<form method="post" action="/admin/broadcast/control" style="display:inline"${ask ? ` onsubmit="return confirm('${ask}')"` : ''}><input type="hidden" name="id" value="${id}"><input type="hidden" name="op" value="${op}"><button${sub ? ' class="sub"' : ''}>${label}</button></form>`;
  const links = (await db.prepare('SELECT * FROM links WHERE broadcast_id=?').bind(id).all()).results;
  const body = `<div class="talk">${JSON.parse(p.bubbles).map((b) => `<div class="msg in">${b.type === 'text' ? `<div class="bubble">${esc(b.text)}</div>` : thumb(b.type, b.url, b.preview || (b.type === 'video' ? '/media/video-preview.jpg' : ''))}</div>`).join('')}</div>`;
  if (p.status === 'scheduled') return `${CSS}<h2>${esc(p.title)}</h2><div class="card"><b>予約中</b> ／ 送信先：${esc(targetLabel(p.target))}（予約した時点で${p.total}人）<p>送信日時：${fmt(p.send_at)}</p><p class="small">人数は、送信するときに数え直します。5分おきに確かめて送るため、始まりが最大5分ほど遅れます。</p>${button('unschedule', '予約を取り消して下書きに戻す', '予約を取り消しますか？', true)}</div>${body}<p><a href="/admin/broadcast">← 一斉配信に戻る</a></p>`;
  const sending = p.status === 'sending';
  const parts = [`送信済み ${p.sent}人`, p.failed && `失敗 ${p.failed}人`, p.skipped && `ブロックのため対象外 ${p.skipped}人`, p.unsure && !sending && `届いたか確認できない ${p.unsure}人`, p.waiting && !sending && `未送信 ${p.waiting}人`].filter(Boolean);
  return `${CSS}<h2>${esc(p.title)}</h2><div class="card"><b>${STATUS[p.status]}</b> ／ 送信先：${esc(targetLabel(p.target))}
    <p><progress id="bar" max="${p.total}" value="${p.total - p.waiting}"></progress><br><span id="now">${p.total - p.waiting} / ${p.total}人</span></p>
    <p>${parts.join(' ／ ')}</p>
    ${p.error ? `<p class="err">${/monthly limit/.test(p.error) ? '月間のメッセージ通数の上限に達したため、止めました。\n' : ''}${esc(p.error)}</p>` : ''}
    ${sending ? `<p class="small">この画面を開いている間は続けて送ります。閉じても、5分おきに続きを送ります。</p>${button('pause', '一時停止', '', true)}` : ''}
    ${p.status === 'paused' ? `${button('resume', '続きを送る', `残り${p.waiting}人に送信します。`)} ${button('cancel', '中止する', '残りの人には送らずに終了します。元に戻せません。', true)}` : ''}</div>
    ${links.length ? `<h3>リンクのクリック</h3><table><tr><th>行き先</th><th>クリック</th></tr>${links.map((l) => `<tr><td><a href="/admin/links?id=${l.id}">${esc(l.url)}</a></td><td>${l.clicks}</td></tr>`).join('')}</table>` : ''}${body}
    <p><a href="/admin/broadcast">← 一斉配信に戻る</a></p>
    ${sending ? `<script type="application/json" id="run">${json({ id })}</script><script>${RUNNER}</script>` : ''}`;
}

export async function broadcastPage(db, url, me = { role: 'owner' }, quota = null, publicUrl = '') {
  const id = Number(url.searchParams.get('id')) || 0;
  if (id) return statusPage(db, id, me);
  const draftId = Number(url.searchParams.get('draft')) || 0;
  const d = draftId ? await db.prepare("SELECT * FROM broadcasts WHERE id=? AND status='draft'").bind(draftId).first() : null;
  const counts = await targetCounts(db);
  const tags = (await db.prepare('SELECT tag, COUNT(*) AS n FROM user_tags GROUP BY tag ORDER BY n DESC LIMIT 200').all()).results.map((t) => t.tag);
  const options = (list) => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
  const cfg = {
    left: quota?.limit != null ? Math.max(0, quota.limit - quota.used) : null,
    bubbles: d ? JSON.parse(d.bubbles) : [{ type: 'text', text: '' }], draftId: d?.id ?? null,
    map: MAP, emoji: EMOJI, fields: FIELDS, max: MAX_BUBBLES, maxText: MAX_TEXT,
    counts, names: Object.fromEntries(Object.entries(TARGETS).map(([k, [l]]) => [k, l])),
  };
  return `${CSS}<h2>一斉配信</h2><p><a href="/admin/broadcast">新しく作る</a> ／ <a href="#drafts">下書きから選ぶ</a></p>
    <div class="bc"><div>
      <div class="card"><label>タイトル（お客様には表示されません）<input class="wide" id="title" maxlength="100" value="${esc(d?.title)}"></label>
        <div id="bubbles"></div>
        <div class="row">吹き出しを追加（${MAX_BUBBLES}つまで）<button type="button" data-add="text">テキスト</button><button type="button" data-add="image">画像</button><button type="button" data-add="video">動画</button></div></div>
      <p id="msg" hidden></p>
      <div class="card"><b>1. 保存とテスト</b><p class="row"><button type="button" id="save" class="sub">下書きに保存</button><button type="button" id="test">管理者にテスト送信</button></p>
        <p class="small">テストは「新着通知」をオンにしているスタッフのLINEに、実際の内容をそのまま送ります（1人につき1通）。</p></div>
      ${me.role !== 'owner' ? '<div class="card"><b>2. 送信</b><p>本送信はオーナーだけができます。下書きに保存して、オーナーに伝えてください。</p></div>' : `<div class="card"><b>2. 送信</b><p class="small">今月の通数：${quotaText(quota)}</p><p>送信先 <select id="target">${Object.entries(TARGETS).map(([k, [l]]) => `<option value="${k}">${esc(l)}（${counts[k]}人）</option>`).join('')}<option value="custom">条件を指定する</option></select></p>
        <div id="seg" hidden><datalist id="tags">${tags.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
          ${[['all', 'すべて付いているタグ'], ['any', 'どれかが付いているタグ'], ['none', '除くタグ']].map(([k, l]) => `<p>${l} <input data-tag="${k}" list="tags" placeholder="選ぶか入力して追加"> <button type="button" class="sub" data-addtag="${k}">追加</button> <span id="tags-${k}"></span></p>`).join('')}
          <p>店舗 <select id="s-store"><option value="">指定しない</option>${options(Object.entries(STORES).map(([k, s]) => [k, s.name]))}</select> 区分 <select id="s-member"><option value="">指定しない</option><option value="1">メンバー</option><option value="0">見込み客</option></select></p>
          <p>友だち追加日 <input type="date" id="s-from"> 〜 <input type="date" id="s-to"></p><p><button type="button" class="sub" id="count">人数を数える</button> <b id="segcount"></b></p></div>
        <p>本文のURL <select id="track"><option value="">計測しない</option><option value="count">クリック数を計る</option><option value="person">誰がクリックしたかも記録（1人ずつ送信）</option></select></p>
        <div id="person" hidden><p>クリックした人に付けるタグ <input id="t-tag" list="tags" maxlength="100"></p><p>クリックした人に始めるシナリオ <select id="t-scenario"><option value="">なし</option>${options(Object.entries(await loadScenarios(db)).filter(([, s]) => s.enabled).map(([k, s]) => [k, `${k}: ${s.name}`]))}</select></p></div>
        <p class="small">計測すると、本文のURLは ${esc((publicUrl || url.origin).replace(/\/$/, ''))}/l/… という短いURLに変わります。</p>
        <p>送信日時（空なら今すぐ） <input type="datetime-local" id="at"></p>
        <p class="small">使う通数は人数分です（吹き出しが複数でも1人1通）。名前やクーポンを差し込むと1人ずつ送るため、人数が多いと数分かかります。</p>
        <p><label><input type="checkbox" id="ok"> 内容と送信先を確認しました</label></p><button type="button" id="send">送信する</button></div>`}
    </div><div class="phone"><b>プレビュー</b><div class="talk" id="preview"></div><p class="small">名前と店舗名は見本です。</p></div></div>
    ${await lists(db, me)}
    <script type="application/json" id="cfg">${json(cfg)}</script><script>${CLIENT}</script>`;
}
