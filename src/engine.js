import { cleanMedia, withImage } from './reply-client.js';
import { REPLIES, KEYWORDS, AUTO_REPLY, OLD_BUTTON, COUPONS, STORES, ON_FOLLOW, ON_REFOLLOW } from './config/content.js';
import { SCENARIOS, loadScenarios } from './scenarios.js';
import { DEFAULT_MENU } from './config/richmenus.js';
import { convertEmoji } from './emoji.js';
import { CountDb } from './countdb.js';
import { findKeyword, keywordRules } from './extras.js';
import { personToken } from './links.js';
import { runRules } from './rules.js';
import { applyInflow } from './inflow.js';
import { RUNNING } from './stop.js';
import { incomingRow, knownButton, saveIncoming, outgoingStatements, storeContent, deleteContent, describe } from './messages.js';

export { SCENARIOS, REPLIES, KEYWORDS, STORES };

// 無料プランは1回の処理で外部との通信が50回まで。超える前に止め、残りは次の定期実行（5分後）で送る
const MAX_CALLS = 35;
// データベースの問い合わせも1回の処理で50回まで。1人分に最大15回ほど使うので、余裕を残して止める
const MAX_QUERIES = 32;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;

// 待ち時間 → 実行時刻（日本時間で「N日後のHH:MM」を計算）
export function computeAt(base, wait = {}, tzMin = 540) {
  if (wait.d != null) {
    const off = tzMin * MIN;
    const local = new Date(base + off);
    const [hh, mm] = (wait.at || '00:00').split(':').map(Number);
    const t = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + wait.d, hh, mm) - off;
    return Math.max(t, base);
  }
  return base + (wait.s || 0) * SEC + (wait.m || 0) * MIN + (wait.h || 0) * HOUR;
}

export class Engine {
  constructor(env, line, now = () => Date.now()) {
    this.env = env; this.db = new CountDb(env.DB); this.line = line; this.now = now;
    this.tz = Number(env.TZ_OFFSET_MIN || 540);
    this.publicUrl = (env.PUBLIC_URL || '').replace(/\/$/, '');
  }

  // ---------- 友だち ----------
  async getUser(userId) { return this.db.prepare('SELECT * FROM users WHERE user_id=?').bind(userId).first(); }
  async tags(userId) {
    const r = await this.db.prepare('SELECT tag FROM user_tags WHERE user_id=?').bind(userId).all();
    return r.results.map((x) => x.tag);
  }
  logStatement(userId, kind, detail) {
    return this.db.prepare('INSERT INTO events (user_id, kind, detail, at) VALUES (?,?,?,?)')
      .bind(userId, kind, typeof detail === 'string' ? detail : JSON.stringify(detail), this.now());
  }
  async log(userId, kind, detail) { await this.logStatement(userId, kind, detail).run(); }
  // ---------- 送信（送れたものをトーク履歴に残す） ----------
  async record(userIds, messages, source, extra = []) { await this.recordGroups([[userIds, messages]], source, extra); }
  // groups: [[送った人たち, メッセージ], …]
  async recordGroups(groups, source, extra = []) {
    // 送信は済んでいるので、記録に失敗しても送信の失敗としては扱わない
    try { await this.db.batch([...groups.flatMap(([ids, messages]) => outgoingStatements(this.db, ids, messages, source, this.now())), ...extra]); } catch (e) { console.error('record', e); }
  }
  async sendPush(userId, messages, source) {
    await this.line.push(userId, messages);
    await this.record([userId], messages, source);
  }

  // ---------- 新着通知 ----------
  notifyText(user, row) {
    const body = [...describe(row)].slice(0, 50).join('');
    return `チャットを受信しました\n${user.display_name || '(名前なし)'}さん：${body}\n${this.publicUrl}/admin/user/${user.user_id}`;
  }
  // 通知先のLINEへ送る（月間通数に数えられる）。未読のままの人については30分に1回まで
  async notifyStaff(user, row) {
    if (user.notify) return;
    const staff = (await this.db.prepare('SELECT user_id FROM users WHERE notify=1 AND blocked=0').all()).results;
    if (!staff.length) return;
    const now = this.now();
    const r = await this.db.prepare('UPDATE users SET notified_at=? WHERE user_id=? AND (notified_at IS NULL OR notified_at<=?)').bind(now, user.user_id, now - 30 * MIN).run();
    if (r.meta?.changes === 0) return;
    let ok = 0;
    for (const s of staff) {
      // トーク履歴には残さない
      try { await this.line.push(s.user_id, [{ type: 'text', text: this.notifyText(user, row) }]); ok++; } catch (e) { await this.log(s.user_id, 'error', `新着通知: ${e.message}`); }
    }
    if (!ok) await this.db.prepare('UPDATE users SET notified_at=NULL WHERE user_id=?').bind(user.user_id).run();
  }

  // 管理画面の返信（本文・画像）をLINEの形にする
  // media は [{type:'image'|'video', url, preview}]（予約分は D1 に入れた JSON の文字列）
  async replyMessages(user, { text, image, media }) {
    const files = withImage(typeof media === 'string' ? cleanMedia(media) : media || [], image);
    const out = await this.render(user, [...(text ? [{ type: 'text', text }] : []), ...files]);
    if (!out.length) throw new Error('送る内容がありません。');
    if (out.some((m) => m.type === 'text' && m.text.length > 5000)) throw new Error('名前などを差し込むと、本文が長すぎます（5000文字まで）。');
    return out;
  }

  async upsertUser(userId, fields) {
    const u = await this.getUser(userId);
    const now = this.now();
    if (!u) {
      await this.db.prepare('INSERT INTO users (user_id, display_name, followed_at, blocked, updated_at) VALUES (?,?,?,0,?)')
        .bind(userId, fields.display_name ?? null, fields.followed_at ?? now, now).run();
    }
    const keys = Object.keys(fields).filter((k) => k !== 'user_id');
    if (keys.length) {
      await this.db.prepare(`UPDATE users SET ${keys.map((k) => `${k}=?`).join(',')}, updated_at=? WHERE user_id=?`)
        .bind(...keys.map((k) => fields[k] ?? null), now, userId).run();
    }
  }

  // ---------- アクション（タグ・店舗・メニュー・シナリオ） ----------
  // depth は IF-THENルールから呼ばれた深さ（ルールの輪を止めるため）
  async applyActions(userId, a = {}, depth = 0) {
    const added = a.tagsAdd || [];
    const res = added.length || a.tagsRemove?.length ? (await this.db.batch([
      // タグだけが変わるときも、切替の最後の差分（scripts/lib/cutover.mjs）で「CRM が先に動かした人」と分かるように、更新の時刻を同じ一括処理で変える
      this.db.prepare(`UPDATE users SET updated_at=? WHERE user_id=? AND (EXISTS (SELECT 1 FROM json_each(?) j WHERE j.value NOT IN (SELECT tag FROM user_tags t WHERE t.user_id=users.user_id))
        OR EXISTS (SELECT 1 FROM user_tags t WHERE t.user_id=users.user_id AND t.tag IN (SELECT value FROM json_each(?))))`).bind(this.now(), userId, JSON.stringify(added), JSON.stringify(a.tagsRemove || [])),
      ...added.map((tag) => this.db.prepare('INSERT OR IGNORE INTO user_tags (user_id, tag) VALUES (?,?)').bind(userId, tag)),
      ...(a.tagsRemove || []).map((tag) => this.db.prepare('DELETE FROM user_tags WHERE user_id=? AND tag=?').bind(userId, tag)),
    ])).slice(1) : [];
    const f = {};
    if (a.setStore) f.store = a.setStore;
    if (a.member != null) f.member = a.member;
    if (Object.keys(f).length) await this.upsertUser(userId, f);
    if (a.menu) await this.setMenu(userId, a.menu);
    for (const s of a.stop || []) await this.stopScenario(userId, s);
    for (const s of a.start || []) await this.enroll(userId, s);
    for (const s of a.startOthers || []) await this.enroll(userId, s);
    // 新しく付いたタグだけ、IF-THENルールのきっかけにする
    for (let i = 0; i < added.length; i++) if (res?.[i]?.meta?.changes) await runRules(this, userId, 'tag', added[i], depth);
  }

  async menuId(key) {
    return (await this.db.prepare('SELECT rich_menu_id FROM richmenus WHERE key=?').bind(key).first())?.rich_menu_id;
  }
  async setMenu(userId, key) {
    const id = await this.menuId(key);
    if (id) {
      try { await this.line.linkMenu(userId, id); } catch (e) { await this.log(userId, 'error', `menu ${key}: ${e.message}`); }
    }
    await this.upsertUser(userId, { rich_menu: key });
  }

  // ---------- シナリオ ----------
  // 画面で編集した内容を含む一覧。1回の処理の中では使い回す
  async scenarios() { return (this.sc ??= await loadScenarios(this.db)); }
  // 登録したら true。停止中のシナリオは始めず false
  async enroll(userId, scenarioId, { viaNext = false } = {}) {
    const sc = (await this.scenarios())[scenarioId];
    if (!sc) throw new Error(`unknown scenario ${scenarioId}`);
    if (!sc.enabled) { await this.log(userId, 'skip', `停止中のシナリオ ${scenarioId}`); return false; }
    const active = await this.db.prepare("SELECT id FROM enrollments WHERE user_id=? AND scenario=? AND status IN ('active','held')").bind(userId, scenarioId).first();
    if (active) return true; // 進行中・保留中（切替時に続きから再開する分）なら二重登録しない
    const now = this.now();
    const at = viaNext ? now : computeAt(now, sc.start, this.tz);
    // 上の確認のあとに、別の処理（切替の SQL など）が同じシナリオを入れていたら、二重に入れない
    // このとき、ほかのシナリオも止めない（停止と登録は、1 つのまとまりで行う）
    const none = "NOT EXISTS (SELECT 1 FROM enrollments WHERE user_id=?1 AND scenario=?2 AND status IN ('active','held'))";
    const r = (await this.db.batch([
      ...(sc.stopOnStart || []).filter((s) => s !== scenarioId).map((s) => this.db.prepare(`UPDATE enrollments SET status='cancelled' WHERE user_id=?1 AND scenario=?3 AND status IN ('active','held') AND ${none}`).bind(userId, scenarioId, s)),
      this.db.prepare(`INSERT INTO enrollments (user_id, scenario, step, next_at, status, created_at) SELECT ?1,?2,0,?3,'active',?4 WHERE ${none}`).bind(userId, scenarioId, at, now),
    ])).at(-1);
    if (r?.meta?.changes === 0) return true;
    await this.log(userId, 'enroll', scenarioId);
    return true;
  }

  async stopScenario(userId, scenarioId) {
    await this.db.prepare("UPDATE enrollments SET status='cancelled' WHERE user_id=? AND scenario=? AND status IN ('active','held')").bind(userId, scenarioId).run();
  }

  // 送信予定の時刻が来たものを処理。30秒以内の短い待ちはその場で続けて処理する。
  async processDue({ maxRounds = 20, maxQueries = MAX_QUERIES } = {}) {
    let sent = 0;
    // 停止中のシナリオの人は、その位置のまま待つ
    const off = JSON.stringify(Object.entries(await this.scenarios()).filter(([, s]) => !s.enabled).map(([id]) => id));
    const waiting = `status='active' AND scenario NOT IN (SELECT value FROM json_each(?)) AND ${RUNNING}`;
    for (let round = 0; round < maxRounds; round++) {
      const now = this.now();
      const due = await this.db.prepare(`SELECT * FROM enrollments WHERE ${waiting} AND next_at<=? ORDER BY next_at LIMIT 100`).bind(off, now).all();
      const users = new Map();
      if (due.results.length) for (const u of (await this.db.prepare('SELECT * FROM users WHERE user_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(due.results.map((e) => e.user_id))).all()).results) users.set(u.user_id, u);
      for (const e of due.results) {
        if (this.line.calls >= MAX_CALLS || this.db.count >= maxQueries) return sent;
        await this.runStep(e, users.get(e.user_id)); sent++;
      }
      if (this.db.count >= maxQueries) return sent;
      const soon = await this.db.prepare(`SELECT MIN(next_at) AS t FROM enrollments WHERE ${waiting}`).bind(off).first();
      const gap = soon?.t != null ? soon.t - this.now() : Infinity;
      if (due.results.length === 0 && !(gap > 0 && gap <= 30 * SEC)) break;
      if (gap > 0 && gap <= 30 * SEC && this.env.__sleep !== false) await new Promise((r) => setTimeout(r, gap));
    }
    return sent;
  }

  async runStep(e, user) {
    const sc = (await this.scenarios())[e.scenario];
    if (!sc || !user || user.blocked) {
      await this.db.prepare("UPDATE enrollments SET status='cancelled' WHERE id=?").bind(e.id).run();
      return;
    }
    // 状態を先に進めてから送る（二重送信防止）
    if (e.step >= sc.steps.length) {
      const r = await this.db.prepare(`UPDATE enrollments SET status='done' WHERE id=? AND status='active' AND ${RUNNING}`).bind(e.id).run();
      if (r.meta?.changes === 0) return;
      if (sc.next) await this.enroll(e.user_id, sc.next, { viaNext: true });
      return;
    }
    const step = sc.steps[e.step];
    const nextAt = computeAt(this.now(), step.after, this.tz);
    const r = await this.db.prepare(`UPDATE enrollments SET step=step+1, next_at=? WHERE id=? AND step=? AND status='active' AND ${RUNNING}`).bind(nextAt, e.id, e.step).run();
    if (r.meta?.changes === 0) return;
    if (e.step === 0 && sc.issueCoupon) await this.issueCoupon(e.user_id, sc.issueCoupon);
    try {
      const msgs = await this.render(user, step.messages || []);
      if (msgs.length) await this.line.push(e.user_id, msgs, undefined, { silent: !!step.silent });
      await this.record([e.user_id], msgs, 'scenario', [this.logStatement(e.user_id, 'sent', `${e.scenario}#${e.step + 1}`)]);
    } catch (err) {
      await this.log(e.user_id, 'error', `${e.scenario}#${e.step + 1}: ${err.message}`);
    }
    await this.applyActions(e.user_id, step);
  }

  // ---------- メッセージ組み立て ----------
  media(file) { return `${this.publicUrl}/media/${file}`; }

  async render(user, list) {
    const name = user?.display_name ? `${user.display_name}さん` : 'あなた';
    const out = [];
    for (const m of list) {
      if (m.type === 'text') {
        const src = m.menu && !(await this.menuId(m.menu)) ? m.noMenuText : m.text;
        let text = src.replaceAll('[[name]]', name).replaceAll('[[store]]', STORES[user?.store]?.name || 'アンカレッジ');
        for (const kind of ['trial', 'join']) {
          if (text.includes(`[[coupon:${kind}]]`)) text = text.replaceAll(`[[coupon:${kind}]]`, await this.couponUrl(user.user_id, kind));
        }
        if (text.includes('[[link:')) {
          // 誰がクリックしたかを記録するURL
          const token = await personToken(this.env.LINE_CHANNEL_SECRET, user.rid);
          text = text.replace(/\[\[link:(\w{8})\]\]/g, (_, code) => `${this.publicUrl}/l/${code}/${token}`);
        }
        out.push({ type: 'text', text: convertEmoji(text) });
      } else if (m.type === 'image') {
        // url は一斉配信、file はシナリオ
        const url = m.url || this.media(m.file);
        out.push({ type: 'image', originalContentUrl: url, previewImageUrl: m.preview || url });
      } else if (m.type === 'video') {
        out.push({ type: 'video', originalContentUrl: m.url || this.media(m.file), previewImageUrl: m.preview || this.media('video-preview.jpg') });
      } else if (m.type === 'buttons') {
        out.push(buttonsFlex(convertEmoji(m.text), m.options));
      }
    }
    return out;
  }

  // ---------- クーポン ----------
  async issueCoupon(userId, kind) {
    const now = this.now();
    const live = await this.db.prepare('SELECT * FROM coupons WHERE user_id=? AND kind=? AND expires_at>? ORDER BY issued_at DESC').bind(userId, kind, now).first();
    if (live) return live;
    const token = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
    const expires = computeAt(now, COUPONS[kind].validFor, this.tz);
    await this.db.prepare('INSERT INTO coupons (token, user_id, kind, issued_at, expires_at) VALUES (?,?,?,?,?)').bind(token, userId, kind, now, expires).run();
    return { token, user_id: userId, kind, issued_at: now, expires_at: expires };
  }
  async couponUrl(userId, kind) {
    const c = await this.issueCoupon(userId, kind);
    return `${this.publicUrl}/c/${c.token}`;
  }

  // ---------- Webhookイベント ----------
  async handleEvent(ev) {
    const userId = ev.source?.userId;
    if (!userId) return;
    const reply = async (msgs) => {
      if (!msgs.length || !ev.replyToken) return;
      await this.line.reply(ev.replyToken, msgs);
      await this.record([userId], msgs.slice(0, 5), 'reply');
    };

    if (ev.type === 'follow') {
      const existing = await this.getUser(userId);
      let name = existing?.display_name;
      try { name = (await this.line.profile(userId)).displayName; } catch {}
      if (existing) {
        await this.upsertUser(userId, { blocked: 0, display_name: name });
        await this.log(userId, 'refollow', '');
        const u = await this.getUser(userId);
        await reply(await this.render(u, ON_REFOLLOW.messages));
        // まだ会員になっていなくても、入会完了が控えていれば見込み客に戻さない。1 番が控えていて、続きが 4 番のままなら、ここでは始めない（続きは画面で変えられる）
        const wait = (await this.db.prepare("SELECT scenario FROM enrollments WHERE user_id=? AND status IN ('active','held')").bind(userId).all()).results.map((x) => x.scenario);
        const joining = Object.values(STORES).some((s) => wait.includes(s.done)), all = await this.scenarios();
        if (!u.member && !joining) await this.applyActions(userId, { menu: ON_REFOLLOW.menuIfNotMember, start: ON_REFOLLOW.startIfNotMember.filter((id) => !wait.some((w) => ON_FOLLOW.start.includes(w) && all[w]?.enabled && all[w].next === id)) });
        else if (u.rich_menu) await this.setMenu(userId, u.rich_menu);
      } else {
        await this.upsertUser(userId, { display_name: name, followed_at: this.now() });
        await this.log(userId, 'follow', '');
        await this.setMenu(userId, DEFAULT_MENU);
        await this.applyActions(userId, { start: ON_FOLLOW.start });
      }
      // 流入リンク（LINEログイン）を先に通っていた人に、そのリンクのタグ・シナリオを付ける
      try { await applyInflow(this, userId); } catch (e) { await this.log(userId, 'error', `流入リンク: ${e.message}`); }
      return;
    }
    if (ev.type === 'unfollow') {
      // 記録のない人のブロックは、次の友だち追加を「新規」として扱うため登録しない
      if (!(await this.getUser(userId))) { await this.log(userId, 'unfollow', 'unknown'); return; }
      await this.upsertUser(userId, { blocked: 1 });
      await this.log(userId, 'unfollow', '');
      return;
    }
    if (ev.type === 'unsend') {
      // お客様が送信を取り消したものは、こちらの記録からも消す
      const id = ev.unsend?.messageId;
      const m = await this.db.prepare('SELECT * FROM messages WHERE ext_id=? AND user_id=?').bind(`line:${id}`, userId).first();
      if (!m) return;
      if (m.kind === 'text') await this.db.prepare("DELETE FROM events WHERE user_id=? AND kind='message' AND detail=?").bind(userId, (m.body || '').trim().slice(0, 500)).run();
      await this.db.prepare("UPDATE messages SET kind='text', body='（送信が取り消されました）', media_url=NULL WHERE id=?").bind(m.id).run();
      await deleteContent(this.env, id);
      return;
    }
    if (!(await this.getUser(userId))) {
      let name = null;
      try { name = (await this.line.profile(userId)).displayName; } catch {}
      await this.upsertUser(userId, { display_name: name });
    }
    // 届いたものをトーク履歴に残す（記録に失敗しても自動応答は続ける）
    const row = incomingRow(ev);
    // 「入会完了」の処理待ちの間に届いた申込のキーワードは、申込フォームを始めず、ふつうのメッセージとしてスタッフが見る（申込とちがう店舗に入会した人に、いらないフォームを送らないため）。
    // キーワードのままだと「未返信」に出ないので、頭に印を付けて残す
    const entry = ev.type === 'message' && ev.message?.type === 'text' ? KEYWORDS[ev.message.text.trim()]?.start || [] : [];
    const joined = Object.values(STORES).some((s) => entry.includes(s.join)) && !!(await this.db.prepare(`SELECT 1 AS x FROM enrollments WHERE user_id=? AND step=0 AND status IN ('active','held') AND scenario IN (${Object.values(STORES).map((s) => `'${s.done}'`).join(',')}) LIMIT 1`).bind(userId).first());
    if (joined && row) row.body = `［入会の処理待ち］${row.body}`;
    let isNew = true;
    try {
      if (row) {
        isNew = await saveIncoming(this.db, userId, row, ev.timestamp ?? this.now());
        if (row.media_url) await storeContent(this.env, this.line, ev.message.id);
      }
    } catch (e) { await this.log(userId, 'error', `トークの保存: ${e.message}`); }
    if (ev.type === 'postback') {
      const data = new URLSearchParams(ev.postback?.data || '');
      const key = data.get('r');
      await this.log(userId, 'postback', ev.postback?.data || '');
      const r = knownButton(ev) && REPLIES[key];
      // 続けて押されても、案内は 10 分に 1 回だけ（記録は毎回残す。通知の回数は notifyStaff が決める）
      const text = OLD_BUTTON.messages[0].text;
      if (!r && row) {
        const u = await this.getUser(userId);
        const told = await this.db.prepare("SELECT 1 AS x FROM messages WHERE user_id=? AND direction='out' AND body=? AND at>? LIMIT 1").bind(userId, text, this.now() - 10 * MIN).first();
        try { if (!told) await reply(await this.render(u, OLD_BUTTON.messages)); } finally { if (isNew) await this.notifyStaff(u, row); }
      }
      if (r) {
        const u = await this.getUser(userId);
        await reply(await this.render(u, r.messages || []));
        await this.applyActions(userId, r);
      }
      // 組み込みの応答のあとに、IF-THENルールを動かす
      if (key) await runRules(this, userId, 'postback', key);
      return;
    }
    if (ev.type === 'message' && ev.message) {
      const text = joined ? row.body.trim() : ev.message.type === 'text' ? ev.message.text.trim() : '';
      if (text) await this.log(userId, 'message', text.slice(0, 500));
      // 一致しないものには受付の返信だけ行い、管理画面の「トーク」でスタッフが対応する
      const found = text ? findKeyword(text, await keywordRules(this.db)) : null;
      const hit = !!found && !found.partial;
      const k = found ? found.k : /^[#＃]/.test(text) ? null : AUTO_REPLY;
      const u = await this.getUser(userId);
      try {
        if (k) {
          await reply(await this.render(u, k.messages || []));
          await this.applyActions(userId, k);
        }
      } finally {
        // キーワードは自動応答で済むので通知しない。返信に失敗しても通知はする
        if (!hit && isNew && row) await this.notifyStaff(u, row);
      }
    }
  }
}

// 質問＋ボタン（ボタン数の制限がないFlexで作る）
export function buttonsFlex(text, options) {
  return {
    type: 'flex', altText: text,
    contents: {
      type: 'bubble',
      body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text, wrap: true, weight: 'bold' }] },
      footer: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: options.map(([label, key]) => ({
          type: 'button', style: 'secondary', height: 'sm',
          action: { type: 'postback', label, data: `r=${key}`, displayText: label },
        })),
      },
    },
  };
}
