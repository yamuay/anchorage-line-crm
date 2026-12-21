# OPS-002-A2 Codex レビューの要約（公開用）

- PR 22（ベース `ops-001-review-harness`）。対象: `9aec9ab..ce85ed0`（A1 のあとの修正）、パッチの SHA-256 `0b69c0042feaefd069b72672d570d6fd8bb395ad88610050b477edc0509e578e`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`fc70162`、gpt-6.2-sol・medium・read-only）、終了コード 0（2/10）。実行前に `test-launchers.ps1` ALL PASS
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\OPS-002_A2\`。result.md の SHA-256 `eedd55bb6d948dc8ef21ac099bd0cade7924d96aef97c8f8f9bf8d4e1f032b39`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。テストは読み取り専用で一時フォルダを作れず NOT RUN。
- 判定: **FAIL**（P1 3 件、P2 1 件）。A1: #3（先頭の SHA への PASS だけ）と #4（持ち主の確認の文）は RESOLVED、#1・#2 は OPEN

| # | 重さ | 場所 | 指摘 | 対応（このコミット。A3 でレビューする） |
|---|---|---|---|---|
| 1 | P1 | `.claude/hooks/guard.py` | API の形でホストが固定されていない（`GH_HOST` で別のホストに向けられる） | 2 つの形とも github.com を書く形にした（`--repo github.com/<リポジトリ>`、`gh api --hostname github.com`）。ほかのホスト・ホストなしは止める |
| 2 | P1 | `.claude/hooks/guard.py` | `xargs`・ラッパー・`env` の前置きなどで、確かめたあとに引数が変わりうる | マージは、**ツールが受け取ったコマンドの文字列全体**が決まった 1 行と同じときだけ通すようにした。ラッパー・前置き・パイプ・連結・`xargs`・サブシェル・引用符・余分な空白は止める。テスト 14 件 |
| 3 | P1 | `.claude/hooks/guard.py` | JSON が読めないとき・形が違うときに素通りする。エラーのときの判定が `merge` と `gh` の両方を要る | 読み込みも含めて 1 か所で確かめ、読めない・形が違う要求でも `merge` を含めば止める。シェルの確認中のエラーは、`merge` を含めば（`gh` が無くても）止める。テスト 5 件 |
| 4 | P2 | `progress.md` | settings の変更の記録がまちがっている（deny から allow へ、と書いていた） | deny から外し、allow にも入れていない、と直した |

- Codex の勧めた「マージ用の信頼済みランチャー」は作らなかった。コマンド全体を 1 行と照らし合わせるので、ラッパーや追加の引数が入る余地がなく、同じ効果があると考えた（Claude の判断。A3 で見てもらう）。guard は柵で、本当の境界は GitHub の `main` のルールセットとトークンの権限であることを手順書に書いた。
