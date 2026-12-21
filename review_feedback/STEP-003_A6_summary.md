# STEP-003-A6 Codex レビューの要約（公開用）

- 対象: `83b8787..875aa7d`（A5 のあとの修正）、パッチの SHA-256 `2a9b5649dfe67b0c91dc0cef9bc5be45a9eccb1eab7e6a83cac3849994e13abc`（Codex が 1 行目で同じ値を出し、`git diff --binary` とバイト単位で一致を確かめた）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`b76d92a`、gpt-6.2-sol・medium・read-only）、終了コード 0（6/10）。実行前に `test-launchers.ps1` ALL PASS
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\STEP-003_A6\`。result.md の SHA-256 `7f70394884b0e62398388d7add9b5b5f4ecdad97e24b5b18c1b72d0210b4a63b`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **PASS**（P0・P1 なし、P2 2 件）。A5: P1 と P2（A4 #1 のテスト）は RESOLVED、P2（A3 #3 返す書き込みの失敗）は ACCEPTED。ブランチのテスト 101 件を Codex がメモリの上で実行し PASS

| # | 重さ | 場所 | 指摘 | 対応（このコミット。**レビューしていない**） |
|---|---|---|---|---|
| 1 | P2 | `src/staff.js`・`src/admin.js` | 枠を取ったあと、スタッフの照合で D1 が失敗すると、503 にならずエラーが外へ出る | 照合のエラーも `{ unavailable: true }`（503）にした。枠は finally で返すまま。`handleAdmin` で 503 と Retry-After 60 を確かめるテストを足した |
| 2 | P2 | `test/step.test.js`・`migrations/0011_login_limit.sql` | テストの題 2 つと migration のコメントが、古い「D1 が落ちたら通す」動きのまま | 題を「確かめずに断る」に直し、migration のコメントを「表が無いと 503 になる」に直した |

- **この PASS は `875aa7d` に対するもの。** そのあとの Claude の上の 2 件の修正は、Codex のレビューを通していない。
- D1 障害中にログインを止める方針: Ryota 2026-12-21 決定カードで「障害中はログインを止める」を選択（実装済みのとおり）。
- テスト: `node --test "test/*.test.js"` 101 件 PASS（Node 22、クラウド）。本番の D1・LINE での確認は NOT RUN
