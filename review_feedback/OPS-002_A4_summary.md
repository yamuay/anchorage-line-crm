# OPS-002-A4 Codex レビューの要約（公開用）

- PR 22（ベース `ops-001-review-harness`）。対象: `9c9306d..3668b1c`（A3 のあとの修正と持ち主の決定の記録）、パッチの SHA-256 `b6bd994f0d96f67dee92192b8e499b7e71ded59e4b67ae37b1d7f018d48cf450`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`fc70162`、gpt-6.2-sol・medium・read-only）、終了コード 0（4/10）。`3668b1c` の `test_guard.py` は PC（Windows、Python 3.12.10）で ALL PASS（PASS 536 行・FAIL 0 行）
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\OPS-002_A4\`。result.md の SHA-256 `03889be779e0e0e6cfac9c55fb2627c0009143b631ca81033e9a99e41bb95f6c`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **FAIL**（P1 1 件、P2 1 件）。A3 #1・#3 は ACCEPTED（持ち主の決定）、A3 #4・#5 は RESOLVED。A3 #2・A2 #3・A1 #2 は、下の 2 件と同じ箇所のため OPEN

| # | 重さ | 場所 | 指摘 | 対応（このコミット。A5 でレビューする） |
|---|---|---|---|---|
| 1 | P1 | `guard.py` の `main()` | stdin の読み込みそのものが例外を出すと、止めずに終了コード 0 で終わる（`onFailure` も効かない） | 読み込みを別の try にし、失敗したら必ず止める（exit 2）。読めないバイト列で確かめるテストを足した |
| 2 | P2 | `guard.py` の `main()` | `tool_name` が無いと既定値 `""` で通る。`tool_input` が無い・`[]` でも `or {}` で通る | `isinstance(data.get("tool_name"), str)` と `isinstance(data.get("tool_input"), dict)` で値そのものを確かめる。テスト 4 件 |
