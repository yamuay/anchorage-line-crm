// プロラインの友だちとトーク履歴を、ログイン済みの画面から書き出す（読み取りだけ。プロラインの設定や配信は変えない）
// 使い方（くわしくは docs/cutover-rehearsal.md）:
//   1. Chrome で autosns.jp（プロラインの管理画面）にログインし、友だち管理かチャットの画面を開く
//   2. F12 →「Console」に、このファイルの中身をすべて貼り付けて Enter
//   3. await exportProline.probe()  … 1 人分だけ読み、項目の名前と件数だけを表示する（中身は出さない）
//   4. await exportProline.run()    … 全員分を読む。途中で止まったら、同じものをもう一度実行すると続きから進む
//   5. exportProline.save()         … proline-export-日付.json をダウンロードする（確認に通らないと止まる）
// 書き出しにはお客様の情報が入る。リポジトリや import-data/ の外に置かず、取り込みが終わったら消す。
// 画面には件数だけを出す。2026-12-19 に使った API の記録から作り直したもので、実際の画面ではまだ試していない（STEP-016）。
(() => {
  const FIELDS = ['id', 'message_type', 'content', 'file_url', 'file_prev_url', 'file_name', 'webhook_history_id', 'webhook_message_id', 'message_template_id',
    'history_id', 'reply_to', 'stamp_package_id', 'stamp_id', 'is_server_error', 'created_at', 'sended_at', 'message_object'];
  const MAX_PAGES = 2000;
  const state = { contacts: null, rooms: {}, failed: {} };
  const listOf = (j) => { for (const x of [j?.chats?.data, j?.data?.data, j?.data, j?.chats, j?.contacts?.data, j]) if (Array.isArray(x)) return x; return null; };

  async function get(path, tries = 4) {
    for (let i = 1; ; i++) {
      let why;
      try {
        const r = await fetch(path, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json' } });
        if (r.ok) { const l = listOf(await r.json()); if (l) return l; throw Object.assign(new Error('応答の形が 12/19 と違います'), { stop: true }); }
        why = `HTTP ${r.status}`;
        if (r.status === 401 || r.status === 403 || r.status === 419) throw Object.assign(new Error(`${why}。ログインし直してください`), { stop: true });
      } catch (e) { if (e.stop) throw e; why = why || e.message; }
      if (i >= tries) throw new Error(why);
      await new Promise((s) => setTimeout(s, (globalThis.__exportWait ?? 1000) * 2 ** i));
    }
  }
  // 最後のページまで読む。ページ番号を見ずに同じ内容を返す画面でも、二重に入れない
  async function pages(path) {
    const all = []; let before = null;
    for (let p = 1; p <= MAX_PAGES; p++) {
      const l = await get(`${path}?page=${p}`);
      // メッセージの id は取得のたびに変わるので、比べるときは使わない
      const sign = JSON.stringify(l.map((x) => [x.created_at ?? null, x.content ?? null, x.profile_url ?? null, x.displayName ?? null]));
      if (!l.length || sign === before) return all;
      before = sign; all.push(...l);
    }
    throw new Error('ページが多すぎます');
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

  function check() {
    const contacts = state.contacts || [], msgs = Object.values(state.rooms).flat(), names = contacts.flatMap((c) => c.tags.map((t) => t.name));
    const result = {
      友だち: contacts.length, ブロック中: contacts.filter((c) => !c.is_follow).length, LINEのIDがある人: contacts.filter((c) => /image_U[0-9a-f]{32}/.test(c.profile_url || '')).length,
      タグの合計: names.length, 読めた部屋: Object.keys(state.rooms).length, 失敗した部屋: Object.keys(state.failed).length, 履歴: msgs.length,
      最新の履歴: msgs.reduce((a, m) => ((m.created_at || '') > a ? m.created_at : a), ''),
    };
    const ng = [];
    if (!contacts.length) ng.push('友だちが 0 人');
    if (new Set(contacts.map((c) => c.id)).size !== contacts.length) ng.push('同じ友だちが 2 回入っている');
    if (contacts.some((c) => c.id == null || typeof c.is_follow === 'undefined')) ng.push('友だちの id か is_follow が無い');
    if (!result.LINEのIDがある人) ng.push('profile_url から LINE の ID が 1 人も読めない');
    if (!names.some((n) => ['大橋', '博多', '荒江', '長浜'].includes(n)) || names.some((n) => !n)) ng.push('タグの名前が読めない');
    if (contacts.some((c) => !state.rooms[c.id])) ng.push(`履歴を読めていない人が ${contacts.filter((c) => !state.rooms[c.id]).length} 人`);
    if (!msgs.length || msgs.some((m) => !m.created_at && !m.sended_at)) ng.push('履歴が 0 件か、日時の無いものがある');
    if (msgs.some((m) => String(m.message_object).includes('[object Object]'))) ng.push('message_object が文字列になっていない');
    if (!msgs.some((m) => m.message_template_id)) ng.push('message_template_id が 1 件も無い（配信の途中の位置が分からない）');
    return { 件数: result, 問題: ng };
  }

  globalThis.exportProline = {
    state,
    async probe() {
      const l = await get('/api/chat/contact/paginate?page=1'), c = l.find((x) => x.is_follow) || l[0];
      const room = c ? await get(`/api/chat/room/${c.id}/paginate?page=1`) : [];
      const type = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v]));
      const r = { 友だちの1ページの人数: l.length, 友だちの項目: type(c), タグの項目: type((c?.tags || c?.social_tags || [])[0]), 履歴の1ページの件数: room.length, 履歴の項目: type(room[0]) };
      console.log(JSON.stringify(r, null, 1)); return r;
    },
    async run({ parallel = 3 } = {}) {
      const t0 = Date.now();
      state.contacts ??= (await pages('/api/chat/contact/paginate')).map(contact);
      const queue = state.contacts.filter((c) => !state.rooms[c.id]); state.failed = {};
      console.log(`友だち ${state.contacts.length} 人。残り ${queue.length} 人の履歴を読みます`);
      let n = 0;
      await Promise.all(Array.from({ length: parallel }, async () => {
        for (let c; (c = queue.shift());) {
          try { state.rooms[c.id] = (await pages(`/api/chat/room/${c.id}/paginate`)).map(message); } catch (e) { state.failed[c.id] = e.message; if (e.stop) { queue.length = 0; throw e; } }
          if (++n % 100 === 0) console.log(`${n} 人まで完了`);
        }
      }));
      const r = check(); r.かかった分 = Math.round((Date.now() - t0) / 6e3) / 10;
      console.log(JSON.stringify(r, null, 1)); return r;
    },
    check,
    // 大きいので、1 部屋ずつの部品をつないで書き出す
    parts() {
      const rooms = Object.entries(state.rooms);
      return [`{"exported_at":${JSON.stringify(new Date().toISOString())},"contacts":${JSON.stringify(state.contacts)},"rooms":{`, ...rooms.map(([id, l], i) => `${i ? ',' : ''}${JSON.stringify(id)}:${JSON.stringify(l)}`), '}}'];
    },
    save({ force = false } = {}) {
      const r = check();
      if (r.問題.length && !force) { console.error(`保存を止めました: ${r.問題.join(' ／ ')}`); return r; }
      const a = document.createElement('a'), d = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replaceAll('-', '');
      a.href = URL.createObjectURL(new Blob(exportProline.parts(), { type: 'application/json' })); a.download = `proline-export-${d}.json`; a.click();
      return r;
    },
  };
  console.log('準備ができました。まず await exportProline.probe() を実行してください');
})();
