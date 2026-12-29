// 切替当日のSQLを組み立てる（通信も書き込みもしない）
import { directionOf, lineIdOf, parseJst, toSql } from './proline.mjs';
import { resumePoints } from './resume.mjs';
import { STORES } from '../../src/config/content.js';
import { SCENARIOS, mergeScenarios, remapSteps } from '../../src/scenarios.js';
import { SWITCH_SQL } from '../../src/stop.js';
import { RICH_MENUS } from '../../src/config/richmenus.js';

export function buildCutover(data, r, { until, idMap = {}, menus = {}, scenarios = [], now, again = false }) {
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
  const at = (m) => parseJst(m.created_at) ?? parseJst(m.sended_at); // 取り込み（convertMessage）と同じ決め方
  // プロラインを止めたあとに動きがあった人。再開位置の計算には入らないので、配信を始める前に1人ずつ確かめる
  const late = data.contacts.filter((c) => c.is_follow).flatMap((c) => {
    const room = (data.rooms?.[c.id] || []).filter((m) => at(m) > until), first = (data.rooms?.[c.id] || []).every((m) => !(at(m) != null && at(m) <= until));
    return room.length ? [{ id: c.id, user_id: lineIdOf(c.profile_url) || idMap[c.id] || null, displayName: c.displayName, 新しい友だち: first, 届いた数: room.filter((m) => directionOf(m) === 'in').length }] : [];
  });
  const t = Number(until);
  for (const h of held) if (!/^U[0-9a-f]{32}$/.test(h.user_id) || !Object.hasOwn(SCENARIOS, h.scenario) || !Number.isSafeInteger(h.step) || !Number.isSafeInteger(h.next_at)) throw new Error('再開する人の ID・シナリオ・位置に、正しくない値があります。照合のファイルを確かめてください');
  const rows = held.map((h) => `('${h.user_id}','${h.scenario}',${h.step},${h.next_at})`);
  const files = {
    // 一度戻してから、もう一度切り替えるとき。お客様のデータは消さず、前の回の続きだけを取り消す。
    // 動いているときに誤って流しても何も起きないよう、「配信をすべて止める」の間だけ効く。
    // 流し直しても、この回に入れた保留（created_at が now）は消さない
    ...(again ? { '1-again.sql': [
      `UPDATE enrollments SET status='cancelled' WHERE status IN ('active','held') AND created_at<${now} AND EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop');`,
      `UPDATE broadcasts SET status='paused' WHERE status='sending' AND created_at<${now} AND EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop');`,
      `UPDATE broadcasts SET status='draft', send_at=NULL, nonce=NULL, track=NULL, total=0 WHERE status='scheduled' AND created_at<${now} AND EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop');`,
    ].join('\n') + '\n' } : { '1-clear-test.sql': [
      // 切替後に誤って流しても新しいデータが消えないよう、配信停止より前のものだけを対象にする
      `DELETE FROM user_tags WHERE user_id IN (SELECT user_id FROM users WHERE updated_at<${t});`,
      `DELETE FROM users WHERE updated_at<${t};`,
      `DELETE FROM enrollments WHERE created_at<${t};`,
      `DELETE FROM coupons WHERE issued_at<${t};`,
      `DELETE FROM events WHERE at<${t};`,
      // 一斉配信の下書きは残す
      `DELETE FROM broadcast_recipients WHERE broadcast_id IN (SELECT id FROM broadcasts WHERE status<>'draft' AND created_at<${t});`,
      `DELETE FROM broadcasts WHERE status<>'draft' AND created_at<${t};`,
      `DELETE FROM scheduled_messages WHERE created_at<${t};`,
      `DELETE FROM link_clicks WHERE at<${t};`,
      `DELETE FROM links WHERE broadcast_id IS NOT NULL AND created_at<${t};`,
      `DELETE FROM messages WHERE source<>'proline' AND at<${t};`,
    ].join('\n') + '\n' }),
    '2-users.sql': [...toSql({ users, tags, messages: [] }, now)].join(''),
    '3-held.sql': rows.length ? `INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at)
SELECT v.column1, v.column2, v.column3, v.column4, 'held', ${now} FROM (VALUES
${rows.join(',\n')}) v
WHERE EXISTS (SELECT 1 FROM users u WHERE u.user_id=v.column1 AND u.blocked=0)
  AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=v.column1 AND e.scenario=v.column2${again ? ` AND (e.status IN ('active','held') OR e.created_at=${now})` : ''});\n` : '-- 再開するシナリオはありません\n',
    // この回に 3-held.sql で入れた人だけを始める（前の回の残りを、古い位置から動かさない）
    '4-start.sql': `UPDATE enrollments SET status='active' WHERE status='held' AND created_at=${now};\n`,
    // 切り戻し用。管理画面の「配信をすべて止める」と同じ（src/stop.js）。位置・宛先・予約時刻は変えない
    'stop.sql': SWITCH_SQL.replace('?', "'stop'") + ';\n',
  };
  return { users, held, late, noId, files, off: Object.keys(edited).filter((id) => !edited[id].enabled) };
}
