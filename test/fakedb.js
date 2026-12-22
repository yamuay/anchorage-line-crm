// テスト用：node:sqlite で D1 互換の最小実装
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const f of ['0001_init.sql', '0002_messages.sql', '0003_notify.sql', '0004_import.sql', '0005_broadcast.sql', '0006_step.sql', '0007_staff_friend.sql', '0008_scenarios.sql', '0009_rules.sql', '0010_inflow.sql', '0011_login_limit.sql', '0012_reply_media.sql']) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
  });
  return { prepare: (sql) => stmt(sql), batch: async (l) => { const r = []; for (const s of l) r.push(await s.run()); return r; }, raw: db };
}
