// 配信をまとめて止めるスイッチ（切り戻し用。docs/webhook-failover.md）。flags の delivery が 'stop' の間は、
// シナリオ・一斉配信・ルールの自動メッセージを送らない。位置・宛先・予約時刻は変えないので、そのまま再開できる。
// 確かめてから送るまでの間に止めても漏れないよう、「これから送る」と書く SQL 自体の条件に入れる（STEP-016 A1 指摘1・3）
// 自動返信、スタッフの返信と1人あての予約送信、新着通知は止めない
export const RUNNING = "NOT EXISTS (SELECT 1 FROM flags WHERE name='delivery' AND value='stop')";

export const isStopped = async (db) => (await db.prepare("SELECT value FROM flags WHERE name='delivery'").first())?.value === 'stop';
export const SWITCH_SQL = "INSERT INTO flags (name,value) VALUES ('delivery',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value";
export async function setDelivery(db, stop) { await db.prepare(SWITCH_SQL).bind(stop ? 'stop' : 'go').run(); }

// 止めたあとに確かめる数。moving は「送ると決めたが、結果をまだ書いていない」もの（止める直前に始まった分）
export const stopStatus = (db) => db.prepare(`SELECT NOT ${RUNNING} AS stopped,
  (SELECT COUNT(*) FROM enrollments WHERE status='active') AS waiting,
  (SELECT COUNT(*) FROM enrollments WHERE status='held') AS held,
  (SELECT COUNT(*) FROM broadcasts WHERE status IN ('sending','scheduled')) AS broadcasts,
  (SELECT COUNT(*) FROM broadcast_recipients WHERE status=1) AS moving,
  (SELECT COUNT(*) FROM scheduled_messages WHERE status='waiting') AS replies`).first();
