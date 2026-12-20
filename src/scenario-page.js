// シナリオの一覧と編集の画面
import { esc } from './html.js';
import { CSS, EMOJI, json } from './broadcast-page.js';
import { FIELDS, MAX_BUBBLES, MAX_TEXT } from './broadcast.js';
import { MAX_STEPS } from './scenario-edit.js';
import { STORES } from './config/content.js';
import { MAP, convertEmoji } from './emoji.js';
import { isBuiltin, loadScenarios } from './scenarios.js';
import { CLIENT } from './scenario-client.js';

const DONE = { save: '保存しました。', on: '有効にしました。', off: '停止しました。', copy: '複製しました。停止中の状態です。内容を直してから、一覧で「有効にする」を押してください。', revert: '最初の内容に戻しました。', delete: '削除しました。' };
const fixedActions = (s, all) => [s.menu && `メニューを「${s.menu}」に切替`, s.setStore && `店舗を「${STORES[s.setStore]?.name}」にする`, s.member != null && (s.member ? 'メンバーにする' : '見込み客にする'), ...(s.startOthers || []).map((x) => `シナリオ「${all[x]?.name || x}」を開始`)].filter(Boolean);

// 実行中の人数。active=配信中
async function counts(db) {
  return Object.fromEntries((await db.prepare("SELECT scenario, COUNT(*) AS n FROM enrollments WHERE status IN ('active','held') GROUP BY scenario").all()).results.map((r) => [r.scenario, r.n]));
}

function list(all, active, me) {
  const form = (id, op, label, ask, sub = true) => `<form method="post" action="/admin/scenarios" style="display:inline"${ask ? ` onsubmit="return confirm(${esc(JSON.stringify(ask))})"` : ''}><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="op" value="${op}"><button${sub ? ' class="sub"' : ''}>${label}</button></form>`;
  const row = ([id, s]) => { const n = active[id] || 0; return `<tr><td><a href="/admin/scenarios?id=${esc(id)}">${esc(s.name)}</a><br><span class="small">番号 ${esc(id)}${s.edited && isBuiltin(id) ? ' ・ 編集済み' : ''}</span></td><td>${s.steps.length}通</td><td>${s.next ? esc(all[s.next]?.name || s.next) : '-'}</td><td>${n}人</td><td>${s.enabled ? '有効' : '<b>停止中</b>'}</td>
    <td>${me.role !== 'owner' ? '' : `${s.enabled ? form(id, 'off', '停止する', `「${s.name}」を停止しますか？\n新しく始まらなくなり、配信中の${n}人にも送られなくなります。`) : form(id, 'on', '有効にする', `「${s.name}」を有効にしますか？${n ? `\n止まっていた${n}人のうち、送る予定の時刻を過ぎた人には、5分以内に送ります。` : ''}`, false)} ${form(id, 'copy', '複製')} ${isBuiltin(id) ? (s.edited ? form(id, 'revert', '最初の内容に戻す', `「${s.name}」を、編集する前の最初の内容に戻しますか？編集した内容は消えます。`) : '') : form(id, 'delete', '削除', `「${s.name}」を削除しますか？元に戻せません。`)}`}</td></tr>`; };
  return `<p class="small">友だち追加やボタンの回答などをきっかけに、決めた間隔で順番に送る自動配信です。名前を押すと、内容と送る時刻を変えられます。</p>
    ${me.role === 'owner' ? '<p><a class="btn" href="/admin/scenarios?id=new">新しく作る</a></p>' : '<p>変更はオーナーだけができます。</p>'}
    <div style="overflow-x:auto"><table><tr><th>シナリオ</th><th>通数</th><th>次のシナリオ</th><th>配信中</th><th>状態</th><th></th></tr>${Object.entries(all).map(row).join('')}</table></div>`;
}

function edit(id, sc, all, active, me, tags, publicUrl) {
  const isNew = id === 'new';
  const media = (m) => ({ type: m.type, url: m.url || `${publicUrl}/media/${m.file}`, ...(m.preview ? { preview: m.preview } : {}) });
  const steps = sc.steps.map((s, i) => ({
    from: isNew ? null : i, wait: { ...(i ? sc.steps[i - 1].after : sc.start) }, silent: !!s.silent, tagsAdd: s.tagsAdd || [], tagsRemove: s.tagsRemove || [], fixed: fixedActions(s, all), open: sc.steps.length < 3,
    messages: (s.messages || []).map((m, src) => ({ src, ...(m.type === 'text' ? { type: 'text', text: convertEmoji(m.text) } : m.type === 'buttons' ? { type: 'buttons', text: convertEmoji(m.text), labels: m.options.map(([l]) => l) } : media(m)) })),
  }));
  const cfg = { id, rev: sc.rev || '', steps, end: { ...(sc.steps.at(-1).after || {}) }, had: isNew ? 0 : sc.steps.length, active, canEdit: me.role === 'owner', max: MAX_BUBBLES, maxText: MAX_TEXT, maxSteps: MAX_STEPS, map: MAP, emoji: EMOJI, fields: FIELDS };
  const others = Object.entries(all).filter(([k]) => k !== id);
  return `${CSS}<style>details.card>summary{cursor:pointer;overflow-wrap:anywhere}details.card .bc{margin-top:10px}.stops label{display:inline-block;margin:2px 12px 2px 0}</style>
    <p><a href="/admin/scenarios">← シナリオの一覧</a></p>${sc.enabled === false && !isNew ? '<p class="flash">このシナリオは停止中です。一覧の「有効にする」を押すまで、だれにも送られません。</p>' : ''}${isNew ? '<p class="small">保存した時点では停止中です。一覧で「有効にする」を押すと、友だちの画面やリンクのクリックから始められます。</p>' : ''}
    <div class="card"><p><label>シナリオ名 <input id="name" maxlength="50" size="30" value="${esc(sc.name)}"></label>${isNew ? '' : ` <span class="small">配信中 ${active}人</span>`}</p>${sc.issueCoupon ? `<p class="small">1通目を送るときに、${sc.issueCoupon === 'trial' ? '無料体験' : '入会特典'}クーポンを発行します（この画面では変えられません）。</p>` : ''}</div>
    <datalist id="tags">${tags.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
    <div id="steps"></div><p><button type="button" id="add" class="sub">通を追加</button></p>
    <div class="card"><p>最後の通のあと、次のシナリオへ <select id="next"><option value="">進まない（ここで終わり）</option>${others.map(([k, s]) => `<option value="${esc(k)}"${sc.next === k ? ' selected' : ''}>${esc(s.name)}${s.enabled ? '' : '（停止中）'}</option>`).join('')}</select></p>
      <p id="endbox">最後の通を送ってから <span id="end"></span> に進む</p>
      <details${sc.stopOnStart?.length ? ' open' : ''}><summary>このシナリオが始まったら止めるシナリオ</summary><div class="stops">${others.map(([k, s]) => `<label><input type="checkbox" name="stop" value="${esc(k)}"${sc.stopOnStart?.includes(k) ? ' checked' : ''}> ${esc(s.name)}</label>`).join('')}</div></details></div>
    <p id="msg" hidden></p>
    ${me.role === 'owner' ? '<button type="button" id="save">保存する</button> <span class="small">保存すると、これから送る分に反映されます。</span>' : '<p>変更はオーナーだけができます。</p>'}
    <script type="application/json" id="cfg">${json(cfg)}</script><script>${CLIENT}</script>`;
}

export async function scenariosPage(engine, url, me, error = '') {
  const db = engine.db, all = await loadScenarios(db), active = await counts(db), id = url.searchParams.get('id');
  const flash = error ? `<p class="err" style="background:#fde7e7;padding:8px;border-radius:6px">${esc(error)}</p>` : DONE[url.searchParams.get('done')] ? `<p class="flash">${DONE[url.searchParams.get('done')]}</p>` : '';
  if (!id || error) return `<h2>シナリオ</h2>${flash}${list(all, active, me)}`;
  const sc = id === 'new' ? { name: '', start: {}, steps: [{ after: {}, messages: [{ type: 'text', text: '' }] }] } : Object.hasOwn(all, id) ? all[id] : null;
  if (!sc) return '<h2>シナリオ</h2><p>シナリオが見つかりません。<a href="/admin/scenarios">一覧へ戻る</a></p>';
  const tags = (await db.prepare('SELECT tag, COUNT(*) AS n FROM user_tags GROUP BY tag ORDER BY n DESC LIMIT 200').all()).results.map((t) => t.tag);
  return `<h2>${id === 'new' ? '新しいシナリオ' : 'シナリオの編集'}</h2>${flash}${edit(id, sc, all, active[id] || 0, me, tags, engine.publicUrl)}`;
}
