# OPS-002-A5 Codex レビューの要約（公開用）

- PR 22（レビューの時のベース `ops-001-review-harness`。PR 1 のマージのあと `main` に変えてマージ）。対象: `3668b1c..f5a92bc`（A4 のあとの修正）、パッチの SHA-256 `370e16f804cd199b17879e887da106082cac5e65073a13ea8bbe1096bea756a3`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`fc70162`、gpt-6.2-sol・medium・read-only）、終了コード 0（5/10）。`f5a92bc` の `test_guard.py` は PC（Windows、Python 3.12.10）で ALL PASS（PASS 541 行・FAIL 0 行）
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\OPS-002_A5\`。result.md の SHA-256 `bf4188c92f46f4fee9442b807dfd26a960ddb5ea3c386af77c91c0c9993b5829`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **PASS**（`f5a92bc` に対して。P0・P1 なし、P2 2 件）。A4 #1・#2、A3 #2、A2 #3、A1 #2 は RESOLVED。A3 #1・#3 は ACCEPTED（持ち主の決定）
- マージ: Ryota 2026-12-21 決定カード「PR 1 と PR 22（f5a92bc）を私がマージしてよいですか？」で「マージしてよい」を選択。Claude が `f5a92bc` を指定してマージ（マージコミット `e5740d6`）

| # | 重さ | 場所 | 指摘 | 対応（別の PR。レビューは次の往復で） |
|---|---|---|---|---|
| 1 | P2 | `guard.py` の `block()` | stderr への書き込みに失敗すると exit 2 に届かない | 書き込みを「できれば出す」扱いにし、書き込みで通常の例外（Exception）が出ても `SystemExit(2)` を出す（KeyboardInterrupt などの BaseException や、終了時の flush の失敗は範囲の外。OPS-002-A6 で書き足した）。stderr を閉じて確かめるテストを足した（直す前の guard は、この条件で exit 0 になることを確かめた） |
| 2 | P2 | `guard.py` の説明文 | 「内部エラーはすべて exit 0」のままで、今の動きと合わない | 3 つの場合（読み込み失敗は止める、merge を含む要求のエラーは止める、ほかは通す）と `onFailure` を書いた |
