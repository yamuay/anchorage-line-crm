// 切替当日のSQLを組み立てる（通信も書き込みもしない）
import { directionOf, lineIdOf, timeOf, toSql } from './proline.mjs';
import { resumePoints, STEP_OF, STOPS } from './resume.mjs';
import { STORES } from '../../src/config/content.js';
import { SCENARIOS, mergeScenarios, remapSteps } from '../../src/scenarios.js';
import { SWITCH_SQL } from '../../src/stop.js';
import { RICH_MENUS } from '../../src/config/richmenus.js';

export function buildCutover(data, r, { until, from = until, idMap = {}, menus = {}, scenarios = [], now, first = null }) {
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
    const points = resumePoints(data.rooms?.[c.id] || [], until, from);
    if (!points.length) continue;
    const user_id = lineIdOf(c.profile_url) || idMap[c.id];
    if (!user_id) { noId++; continue; }
    for (const p of points) {
      const k = `${user_id} ${p.scenario}`;
      // 0 はまだ始まっていない人。編集で先頭に足した通も送るので、位置を直さない
      if (!seen.has(k)) { seen.add(k); held.push({ user_id, ...p, step: p.step && moved[p.scenario][p.step] }); }
    }
  }
  // 1人ずつ確かめる人。再開位置は「送ったシナリオの通」から決めるので、ボタンや申込みのあと、1 通目がまだの人は分からない（21 番は、店舗のボタンを押した日の 18:00 に始まる）。
  // そのため、止め始めた日の前の日の 17:30（日本時間。前の日の 18:00 に送るはずだった分も見るため）からシナリオの通以外の動き（お客様から・ボタンへの答えなど）があった人、止め終わったあと（ちょうどを含む）に動きがあった人、履歴が 1 件も無い人（あいさつが届いていないおそれ）を、すべて出す
  const DAY = 86400e3, JST = 9 * 3600e3, day = Math.floor((from + JST) / DAY) * DAY - JST - 6.5 * 3600e3;
  // 一斉配信（同じものが 50 人以上に出ている）は「動き」に数えない。除いた数は画面に出す。ボタンへの答えは、同じ文が何人に出ていても除かない
  const same = (m) => String(m.message_template_id ?? m.content ?? ''), many = {};
  for (const c of data.contacts) for (const k of new Set((data.rooms?.[c.id] || []).filter((m) => timeOf(m) >= day && directionOf(m) !== 'in' && !STEP_OF.has(m.message_template_id) && !String(m.content || '').includes('回答ありがとう')).map(same))) many[k] = (many[k] || 0) + 1;
  const mass = Object.keys(many).filter((k) => k && many[k] >= 50);
  const late = data.contacts.filter((c) => c.is_follow).flatMap((c) => {
    const room = (data.rooms?.[c.id] || []).filter((m) => timeOf(m) >= until || (timeOf(m) >= day && !STEP_OF.has(m.message_template_id) && (directionOf(m) === 'in' || !mass.includes(same(m))))), first = (data.rooms?.[c.id] || []).every((m) => !(timeOf(m) != null && timeOf(m) < from));
    const none = !data.rooms?.[c.id]?.length;
    return room.length || none ? [{ id: c.id, user_id: lineIdOf(c.profile_url) || idMap[c.id] || null, displayName: c.displayName, 新しい友だち: first, 履歴なし: none, 止め始める前だけ: !none && room.every((m) => timeOf(m) < from), プロラインからの予定: held.filter((h) => h.user_id === (lineIdOf(c.profile_url) || idMap[c.id])).map((h) => h.scenario).join('、'), 届いた数: room.filter((m) => directionOf(m) === 'in').length }] : [];
  });
  const t = Number(until), ID = /^U[0-9a-f]{32}$/;
  for (const h of held) if (!ID.test(h.user_id) || !Object.hasOwn(SCENARIOS, h.scenario) || !Number.isSafeInteger(h.step) || !Number.isSafeInteger(h.next_at)) throw new Error('再開する人の ID・シナリオ・位置に、正しくない値があります。照合のファイルを確かめてください');
  const tagsOf = new Map();
  for (const [u, tag] of tags) tagsOf.set(u, (tagsOf.get(u) || new Set()).add(tag));
  // 1 回目の控え。2 回目（最後の差分）で、増えた・変わった人を見つけるのに使う
  const state = Object.fromEntries(users.map((u) => [u.user_id, JSON.stringify([u.blocked, u.store, u.member, [...(tagsOf.get(u.user_id) || [])].sort(), u.rich_menu, u.display_name ?? null, u.followed_at ?? null])]));
  // この回の番号。2 回目も 1 回目と同じ番号で入れる。切替で入れた行の updated_at・created_at は、すべてこの番号になる
  const run = first ? first.now : now;
  if (!Number.isSafeInteger(run)) throw new Error('切替の番号が正しくありません');
  const sql = (l) => (l.length ? `held(user_id,scenario,step,next_at) AS (VALUES\n${l.map((h) => `('${h.user_id}','${h.scenario}',${h.step},${h.next_at})`).join(',\n')})` : 'held(user_id,scenario,step,next_at) AS (SELECT NULL,NULL,NULL,NULL WHERE 0)');
  const HELD = sql(held);
  // CRM が先に動かした人（Webhook を変えたあとの友だち追加・ボタン・管理画面の操作。店舗・会員・メニュー・タグを変えると users.updated_at が変わる）。この人は書きかえず、保留も足さず、check-last.sql に出す
  const touched = (id) => `(EXISTS (SELECT 1 FROM users u WHERE u.user_id=${id} AND u.updated_at<>${run}) OR EXISTS (SELECT 1 FROM enrollments x WHERE x.user_id=${id} AND x.created_at<>${run}))`;
  // 書き込む SQL の先頭に置く。この回の印（flags の cutover）が無い・別の回のものなら、JSON のまちがいとしてエラーで止まる
  const guard = `SELECT json(CASE WHEN EXISTS (SELECT 1 FROM flags WHERE name='cutover' AND value='${run}') THEN '{}' ELSE 'この回の切替ではありません' END) AS 確認;\n`;
  const hold = `INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at)
WITH ${HELD}
SELECT h.user_id, h.scenario, h.step, h.next_at, 'held', ${run} FROM held h
WHERE EXISTS (SELECT 1 FROM users u WHERE u.user_id=h.user_id AND u.blocked=0)
  AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=h.user_id AND e.scenario=h.scenario)
  AND NOT ${touched('h.user_id')};\n`;
  // 予定の保留が、どうなったか。「入った」から「理由の分からないもの」までの合計が「保留の予定」になる。「理由の分からないもの」「位置がちがうもの」が 0 でなければ進まない
  const into = 'EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=h.user_id AND e.scenario=h.scenario AND e.created_at=' + run + ')', sendable = 'EXISTS (SELECT 1 FROM users u WHERE u.user_id=h.user_id AND u.blocked=0)';
  const counts = `EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop') AS 停止中,
  EXISTS (SELECT 1 FROM flags WHERE name='cutover' AND value='${run}') AS この回の印,
  ${held.length} AS 保留の予定,
  (SELECT COUNT(*) FROM held h WHERE ${into}) AS 入った,
  (SELECT COUNT(*) FROM held h WHERE NOT ${into} AND NOT ${sendable}) AS ブロック中か未登録,
  (SELECT COUNT(*) FROM held h WHERE NOT ${into} AND ${sendable} AND ${touched('h.user_id')}) AS CRMが先に動かした人の分,
  (SELECT COUNT(*) FROM held h WHERE NOT ${into} AND ${sendable} AND NOT ${touched('h.user_id')}) AS 理由の分からないもの,
  (SELECT COUNT(*) FROM held h WHERE NOT ${touched('h.user_id')} AND EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id=h.user_id AND e.scenario=h.scenario AND e.created_at=${run} AND e.status IN ('held','active') AND (e.step<>h.step OR e.next_at<>h.next_at))) AS 位置がちがうもの`;
  // 切り戻しの一覧の始めの位置。1 回目の保留を残した人もいるので、両方のうち手前の位置を使う（もれるより、余分に出る方に倒す）
  const start = new Map();
  for (const h of [...(first?.held || []), ...held]) { const k = `${h.user_id} ${h.scenario}`; if (!start.has(k) || start.get(k).step > h.step) start.set(k, h); }
  // 画面で編集したシナリオの通が、プロラインの何通目か（CRM で足した通・作ったシナリオは null）
  const allSteps = Object.entries(edited).flatMap(([id, s]) => s.steps.map((x, i) => [id, i, SCENARIOS[id] && x.base != null ? x.base + 1 : null]));
  const STEPS = `steps(scenario,step,pl) AS (VALUES ${allSteps.map((x) => `('${x[0]}',${x[1]},${x[2] ?? 'NULL'})`).join(',')})`;
  const files = {
    // 切り戻しのとき、プロラインを「稼働中」に戻す前に流す（読むだけ）。CRM が送った・送ったかもしれない分の一覧。
    // 送る前に位置を進めるので、始めの位置から今の位置までのうち「送信済み」の記録が無い通は、すべて「不明」（処理が途中で切れた・応答や記録が無かった）。
    // 通は番号で比べる。「編集されたシナリオ」が 0 でないときは、番号がずれているので、この一覧だけで決めない
    'tried.sql': `WITH RECURSIVE ${sql([...start.values()])},
${STEPS},
n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<200),
tried(user_id, 内容, 結果) AS (
SELECT user_id, detail, '送信済み' FROM events WHERE kind='sent' AND at>=${run} AND detail LIKE '%#%'
UNION SELECT e.user_id, e.scenario||'#'||n.i, '不明' FROM enrollments e LEFT JOIN held h ON h.user_id=e.user_id AND h.scenario=e.scenario AND e.created_at=${run}
  JOIN n ON n.i>COALESCE(h.step,0) AND n.i<=e.step
  WHERE e.created_at>=${run} AND NOT EXISTS (SELECT 1 FROM events v WHERE v.user_id=e.user_id AND v.kind='sent' AND v.detail=e.scenario||'#'||n.i AND v.at>=e.created_at
    AND NOT EXISTS (SELECT 1 FROM enrollments x WHERE x.user_id=e.user_id AND x.scenario=e.scenario AND x.id>e.id AND x.created_at<=v.at))
UNION SELECT user_id, detail, '不明' FROM events WHERE kind='error' AND at>=${run} AND detail LIKE '%#%:%'
UNION SELECT user_id, 'ルール'||substr(detail,1,instr(detail||' ',' ')-1), '要確認' FROM events WHERE kind='rule' AND at>=${run}
UNION SELECT r.user_id, '一斉配信 '||r.broadcast_id, '不明' FROM broadcast_recipients r JOIN broadcasts b ON b.id=r.broadcast_id WHERE r.status IN (1,3) AND b.updated_at>=${run})
SELECT s.編集されたシナリオ, t.*, (SELECT CASE WHEN p.pl IS NULL THEN 'プロラインに無い通' WHEN p.pl<>p.step+1 THEN 'プロラインでは'||p.pl||'通目' ELSE '' END FROM steps p WHERE t.内容=p.scenario||'#'||(p.step+1) OR t.内容 LIKE p.scenario||'#'||(p.step+1)||':%') AS プロラインの通 FROM (SELECT COUNT(*) AS 編集されたシナリオ FROM scenarios WHERE updated_at>=${run}) s LEFT JOIN tried t ON 1 ORDER BY t.結果, t.user_id;\n`,
    // 切り戻しのとき、プロラインを「稼働中」に戻す前に流す（読むだけ）。CRM だけが受けた動き（友だち追加・メッセージ・ボタン・始まったシナリオ）と、CRM からの返信を、人ごとに時刻の順で並べる。プロラインは、この人たちの動きを知らない
    'moved.sql': `SELECT x.user_id, u.display_name AS 名前, x.理由, x.内容, x.at FROM (
SELECT user_id, CASE kind WHEN 'enroll' THEN '始まったシナリオ' WHEN 'follow' THEN '友だち追加' WHEN 'refollow' THEN 'ブロック解除' ELSE 'ブロック' END AS 理由, detail AS 内容, at FROM events WHERE kind IN ('follow','refollow','unfollow','enroll') AND at>=${run}
UNION ALL SELECT user_id, CASE kind WHEN 'postback' THEN 'ボタン' ELSE 'メッセージ' END, COALESCE(body,kind), at FROM messages WHERE direction='in' AND source='chat' AND at>=${run}
UNION ALL SELECT user_id, CASE source WHEN 'reply' THEN 'CRMの自動返信' ELSE 'スタッフの返信' END, COALESCE(body,kind), at FROM messages WHERE direction='out' AND source IN ('chat','reply') AND at>=${run}
UNION ALL SELECT user_id, '残っている予約返信（atは送る予定）', COALESCE(text,''), send_at FROM scheduled_messages WHERE status='waiting') x
LEFT JOIN users u ON u.user_id=x.user_id ORDER BY x.user_id, x.at;\n`,
    // 切り戻しで、プロラインを「稼働中」に戻す前に、1 人ずつ直すための一覧（読むだけ）。CRM の今の位置（enrollments）を、そのまま出す。
    // シナリオの名前は組み込みのものだけを使う（画面で付けた名前に ; や SQL の言葉があると、d1-check.mjs が止めるため）。送り終えて同じ番号へ進む行が 2 つあれば、早い方だけを続きにする
    // 出るのは、朝に入れたあとに CRM で動きがあった人だけ（送った・止めた・始まった・店舗やタグが変わった・ブロックした）。同じ人の同じ番号は、いちばん新しい行だけを見る
    'state.sql': `WITH ${HELD},
${STEPS},
sc(id,name,n,next,off) AS (VALUES ${Object.entries(edited).map(([id, s]) => `('${id}','${SCENARIOS[id]?.name.replaceAll("'", "''") || '作ったシナリオ'}',${s.steps.length},${s.next ? `'${s.next}'` : 'NULL'},${s.enabled ? 0 : 1})`).join(',')}),
stops(a,b) AS (VALUES ${Object.entries(STOPS).flatMap(([a, l]) => l.map((b) => `('${a}','${b}')`)).join(',')}),
joins(id,store,tag,menu) AS (VALUES ${Object.entries(STORES).map(([k, s]) => `('${s.done}','${k}','${s.tag}','${s.menu}')`).join(',')}),
e AS (SELECT a.id, a.user_id, a.scenario, a.step, a.next_at, a.status, a.created_at, EXISTS (SELECT 1 FROM held h WHERE h.user_id=a.user_id AND h.scenario=a.scenario AND h.step=a.step AND a.created_at=${run} AND a.status IN ('held','active')) AS same
  FROM enrollments a WHERE a.created_at>=${run} AND NOT EXISTS (SELECT 1 FROM enrollments b WHERE b.user_id=a.user_id AND b.scenario=a.scenario AND b.id>a.id)
  UNION ALL SELECT 0, h.user_id, h.scenario, h.step, h.next_at, 'proline', ${run}, 1 FROM held h WHERE NOT EXISTS (SELECT 1 FROM enrollments b WHERE b.user_id=h.user_id AND b.scenario=h.scenario AND b.created_at>=${run})),
x AS (SELECT p.user_id, p.display_name, p.blocked, p.store, p.member, p.rich_menu, e.scenario, e.step, e.status, e.next_at, e.same, sc.name, sc.n, sc.next, steps.pl, was.pl AS waspl,
    CASE WHEN sc.off=1 OR (e.step>=sc.n AND nx.off=1) THEN 1 ELSE 0 END AS off, nx.id IS NOT NULL AND nx.name='作ったシナリオ' AS nextown,
    (SELECT f.scenario FROM e f JOIN joins j ON j.id=f.scenario WHERE f.user_id=p.user_id AND f.step=0 AND f.status IN ('held','active') LIMIT 1) AS joining,
    (SELECT COUNT(*) FROM e f JOIN joins j ON j.id=f.scenario WHERE f.user_id=p.user_id AND f.step=0 AND f.status IN ('held','active')) AS joincount,
    CASE WHEN p.blocked=1 THEN 'ブロック中' WHEN e.id IS NULL THEN 'シナリオなし' WHEN e.status='proline' THEN CASE WHEN (p.member=1 AND e.scenario IN ('1','4','26','25','33','53','30')) OR EXISTS (SELECT 1 FROM e f JOIN stops t ON t.a=f.scenario AND t.b=e.scenario WHERE f.user_id=p.user_id AND f.status<>'proline' AND f.created_at<>${run}) THEN '外す' ELSE 'プロラインにだけ残る' END WHEN e.status NOT IN ('held','active') THEN '外す' WHEN e.same OR e.status='held' THEN 'そのまま'
      WHEN e.step>=sc.n AND (sc.next IS NULL OR EXISTS (SELECT 1 FROM e f WHERE f.user_id=p.user_id AND f.scenario=sc.next AND f.status IN ('held','active'))
        OR EXISTS (SELECT 1 FROM e f JOIN sc g ON g.id=f.scenario WHERE f.user_id=p.user_id AND f.status IN ('held','active') AND f.step>=g.n AND g.next=sc.next AND (f.next_at<e.next_at OR (f.next_at=e.next_at AND f.id<e.id)))) THEN '外す' ELSE '外して続きから' END AS act,
    e.status IN ('held','active') AND e.step>0 AND e.same=0 AND NOT EXISTS (SELECT 1 FROM held h WHERE h.user_id=e.user_id AND h.scenario=e.scenario AND h.step>=e.step AND e.created_at=${run})
      AND NOT EXISTS (SELECT 1 FROM events v WHERE v.user_id=e.user_id AND v.kind='sent' AND v.detail=e.scenario||'#'||e.step AND v.at>=e.created_at) AS unsure
  FROM users p LEFT JOIN e ON e.user_id=p.user_id LEFT JOIN sc ON sc.id=e.scenario LEFT JOIN steps ON steps.scenario=e.scenario AND steps.step=e.step LEFT JOIN steps was ON was.scenario=e.scenario AND was.step=e.step-1 LEFT JOIN sc nx ON nx.id=sc.next
  WHERE ${touched('p.user_id')} OR EXISTS (SELECT 1 FROM e f WHERE f.user_id=p.user_id AND f.same=0))
SELECT x.user_id, x.display_name AS 名前, x.act AS 理由,
  COALESCE(x.scenario||'番 '||COALESCE(x.name,'')||CASE WHEN x.act='プロラインにだけ残る' THEN ' を外すか決める' WHEN x.act<>'外して続きから' THEN '' WHEN x.off=1 THEN ' を外す。続きは管理画面で止めているので、始めるかを決める' WHEN x.step>=x.n AND x.nextown=1 THEN ' を外す。続きはCRMで作ったシナリオなので、1人ずつ決める' WHEN x.step>=x.n THEN ' を外して、'||x.next||'番を最初から' WHEN x.pl IS NULL THEN ' を外す。続きはプロラインに無い通なので、1人ずつ決める' ELSE ' を外して、'||x.pl||'通目から' END,'店舗とタグ・メニューだけ合わせる') AS プロラインですること,
  CASE WHEN x.unsure=1 AND x.act='外して続きから' THEN x.scenario||'番の'||x.step||'通目'||CASE WHEN x.waspl IS NULL THEN '（プロラインに無い通）' WHEN x.waspl<>x.step THEN '（プロラインでは'||x.waspl||'通目）' ELSE '' END||'が届いたか確かめる' ELSE '' END AS 先に確かめること,
  CASE WHEN x.act='外して続きから' THEN strftime('%Y-%m-%d %H:%M',x.next_at/1000,'unixepoch','+9 hours') ELSE '' END AS CRMでの次の予定,
  CASE WHEN x.joincount>1 THEN '入会した店舗を確かめる' ELSE CASE COALESCE((SELECT j.store FROM joins j WHERE j.id=x.joining),x.store) ${Object.entries(STORES).map(([k, s]) => `WHEN '${k}' THEN '${s.tag}'`).join(' ')} ELSE '店舗なし' END END AS 店舗, CASE WHEN x.joining IS NOT NULL THEN '入会の処理待ち（今のタグには合わせない）' ELSE COALESCE((SELECT group_concat(t.tag,'、') FROM user_tags t WHERE t.user_id=x.user_id),'') END AS 合わせるタグ, CASE WHEN x.joincount>1 THEN '入会した店舗を確かめる' ELSE COALESCE((SELECT j.menu FROM joins j WHERE j.id=x.joining),x.rich_menu) END AS 合わせるメニュー
FROM x ORDER BY x.user_id, CASE x.act WHEN '外す' THEN 0 WHEN 'プロラインにだけ残る' THEN 1 ELSE 2 END, x.scenario;\n`,
    // 切り戻し用。管理画面の「配信をすべて止める」と同じ（src/stop.js）。位置・宛先・予約時刻は変えない
    'stop.sql': SWITCH_SQL.replace('?', "'stop'") + ';\n',
  };
  const base = { users, held, late, mass: mass.map((k) => many[k]), noId, state, run, off: Object.keys(edited).filter((id) => !edited[id].enabled) };
  if (users.some((u) => !ID.test(u.user_id))) throw new Error('友だちの ID に、正しくない値があります');
  if (first) {
    // 最後の差分。1 回目のあとに増えた人・変わった人（あとから LINE の ID と結び付いた人を含む）を直し、保留は 2 回目の内容で入れ直す
    const more = users.filter((u) => state[u.user_id] !== first.state[u.user_id]), gone = Object.keys(first.state).filter((id) => !state[id]);
    if (gone.some((id) => !ID.test(id))) throw new Error('友だちの ID に、正しくない値があります');
    const str = (v) => (v == null ? 'NULL' : `'${String(v).replaceAll("'", "''")}'`);
    const look = [...new Set([...more.map((u) => u.user_id), ...first.held.map((h) => h.user_id), ...held.map((h) => h.user_id)])].filter((id) => state[id]);
    const people = [...look.map((id) => `('${id}',0)`), ...gone.map((id) => `('${id}',1)`)];
    const list = (from, where) => `(SELECT group_concat(e.scenario||'の'||e.step||'通目まで','、') FROM ${from} e WHERE e.user_id=p.user_id${where})`;
    const done = `EXISTS (SELECT 1 FROM flags WHERE name='cutover_done' AND value='${now}')`;
    // check-last.sql に出た人の、書き出しから決めた店舗・メンバー・タグ（SQL に入れると長くなるので、別のファイルにして d1-check.mjs が並べる）
    const plan = Object.fromEntries(users.filter((u) => look.includes(u.user_id)).map((u) => [u.user_id, {
      店舗とタグ: [u.store || '店舗なし', u.member ? 'メンバー' : '見込み客', ...[...(tagsOf.get(u.user_id) || [])].sort()].join('、'),
      ほか: [u.display_name ?? '', Number.isSafeInteger(u.followed_at) ? new Date(u.followed_at + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '', u.rich_menu ?? '', u.blocked ? 'ブロック' : ''].join(' / '),
    }]));
    return { ...base, more, gone, plan, files: {
      'last-users.sql': [
        guard,
        // 流せるのは、最後の差分のうち最初に流した 1 つだけ（同じファイルは何度でもよい）。配信を始めたあとも止める
        `INSERT OR IGNORE INTO flags (name,value) VALUES ('cutover_last','${now}');\n`,
        `SELECT json(CASE WHEN EXISTS (SELECT 1 FROM flags WHERE name='cutover_last' AND value='${now}') AND NOT EXISTS (SELECT 1 FROM enrollments WHERE status='active' AND created_at=${run}) THEN '{}' ELSE '別の最後の差分を流したか、もう始めています' END) AS 確認;\n`,
        ...more.flatMap((u) => [...toSql({ users: [u], tags: [], messages: [] }, run)]),
        ...more.flatMap((u) => { const id = `'${u.user_id}'`, mine = `NOT ${touched(id)}`; return [
          ...JSON.parse(first.state[u.user_id] || '[0,0,0,[]]')[3].filter((x) => !tagsOf.get(u.user_id)?.has(x)).map((x) => `DELETE FROM user_tags WHERE user_id=${id} AND tag=${str(x)} AND ${mine};\n`),
          ...[...(tagsOf.get(u.user_id) || [])].map((x) => `INSERT OR IGNORE INTO user_tags (user_id,tag) SELECT ${id},${str(x)} WHERE ${mine};\n`),
          `UPDATE users SET blocked=${Number(u.blocked)}, store=${str(u.store)}, member=${Number(u.member)}, rich_menu=${str(u.rich_menu)}, display_name=COALESCE(${str(u.display_name)},display_name), followed_at=COALESCE(${Number.isSafeInteger(u.followed_at) ? u.followed_at : 'NULL'},followed_at) WHERE user_id=${id} AND ${mine};\n`,
        ]; }),
        // 保留を 2 回目の内容にする（手で止めたものは戻らない）。足す → 位置を直す → 要らないものを消す、の順。途中で止まっても、前の保留が残っているので、続きが消えない
        hold,
        `UPDATE enrollments SET step=h.step, next_at=h.next_at FROM (WITH ${HELD} SELECT * FROM held) h WHERE h.user_id=enrollments.user_id AND h.scenario=enrollments.scenario AND enrollments.status='held' AND enrollments.created_at=${run} AND (enrollments.step<>h.step OR enrollments.next_at<>h.next_at) AND NOT ${touched('enrollments.user_id')};\n`,
        `DELETE FROM enrollments WHERE status='held' AND created_at=${run} AND NOT ${touched('enrollments.user_id')} AND (EXISTS (SELECT 1 FROM users b WHERE b.user_id=enrollments.user_id AND b.blocked=1) OR (user_id,scenario) NOT IN (WITH ${HELD} SELECT user_id, scenario FROM held WHERE user_id IS NOT NULL));\n`,
        `INSERT OR REPLACE INTO flags (name,value) VALUES ('cutover_done','${now}');\n`,
      ].join(''),
      // 1 人ずつ決める人（読むだけ）
      'check-last.sql': people.length ? `WITH ${HELD},
p(user_id,gone) AS (VALUES
${people.join(',\n')})
SELECT p.user_id, CASE p.gone WHEN 1 THEN '2回目の書き出しにいない' ELSE 'CRMが先に動かした' END AS 理由,
  ${list('enrollments', " AND e.status='held'")} AS 今の保留, ${list('enrollments', " AND e.status='active'")} AS CRMで進行中,
  ${list('held', '')} AS プロラインの続き,
  (SELECT COALESCE(u.store,'店舗なし')||'、'||CASE u.member WHEN 1 THEN 'メンバー' ELSE '見込み客' END||COALESCE('、'||(SELECT group_concat(t.tag,'、') FROM user_tags t WHERE t.user_id=u.user_id),'') FROM users u WHERE u.user_id=p.user_id) AS 今の店舗とタグ,
  (SELECT COALESCE(u.display_name,'')||' / '||COALESCE(strftime('%Y-%m-%d %H:%M',u.followed_at/1000,'unixepoch','+9 hours'),'')||' / '||COALESCE(u.rich_menu,'')||' / '||CASE u.blocked WHEN 1 THEN 'ブロック' ELSE '' END FROM users u WHERE u.user_id=p.user_id) AS 今の名前と追加日時とメニュー
FROM p WHERE p.gone=1 OR ${touched('p.user_id')};\n` : '-- 確かめる人はいません\n',
      // 4-start.sql のあと、「配信を再開する」の前に流す確認（読むだけ）。停止中 1、この回の印 1、最後の差分 1、同じシナリオの重複 0、理由の分からないもの 0、位置がちがうもの 0、残った保留 0 でなければ再開しない
      'check-start.sql': `WITH ${HELD}
SELECT ${counts},
  ${done} AS 最後の差分,
  (SELECT COUNT(*) FROM (SELECT 1 FROM enrollments WHERE status IN ('held','active') GROUP BY user_id, scenario HAVING COUNT(*)>1)) AS 同じシナリオの重複,
  (SELECT COUNT(*) FROM enrollments WHERE status='held') AS 残った保留,
  (SELECT COUNT(*) FROM enrollments WHERE status='active' AND created_at=${run}) AS 始まる,
  (SELECT COUNT(*) FROM enrollments WHERE status='cancelled' AND created_at=${run}) AS 手で止めた,
  (SELECT group_concat(scenario||'番 '||n||'件','、') FROM (SELECT scenario, COUNT(*) AS n FROM enrollments WHERE status='cancelled' AND created_at>=${run} GROUP BY scenario ORDER BY scenario)) AS 止めたシナリオの内訳,
  (SELECT COUNT(*) FROM enrollments WHERE status='active' AND created_at<>${run}) AS CRMで始まったもの;\n`,
      // この回に入れた人だけを始める。last-users.sql が最後まで終わっていなければ、エラーで止まる
      '4-start.sql': `${guard}SELECT json(CASE WHEN ${done} THEN '{}' ELSE '最後の差分を流していません' END) AS 確認;\nUPDATE enrollments SET status='active' WHERE status='held' AND created_at=${run};\n`,
      ...files,
    } };
  }
  return { ...base, files: {
    // テスト用のデータを消す。最初に、この回の印を付ける。別の回の印がすでにあれば、何も消さずにエラーで止まる
    '1-clear-test.sql': [
      `INSERT OR IGNORE INTO flags (name,value) VALUES ('cutover','${run}');`,
      guard.trim(),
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
    '2-users.sql': [guard, ...toSql({ users, tags, messages: [] }, run)].join(''),
    '3-held.sql': guard + hold,
    // 3-held.sql のあとに流す確認（読むだけ）。停止中 1、この回の印 1、理由の分からないもの 0、前からの続き 0 でなければ、先へ進まない
    'check.sql': `WITH ${HELD}
SELECT ${counts},
  (SELECT COUNT(*) FROM enrollments WHERE status IN ('active','held') AND created_at<>${run}) AS 前からの続き;\n`,
    ...files,
  } };
}
