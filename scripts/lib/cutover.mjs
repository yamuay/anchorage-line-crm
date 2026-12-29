// 切替当日のSQLを組み立てる（通信も書き込みもしない）
import { lineIdOf, toSql } from './proline.mjs';
import { resumePoints } from './resume.mjs';
import { STORES } from '../../src/config/content.js';
import { SCENARIOS, mergeScenarios, remapSteps } from '../../src/scenarios.js';
import { RICH_MENUS } from '../../src/config/richmenus.js';

export function buildCutover(data, r, { until, idMap = {}, menus = {}, scenarios = [], now }) {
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
  const t = Number(until);
  const rows = held.map((h) => `('${h.user_id}','${h.scenario}',${h.step},${h.next_at})`);
  const files = {
    // 切替後に誤って流しても新しいデータが消えないよう、配信停止より前のものだけを対象にする
    '1-clear-test.sql': [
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
    ].join('\n') + '\n',
    '2-users.sql': [...toSql({ users, tags, messages: [] }, now)].join(''),
    '3-held.sql': rows.length ? `INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at)
SELECT v.column1, v.column2, v.column3, v.column4, 'held', ${now} FROM (VALUES
${rows.join(',\n')}) v
WHERE EXISTS (SELECT 1 FROM users u WHERE u.user_id=v.column1 AND u.blocked=0)
  AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=v.column1 AND e.scenario=v.column2);\n` : '-- 再開するシナリオはありません\n',
    '4-start.sql': "UPDATE enrollments SET status='active' WHERE status='held';\n",
    // 元に戻すとき用。シナリオのほかに、一斉配信（送信中は一時停止、予約は下書き）も止める。
    // 1人あての予約送信はプロラインに同じものが無く、消すと届かなくなるので、ここでは触らない
    'stop.sql': [
      "UPDATE enrollments SET status='held' WHERE status='active';",
      `UPDATE broadcasts SET status='paused', updated_at=${now} WHERE status='sending';`,
      `UPDATE broadcasts SET status='draft', send_at=NULL, nonce=NULL, track=NULL, total=0, updated_at=${now} WHERE status IN ('scheduled','preparing');`,
    ].join('\n') + '\n',
  };
  return { users, held, noId, files, off: Object.keys(edited).filter((id) => !edited[id].enabled) };
}
