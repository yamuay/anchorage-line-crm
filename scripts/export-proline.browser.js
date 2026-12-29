// プロラインの友だちとトーク履歴を、ログイン済みの画面から書き出す（読み取りだけ。プロラインの設定や配信は変えない）
// 使い方（くわしくは docs/cutover-rehearsal.md）:
//   1. Chrome で autosns.jp（プロラインの管理画面）にログインし、友だち管理かチャットの画面を開く
//   2. F12 →「Console」に、このファイルの中身をすべて貼り付けて Enter
//   3. await exportProline.probe()  … 1 人分だけ読み、項目の名前と件数だけを表示する（中身は出さない）
//   4. await exportProline.run()    … 全員分を読む。途中で止まったら、同じものをもう一度実行すると続きから進む
//      （読んだものは画面のメモリにだけある。終わるまで、このタブを閉じたり更新したりしない）
//   5. exportProline.save()         … proline-export-日付-時刻.json をダウンロードする（確認に通らないと止まる）
// 書き出しにはお客様の情報が入る。リポジトリや import-data/ の外に置かず、取り込みが終わったら消す。
// 画面には件数だけを出す。2026-12-19 に使った API の記録から作り直したもので、実際の画面ではまだ試していない（STEP-016）。
(() => {
  const FIELDS = ['id', 'message_type', 'content', 'file_url', 'file_prev_url', 'file_name', 'webhook_history_id', 'webhook_message_id', 'message_template_id',
    'history_id', 'reply_to', 'stamp_package_id', 'stamp_id', 'is_server_error', 'created_at', 'sended_at', 'message_object'];
  const MAX_PAGES = 2000;
  const state = { contacts: null, rooms: {}, unsure: {}, failed: {}, settled: false };
  const listOf = (j) => { for (const x of [j?.chats?.data, j?.data?.data, j?.data, j?.chats, j?.contacts?.data, j]) if (Array.isArray(x)) return x; return null; };

  // ページ分けの情報（総件数・今のページ・最後のページ）。無ければ undefined
  const metaOf = (j) => { for (const x of [j?.chats, j?.contacts, j?.data, j?.meta, j]) if (x && !Array.isArray(x) && (x.last_page != null || x.total != null)) return { total: x.total, page: x.current_page, last: x.last_page }; return {}; };

  async function get(path, tries = 4) {
    for (let i = 1; ; i++) {
      let why;
      try {
        const r = await fetch(path, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' } });
        if (r.ok) {
          // ログインが切れると、ログイン画面の HTML が 200 で返ることがある
          let j = null; try { j = r.redirected ? null : JSON.parse(await r.text()); } catch { /* 下で止める */ }
          const list = listOf(j); if (list) return { list, ...metaOf(j) };
          throw Object.assign(new Error('応答の形が 12/19 と違います。ログインが切れていないか確かめてください'), { stop: true });
        }
        why = `HTTP ${r.status}`;
        if (r.status === 401 || r.status === 403 || r.status === 419) throw Object.assign(new Error(`${why}。ログインし直してください`), { stop: true });
      } catch (e) { if (e.stop) throw e; why = why || e.message; }
      if (i >= tries) throw new Error(why);
      await new Promise((s) => setTimeout(s, (globalThis.__exportWait ?? 1000) * 2 ** i));
    }
  }
  const once = async (path, room) => {
    const all = []; let before = null, total;
    const moved = () => Object.assign(new Error('読んでいる間に件数が変わりました'), { again: true });
    for (let p = 1; p <= MAX_PAGES; p++) {
      const g = await get(`${path}?page=${p}`), l = g.list;
      // メッセージの id は取得のたびに変わるので、比べるときは使わない
      const sign = JSON.stringify(l.map((x) => [x.created_at ?? null, x.content ?? null, x.profile_url ?? null, x.displayName ?? null]));
      // ページ番号を見ずに、いつも全件を返す画面（12/19 の履歴がそうだった）。最後のページ番号があるときは、そちらに従う。
      // 総件数も無いときは、ここでは全件と確かめられない。unsure に控え、import-proline.mjs が、前に取り込んだ履歴が全部あるかを確かめる
      const whole = room && p === 2 && l.length && sign === before && g.last == null;
      if (g.total != null) {
        total ??= g.total;
        if (g.total !== total) throw moved();
      }
      if (whole && (total == null || total === all.length)) return Object.assign(all, { unsure: total == null });
      if (l.length && sign === before) throw new Error(`${p} ページ目が前のページと同じです。最後まで読めたか分かりません`);
      if (room && p > 1 && l.length && g.last == null && g.total == null) throw new Error('ページの情報が無いのに、履歴が 2 ページ以上あります');
      if (g.page != null && g.page !== p && l.length) throw new Error(`${p} ページ目を頼んだのに ${g.page} ページ目が返りました`);
      before = sign; all.push(...l);
      if (g.last != null ? p >= g.last : !l.length) {
        if (total != null && all.length !== total) throw moved();
        return Object.assign(all, { unsure: room && g.last == null && total == null });
      }
      if (!l.length) throw new Error(`最後（${g.last} ページ）の前の ${p} ページ目が空です`);
    }
    throw new Error('ページが多すぎます');
  };
  // 最後のページまで読む。総件数・ページ番号と合わない、途中で件数が変わった、というときは初めから読み直し、合わないままなら失敗にする
  async function pages(path, room = false) {
    for (let i = 1; ; i++) try { return await once(path, room); } catch (e) { if (!e.again || i >= 3) throw e; }
  }
  const contact = (c) => ({
    id: c.id, displayName: c.displayName, displayName_edited: c.displayName_edited, is_follow: c.is_follow, profile_url: c.profile_url,
    tags: (c.tags || c.social_tags || []).map((t) => (typeof t === 'string' ? { name: t } : { name: t.name ?? t.tag?.name ?? t.social_tag?.name, at: t.at ?? t.created_at })),
  });
  // リッチ画像・カードの中身は、必ず JSON の文字列で残す（12/19 は "[object Object]" になり、取り直しが要った）
  const message = (m) => {
    const o = {};
    for (const k of FIELDS) if (m[k] !== undefined) o[k] = m[k];
    if (o.message_object && typeof o.message_object === 'object') o.message_object = JSON.stringify(o.message_object);
    return o;
  };

  function check({ sameCount } = {}) {
    const contacts = state.contacts || [], msgs = Object.values(state.rooms).flat(), names = contacts.flatMap((c) => c.tags.map((t) => t.name));
    const result = {
      友だち: contacts.length, ブロック中: contacts.filter((c) => !c.is_follow).length, LINEのIDがある人: contacts.filter((c) => /image_U[0-9a-f]{32}/.test(c.profile_url || '')).length,
      タグの合計: names.length, 読めた部屋: Object.keys(state.rooms).length, 失敗した部屋: Object.keys(state.failed).length, 履歴: msgs.length,
      最新の履歴: msgs.reduce((a, m) => ((m.created_at || '') > a ? m.created_at : a), ''),
    };
    const ng = [], empty = contacts.filter((c) => state.rooms[c.id] && !state.rooms[c.id].length).length;
    result.履歴が0件の人 = empty; result.総件数を確かめられない部屋 = Object.keys(state.rooms).filter((id) => state.unsure[id]).length;
    // 総件数が分からない部屋の件数が、同じ大きな数でそろっているのは、1 回に返す上限で切れている疑い
    const sizes = Object.keys(state.rooms).filter((id) => state.unsure[id]).map((id) => state.rooms[id].length), top = sizes.reduce((a, b) => Math.max(a, b), 0);
    // 画面で全部あると確かめたときだけ、save({ sameCount: その件数 }) で通す
    if (top >= 20 && top !== sameCount && sizes.filter((n) => n === top).length >= 3) ng.push(`いちばん多い ${top} 件ちょうどの部屋が ${sizes.filter((n) => n === top).length} つある（途中で切れている疑い。exportProline.same() で、画面と比べる人を出す）`);
    if (!contacts.length) ng.push('友だちが 0 人');
    if (new Set(contacts.map((c) => c.id)).size !== contacts.length) ng.push('同じ友だちが 2 回入っている');
    if (contacts.some((c) => c.id == null || typeof c.is_follow === 'undefined')) ng.push('友だちの id か is_follow が無い');
    if (!result.LINEのIDがある人) ng.push('profile_url から LINE の ID が 1 人も読めない');
    if (!names.some((n) => ['大橋', '博多', '荒江', '長浜'].includes(n)) || names.some((n) => !n)) ng.push('タグの名前が読めない');
    if (!state.settled) ng.push('最後の読み直しで、友だちの一覧が落ち着くのを確かめていない（run をもう一度）');
    if (contacts.some((c) => !state.rooms[c.id])) ng.push(`履歴を読めていない人が ${contacts.filter((c) => !state.rooms[c.id]).length} 人`);
    if (!msgs.length || msgs.some((m) => !m.created_at && !m.sended_at)) ng.push('履歴が 0 件か、日時の無いものがある');
    // 12/19 は 2,200 人ほどのうち、履歴の無い人はほとんどいなかった。多いときは、読めていない疑い
    if (empty > Math.max(5, contacts.length * 0.05)) ng.push(`履歴が 0 件の人が ${empty} 人と多い`);
    if (msgs.some((m) => String(m.message_object).includes('[object Object]'))) ng.push('message_object が文字列になっていない');
    if (!msgs.some((m) => m.message_template_id)) ng.push('message_template_id が 1 件も無い（配信の途中の位置が分からない）');
    return { 件数: result, 問題: ng };
  }

  globalThis.exportProline = {
    state,
    async probe() {
      const g = await get('/api/chat/contact/paginate?page=1'), l = g.list, c = l.find((x) => x.is_follow) || l[0];
      const h = c ? await get(`/api/chat/room/${c.id}/paginate?page=1`) : { list: [] }, room = h.list;
      const type = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v]));
      const r = { 友だちの1ページの人数: l.length, 友だちの総数とページ数: [g.total ?? null, g.last ?? null], 履歴の総数とページ数: [h.total ?? null, h.last ?? null], 友だちの項目: type(c), タグの項目: type((c?.tags || c?.social_tags || [])[0]), 履歴の1ページの件数: room.length, 履歴の項目: type(room[0]) };
      console.log(JSON.stringify(r, null, 1)); return r;
    },
    // fresh: true … 前に読んだものを捨てて、全員分を読み直す（切替の当日、Webhook を変えたあとの 2 回目に使う）
    async run({ parallel = 3, fresh = false } = {}) {
      const t0 = Date.now();
      if (fresh) Object.assign(state, { contacts: null, rooms: {}, unsure: {} });
      state.failed = {}; state.settled = false;
      const list = async () => (await pages('/api/chat/contact/paginate')).map(contact);
      if (!state.contacts) state.at = new Date().toISOString(); // 読み始めた時刻。保存し直しても変わらない
      state.contacts ??= await list();
      let n = 0;
      const read = async (queue) => {
        console.log(`友だち ${state.contacts.length} 人。残り ${queue.length} 人の履歴を読みます`);
        const done = await Promise.allSettled(Array.from({ length: parallel }, async () => {
          for (let c; (c = queue.shift());) {
            try { const l = await pages(`/api/chat/room/${c.id}/paginate`, true); state.rooms[c.id] = l.map(message); state.unsure[c.id] = !!l.unsure; } catch (e) { state.failed[c.id] = e.message; if (e.stop) { queue.length = 0; throw e; } }
            if (++n % 100 === 0) console.log(`${n} 人まで完了`);
          }
        }));
        const bad = done.find((d) => d.status === 'rejected'); if (bad) throw bad.reason;
      };
      await read(state.contacts.filter((c) => !state.rooms[c.id]));
      // 部屋を読んだ直後に届いた新着は、ここでは拾えない。最後の差分は、Webhook を変えて新着が止まってから fresh で読む
      // 読んでいる間に増えた・変わった友だちを、一覧の読み直しで拾う。前回と同じになるまで（3 回まで）
      for (let i = 0; i < 3 && !state.settled; i++) {
        const before = new Map(state.contacts.map((c) => [c.id, JSON.stringify(c)])), next = await list();
        const changed = next.filter((c) => before.get(c.id) !== JSON.stringify(c));
        state.settled = !changed.length && next.length === before.size;
        state.contacts = next; const ids = new Set(next.map((c) => String(c.id)));
        for (const id of Object.keys(state.rooms)) if (!ids.has(id)) delete state.rooms[id];
        for (const c of changed) delete state.rooms[c.id]; // 読み直しに失敗したとき、古い履歴を残さない
        if (changed.length) await read(changed);
      }
      const r = check(); r.かかった分 = Math.round((Date.now() - t0) / 6e3) / 10;
      console.log(JSON.stringify(r, null, 1)); return r;
    },
    check,
    // 同じ件数でそろった部屋のうち 3 人を、この画面にだけ出す（名前が入るので、写したり送ったりしない）。見るのは Ryota
    same() {
      const l = Object.keys(state.rooms).filter((id) => state.unsure[id]), top = l.reduce((a, id) => Math.max(a, state.rooms[id].length), 0);
      const pick = l.filter((id) => state.rooms[id].length === top).slice(0, 3).map((id) => { const d = state.rooms[id].map((m) => m.created_at || m.sended_at || '').filter(Boolean).sort(); return { 名前: (state.contacts || []).find((c) => String(c.id) === id)?.displayName, 件数: top, 最初: d[0], 最後: d.at(-1) }; });
      console.table(pick); return `${pick.length} 人を表に出しました`;
    },
    // 大きいので、1 部屋ずつの部品をつないで書き出す
    parts() {
      const rooms = Object.entries(state.rooms);
      return [`{"exported_at":${JSON.stringify(state.at)},"unsure":${JSON.stringify(Object.keys(state.rooms).filter((id) => state.unsure[id]))},"contacts":${JSON.stringify(state.contacts)},"rooms":{`, ...rooms.map(([id, l], i) => `${i ? ',' : ''}${JSON.stringify(id)}:${JSON.stringify(l)}`), '}}'];
    },
    save({ force = false, sameCount } = {}) {
      const r = check({ sameCount });
      if (r.問題.length && !force) { console.error(`保存を止めました: ${r.問題.join(' ／ ')}`); return r; }
      const a = document.createElement('a'), d = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replaceAll('-', '').replace('T', '-').replace(':', '');
      a.href = URL.createObjectURL(new Blob(exportProline.parts(), { type: 'application/json' })); a.download = `proline-export-${d}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
      return r;
    },
  };
  console.log('準備ができました。まず await exportProline.probe() を実行してください');
})();
