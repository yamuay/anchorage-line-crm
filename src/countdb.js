// D1の問い合わせ回数を数える。無料プランは1回の処理で50回まで（batch は1回と数える）
class Stmt {
  constructor(owner, raw) { this.owner = owner; this.raw = raw; }
  bind(...a) { return new Stmt(this.owner, this.raw.bind(...a)); }
  first(...a) { this.owner.count++; return this.raw.first(...a); }
  all() { this.owner.count++; return this.raw.all(); }
  run() { this.owner.count++; return this.raw.run(); }
}
export class CountDb {
  constructor(db) { this.db = db; this.count = 0; }
  prepare(sql) { return new Stmt(this, this.db.prepare(sql)); }
  batch(list) { if (!list.length) return []; this.count++; return this.db.batch(list.map((s) => s.raw)); }
}
