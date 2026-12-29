// 切替当日のSQLを組み立てる（通信も書き込みもしない）
import { directionOf, lineIdOf, timeOf, toSql } from './proline.mjs';
import { resumePoints } from './resume.mjs';
import { STORES } from '../../src/config/content.js';
import { SCENARIOS, mergeScenarios, remapSteps } from '../../src/scenarios.js';
import { SWITCH_SQL } from '../../src/stop.js';
import { RICH_MENUS } from '../../src/config/richmenus.js';

export function buildCutover(data, r, { until, idMap = {}, menus = {}, scenarios = [], now, first = null }) {
  // プロラインの履歴から分かるのは「組み込みの何通目か」。画面で編集したシナリオは、編集後の位置に直す
  const edited = mergeScenarios(scenarios);
  const moved = Object.fromEntries(Object.keys(SCENARIOS).map((id) => [id, remapSteps(edited[id].steps.map((s) => s.base ?? null), SCENARIOS[id].steps.length)]));
  // 今お客様に表示されているメニューが分かる人は、それを優先する
  const tags = [...r.tags];
  const users = r.users.map((u) => {
    const menu = menus[u.user_id];
    if (!Object.hasOwn(RICH_MENUS, menu || '')) return u;
    // 店舗を決められなかった会員は、表示中の店舗メニューから決める
    const store = u.member && !u.store ? Object.keys(STORES).find((k) => STORES[k].menu === menu) : null;
    if (store) tags.push([u.user_id, STORES[store].tag]);
    return { ...u, rich_menu: menu, store: store || u.store };
  });
  const held = [], seen = new Set();
  let noId = 0;
  for (const c of data.contacts) {
    if (!c.is_follow) continue; // ブロック中の人には再開しない
    const points = resumePoints(data.rooms?.[c.id] || [], until);
    if (!points.length) continue;
    const user_id = lineIdOf(c.profile_url) || idMap[c.id];
    if (!user_id) { noId++; continue; }
    for (const p of points) {
      const k = `${user_id} ${p.scenario}`;
      if (!seen.has(k)) { seen.add(k); held.push({ user_id, ...p, step: moved[p.scenario][p.step] }); }
    }
  }
  // プロラインを止めたあと（止めた秒ちょうどを含む）に動きがあった人。再開位置の計算には入らないので、配信を始める前に1人ずつ確かめる
  const late = data.contacts.filter((c) => c.is_follow).flatMap((c) => {
    const room = (data.rooms?.[c.id] || []).filter((m) => timeOf(m) >= until), first = (data.rooms?.[c.id] || []).every((m) => !(timeOf(m) != null && timeOf(m) < until));
    return room.length ? [{ id: c.id, user_id: lineIdOf(c.profile_url) || idMap[c.id] || null, displayName: c.displayName, 新しい友だち: first, 届いた数: room.filter((m) => directionOf(m) === 'in').length }] : [];
  });
  const t = Number(until), ID = /^U[0-9a-f]{32}$/;
  for (const h of held) if (!ID.test(h.user_id) || !Object.hasOwn(SCENARIOS, h.scenario) || !Number.isSafeInteger(h.step) || !Number.isSafeInteger(h.next_at)) throw new Error('再開する人の ID・シナリオ・位置に、正しくない値があります。照合のファイルを確かめてください');
  const tagsOf = new Map();
  for (const [u, tag] of tags) tagsOf.set(u, (tagsOf.get(u) || new Set()).add(tag));
  // 1 回目の控え。2 回目（最後の差分）で、増えた・変わった人を見つけるのに使う
  const state = Object.fromEntries(users.map((u) => [u.user_id, JSON.stringify([u.blocked, u.store, u.member, [...(tagsOf.get(u.user_id) || [])].sort()])]));
  const key = (h) => `${h.user_id} ${h.scenario}`;
  // この回の番号。2 回目も、1 回目と同じ番号で入れる（4-start.sql などが、まとめて扱えるように）
  const run = first ? first.now : now, all = [...(first?.held || [])], had = new Set(all.map(key)), added = held.filter((h) => !had.has(key(h)));
  all.push(...added);
  const values = (l) => l.map((h) => `('${h.user_id}','${h.scenario}',${h.step},${h.next_at})`).join(',\n');
  const HELD = all.length ? `held(user_id,scenario,step,next_at) AS (VALUES\n${values(all)})` : 'held(user_id,scenario,step,next_at) AS (SELECT NULL,NULL,NULL,NULL WHERE 0)';
  const hold = (l) => (l.length ? `INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at)
SELECT v.column1, v.column2, v.column3, v.column4, 'held', ${run} FROM (VALUES
${values(l)}) v
WHERE EXISTS (SELECT 1 FROM users u WHERE u.user_id=v.column1 AND u.blocked=0)
  AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=v.column1 AND e.scenario=v.column2)
  AND NOT EXISTS (SELECT 1 FROM flags WHERE name='cutover' AND value<>'${run}');\n` : '-- 再開するシナリオはありません\n');
  const files = {
    // 4-start.sql のあと、「配信を再開する」の前に流す確認（読むだけ）。停止中 1、残った保留 0、保留の予定＝入れた保留（＋入らない人）でなければ再開しない
    'check-start.sql': `WITH ${HELD}
SELECT EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop') AS 停止中, ${all.length} AS 保留の予定,
  (SELECT COUNT(*) FROM held h WHERE NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=h.user_id AND e.scenario=h.scenario AND e.created_at=${run})) AS 入らなかった保留,
  COALESCE(SUM(status='held'),0) AS 残った保留, COALESCE(SUM(status='active' AND created_at=${run}),0) AS 始まる,
  COALESCE(SUM(status='cancelled' AND created_at=${run}),0) AS 手で止めた, COALESCE(SUM(status='active' AND created_at<>${run}),0) AS CRMで始まったもの FROM enrollments;\n`,
    // この回に入れた人だけを始める
    '4-start.sql': `UPDATE enrollments SET status='active' WHERE status='held' AND created_at=${run};\n`,
    // 切り戻しのとき、プロラインを「稼働中」に戻す前に流す（読むだけ）。CRM が送った・送ったかもしれない分の一覧。
    // 送る前に位置を進めるので、始めの位置から今の位置までのうち「送信済み」の記録が無い通は、すべて「不明」（処理が途中で切れた・応答や記録が無かった）。
    // 通は番号で比べる。「編集されたシナリオ」が 0 でないときは、番号がずれているので、この一覧だけで決めない
    'tried.sql': `WITH RECURSIVE ${HELD},
n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<200),
tried(user_id, 内容, 結果) AS (
SELECT user_id, detail, '送信済み' FROM events WHERE kind='sent' AND at>=${run} AND detail LIKE '%#%'
UNION SELECT e.user_id, e.scenario||'#'||n.i, '不明' FROM enrollments e LEFT JOIN held h ON h.user_id=e.user_id AND h.scenario=e.scenario AND e.created_at=${run}
  JOIN n ON n.i>COALESCE(h.step,0) AND n.i<=e.step
  WHERE e.created_at>=${run} AND NOT EXISTS (SELECT 1 FROM events v WHERE v.user_id=e.user_id AND v.kind='sent' AND v.detail=e.scenario||'#'||n.i AND v.at>=e.created_at
    AND NOT EXISTS (SELECT 1 FROM enrollments x WHERE x.user_id=e.user_id AND x.scenario=e.scenario AND x.id>e.id AND x.created_at<=v.at))
UNION SELECT user_id, detail, '不明' FROM events WHERE kind='error' AND at>=${run} AND detail LIKE '%#%:%'
UNION SELECT user_id, 'ルール'||detail, '要確認' FROM events WHERE kind='rule' AND at>=${run}
UNION SELECT r.user_id, '一斉配信 '||r.broadcast_id, '不明' FROM broadcast_recipients r JOIN broadcasts b ON b.id=r.broadcast_id WHERE r.status IN (1,3) AND b.updated_at>=${run})
SELECT s.編集されたシナリオ, t.* FROM (SELECT COUNT(*) AS 編集されたシナリオ FROM scenarios WHERE updated_at>=${run}) s LEFT JOIN tried t ON 1 ORDER BY t.結果, t.user_id;\n`,
    // 切り戻し用。管理画面の「配信をすべて止める」と同じ（src/stop.js）。位置・宛先・予約時刻は変えない
    'stop.sql': SWITCH_SQL.replace('?', "'stop'") + ';\n',
  };
  const base = { users, held: all, late, noId, state, run, off: Object.keys(edited).filter((id) => !edited[id].enabled) };
  if (first) {
    // 最後の差分。1 回目のあとに増えた人・変わった人（あとから LINE の ID と結び付いた人を含む）だけを足す。
    // CRM が先に動かした人（Webhook を変えたあとの友だち追加や操作）は書きかえず、check-last.sql に出す
    const more = users.filter((u) => state[u.user_id] !== first.state[u.user_id]);
    if (more.some((u) => !ID.test(u.user_id))) throw new Error('友だちの ID に、正しくない値があります');
    const list = more.map((u) => `'${u.user_id}'`).join(','), str = (v) => (v == null ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`);
    const mine = (id) => `EXISTS (SELECT 1 FROM users WHERE user_id=${id} AND updated_at IN (${run},${now}))`;
    return { ...base, more, added, files: {
      'last-users.sql': more.length || added.length ? [
        ...toSql({ users: more, tags: [], messages: [] }, now),
        ...more.flatMap((u) => [
          ...(JSON.parse(first.state[u.user_id] || '[0,0,0,[]]')[3].filter((x) => !tagsOf.get(u.user_id)?.has(x)).map((x) => `DELETE FROM user_tags WHERE user_id='${u.user_id}' AND tag=${str(x)} AND ${mine(`'${u.user_id}'`)};\n`)),
          ...[...(tagsOf.get(u.user_id) || [])].map((x) => `INSERT OR IGNORE INTO user_tags (user_id,tag) SELECT '${u.user_id}',${str(x)} WHERE ${mine(`'${u.user_id}'`)};\n`),
          `UPDATE users SET blocked=${Number(u.blocked)}, store=${str(u.store)}, member=${Number(u.member)}, rich_menu=${str(u.rich_menu)}, updated_at=${now} WHERE user_id='${u.user_id}' AND updated_at IN (${run},${now});\n`,
        ]),
        hold(added),
      ].join('') : '-- 増えた人・変わった人はいません\n',
      'check-last.sql': more.length ? `SELECT user_id AS CRMが先に動かした人 FROM users WHERE user_id IN (${list}) AND updated_at<>${now};\n` : '-- 増えた人・変わった人はいません\n',
      ...files,
    } };
  }
  const fresh = "NOT EXISTS (SELECT 1 FROM flags WHERE name='cutover')";
  return { ...base, files: {
    // テスト用のデータを消す。切替のデータを一度入れたら（flags の cutover）、流しても何も消さない
    '1-clear-test.sql': [
      `DELETE FROM user_tags WHERE user_id IN (SELECT user_id FROM users WHERE updated_at<${t}) AND ${fresh};`,
      `DELETE FROM users WHERE updated_at<${t} AND ${fresh};`,
      `DELETE FROM enrollments WHERE created_at<${t} AND ${fresh};`,
      `DELETE FROM coupons WHERE issued_at<${t} AND ${fresh};`,
      `DELETE FROM events WHERE at<${t} AND ${fresh};`,
      // 一斉配信の下書きは残す
      `DELETE FROM broadcast_recipients WHERE broadcast_id IN (SELECT id FROM broadcasts WHERE status<>'draft' AND created_at<${t}) AND ${fresh};`,
      `DELETE FROM broadcasts WHERE status<>'draft' AND created_at<${t} AND ${fresh};`,
      `DELETE FROM scheduled_messages WHERE created_at<${t} AND ${fresh};`,
      `DELETE FROM link_clicks WHERE at<${t} AND ${fresh};`,
      `DELETE FROM links WHERE broadcast_id IS NOT NULL AND created_at<${t} AND ${fresh};`,
      `DELETE FROM messages WHERE source<>'proline' AND at<${t} AND ${fresh};`,
    ].join('\n') + '\n',
    '2-users.sql': [...toSql({ users, tags, messages: [] }, now)].join(''),
    // 最後に、この回の番号を残す。別の回の 1-clear-test.sql・3-held.sql は、これがある間は何もしない
    '3-held.sql': `${hold(held)}INSERT OR IGNORE INTO flags (name,value) VALUES ('cutover','${run}');\n`,
    // 3-held.sql のあとに流す確認（読むだけ）。停止中 1、保留が予定と同じ、前からの続き 0、別の回 0 でなければ、先へ進まない
    'check.sql': `WITH ${HELD}
SELECT EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop') AS 停止中,
  ${held.length} AS 保留の予定, (SELECT COUNT(*) FROM enrollments WHERE status='held' AND created_at=${run}) AS 保留,
  (SELECT COUNT(*) FROM enrollments WHERE status IN ('active','held') AND created_at<>${run}) AS 前からの続き,
  EXISTS (SELECT 1 FROM flags WHERE name='cutover' AND value<>'${run}') AS 別の回の切替,
  (SELECT COUNT(*) FROM held h WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.user_id=h.user_id AND u.blocked=0)) AS ブロック中などで入らない人;\n`,
    ...files,
  } };
}
