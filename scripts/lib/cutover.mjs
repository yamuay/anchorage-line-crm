// 切替当日のSQLを組み立てる（通信も書き込みもしない）
import { directionOf, lineIdOf, timeOf, toSql } from './proline.mjs';
import { resumePoints } from './resume.mjs';
import { STORES } from '../../src/config/content.js';
import { SCENARIOS, mergeScenarios, remapSteps } from '../../src/scenarios.js';
import { SWITCH_SQL } from '../../src/stop.js';
import { RICH_MENUS } from '../../src/config/richmenus.js';

export function buildCutover(data, r, { until, idMap = {}, menus = {}, scenarios = [], now, again = false, crm = [], known = null }) {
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
  const t = Number(until);
  for (const h of held) if (!/^U[0-9a-f]{32}$/.test(h.user_id) || !Object.hasOwn(SCENARIOS, h.scenario) || !Number.isSafeInteger(h.step) || !Number.isSafeInteger(h.next_at)) throw new Error('再開する人の ID・シナリオ・位置に、正しくない値があります。照合のファイルを確かめてください');
  const rows = held.map((h) => `('${h.user_id}','${h.scenario}',${h.step},${h.next_at})`);
  // もう一度切り替えるとき、CRM に前からいる人とプロラインの違い。どちらが新しいかは人によるので、上書きせずに一覧にする
  const mine = new Map(crm.map((u) => [u.user_id, u])), tagsOf = new Map();
  for (const [u, tag] of tags) tagsOf.set(u, (tagsOf.get(u) || new Set()).add(tag));
  const diff = users.filter((u) => mine.has(u.user_id)).flatMap((u) => {
    const m = mine.get(u.user_id), a = tagsOf.get(u.user_id) || new Set(), b = new Set(JSON.parse(m.tags || '[]')), d = {};
    for (const k of ['blocked', 'member', 'store']) if ((u[k] || null) !== (m[k] || null)) d[k] = { プロライン: u[k] || null, CRM: m[k] || null };
    const plus = [...a].filter((x) => !b.has(x)), minus = [...b].filter((x) => !a.has(x));
    if (plus.length || minus.length) d.タグ = { プロラインだけ: plus, CRMだけ: minus };
    return Object.keys(d).length ? [{ user_id: u.user_id, ...d }] : [];
  });
  // プロラインでは送信可能なのに、CRM ではブロック中の人。このままだと保留にも入らない
  const back = diff.filter((d) => d.blocked?.CRM).map((d) => d.user_id);
  if (back.some((x) => !/^U[0-9a-f]{32}$/.test(x))) throw new Error('友だちの ID に、正しくない値があります');
  const HELD = rows.length ? `held(user_id,scenario,step,next_at) AS (VALUES\n${rows.join(',\n')})` : 'held(user_id,scenario,step,next_at) AS (SELECT NULL,NULL,NULL,NULL WHERE 0)';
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
    '2-users.sql': [...toSql({ users, tags, messages: [] }, now), ...(back.length ? [`UPDATE users SET blocked=0 WHERE user_id IN (${back.map((x) => `'${x}'`).join(',')}) AND EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop');\n`] : [])].join(''),
    '3-held.sql': rows.length ? `INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at)
SELECT v.column1, v.column2, v.column3, v.column4, 'held', ${now} FROM (VALUES
${rows.join(',\n')}) v
WHERE EXISTS (SELECT 1 FROM users u WHERE u.user_id=v.column1 AND u.blocked=0)
  AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=v.column1 AND e.scenario=v.column2${again ? ` AND (e.status IN ('active','held') OR e.created_at=${now})` : ''});\n` : '-- 再開するシナリオはありません\n',
    // この回に 3-held.sql で入れた人だけを始める（前の回の残りを、古い位置から動かさない）
    '4-start.sql': `UPDATE enrollments SET status='active' WHERE status='held' AND created_at=${now};\n`,
    // 3-held.sql のあとに流す確認（読むだけ）。停止中 1、保留が予定と同じ、前の回の続き 0 でなければ、先へ進まない
    'check.sql': `WITH ${HELD}
SELECT EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop') AS 停止中,
  ${rows.length} AS 保留の予定, (SELECT COUNT(*) FROM enrollments WHERE status='held' AND created_at=${now}) AS 保留,
  (SELECT COUNT(*) FROM enrollments WHERE status IN ('active','held') AND created_at<${now}) AS 前の回の続き,
  (SELECT COUNT(*) FROM broadcasts WHERE status IN ('sending','scheduled') AND created_at<${now}) AS 前の回の一斉配信,
  (SELECT COUNT(*) FROM held h WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.user_id=h.user_id AND u.blocked=0)) AS ブロック中などで入らない人;\n`,
    // 4-start.sql のあと、「配信を再開する」の前に流す確認（読むだけ）。停止中 1、残った保留 0、始まる人＋手で止めた人＝入れた保留、でなければ再開しない
    'check-start.sql': `SELECT EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop') AS 停止中,
  COALESCE(SUM(status='held'),0) AS 残った保留, COALESCE(SUM(status='active' AND created_at=${now}),0) AS 始まる, COALESCE(SUM(status='cancelled' AND created_at=${now}),0) AS 手で止めた,
  COALESCE(SUM(created_at=${now}),0) AS 入れた保留, COALESCE(SUM(status='active' AND created_at>${now}),0) AS あとから始めた FROM enrollments;\n`,
    // もう一度切り替えるとき、1-again.sql の「前」に流して控える（読むだけ）。取り消されるのに、今回の保留では引き継がない続き（CRM で始まった入会など）
    ...(again ? { '0-carry.sql': `WITH ${HELD}
SELECT e.id, e.user_id, e.scenario, e.step, e.next_at, e.created_at, e.status FROM enrollments e
WHERE e.status IN ('active','held') AND e.created_at<${now} AND NOT EXISTS (SELECT 1 FROM held h WHERE h.user_id=e.user_id AND h.scenario=e.scenario)
ORDER BY e.user_id, e.id;\n` } : {}),
    // 切り戻しのとき、プロラインを「稼働中」に戻す前に流す（読むだけ）。CRM が送った・送ったかもしれない分の一覧。
    // 送る前に位置を進めるので、始めの位置から今の位置までのうち「送信済み」の記録が無い通は、すべて「不明」（処理が途中で切れた・応答や記録が無かった）
    'tried.sql': `WITH RECURSIVE ${HELD},
n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<200)
SELECT user_id, detail AS 内容, '送信済み' AS 結果 FROM events WHERE kind='sent' AND at>=${now} AND detail LIKE '%#%'
UNION SELECT e.user_id, e.scenario||'#'||n.i, '不明' FROM enrollments e LEFT JOIN held h ON h.user_id=e.user_id AND h.scenario=e.scenario AND e.created_at=${now}
  JOIN n ON n.i>COALESCE(h.step,0) AND n.i<=e.step
  WHERE e.created_at>=${now} AND NOT EXISTS (SELECT 1 FROM events v WHERE v.user_id=e.user_id AND v.kind='sent' AND v.detail=e.scenario||'#'||n.i AND v.at>=e.created_at
    AND NOT EXISTS (SELECT 1 FROM enrollments x WHERE x.user_id=e.user_id AND x.scenario=e.scenario AND x.id>e.id AND x.created_at<=v.at))
UNION SELECT user_id, detail, '不明' FROM events WHERE kind='error' AND at>=${now} AND detail LIKE '%#%:%'
UNION SELECT user_id, 'ルール'||detail, '要確認' FROM events WHERE kind='rule' AND at>=${now}
UNION SELECT r.user_id, '一斉配信 '||r.broadcast_id, '不明' FROM broadcast_recipients r JOIN broadcasts b ON b.id=r.broadcast_id WHERE r.status IN (1,3) AND b.updated_at>=${now}
ORDER BY 3, 1;\n`,
    // 切り戻し用。管理画面の「配信をすべて止める」と同じ（src/stop.js）。位置・宛先・予約時刻は変えない
    'stop.sql': SWITCH_SQL.replace('?', "'stop'") + ';\n',
  };
  // 当日の 2 回目（手順 7）。最初の回のあとに増えた友だちだけを足す。位置やタグを書きかえる SQL は作らない
  if (known) {
    const had = new Set(known), more = users.filter((u) => !had.has(u.user_id)), ids = new Set(more.map((u) => u.user_id));
    return { users, held, late, noId, diff, more, files: { 'new-users.sql': [...toSql({ users: more, tags: tags.filter(([u]) => ids.has(u)), messages: [] }, now)].join('') || '-- 増えた友だちはいません\n' }, off: [] };
  }
  return { users, held, late, noId, diff, files, off: Object.keys(edited).filter((id) => !edited[id].enabled) };
}
