# OPS-002-A1 Codex レビューの要約（公開用）

- PR 22（ベース `ops-001-review-harness`）。対象: `fc70162..9aec9ab`、パッチの SHA-256 `37b5ac9dd9683cf277c4cea88900db615811629c09f78c66c2a0e387309856f2`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`fc70162`、gpt-6.2-sol・medium・read-only）、終了コード 0（1/10）。実行前に `test-launchers.ps1` ALL PASS
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\OPS-002_A1\`。result.md の SHA-256 `dd76c972373e0940a4aeba44216ac98ab9d6df850184b60df4862ee06b034fd2`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **FAIL**（P1 3 件、P2 1 件）。`claude_merges_prs` の既定が false、squash などを止めること、本番への反映などが許可に入っていないことは PASS

| # | 重さ | 場所 | 指摘 | 対応（このコミット。A2 でレビューする） |
|---|---|---|---|---|
| 1 | P1 | `.claude/hooks/guard.py` | マージ先のリポジトリを確かめていない。API の形で `--hostname`・`-H`・`--jq` などの余分なオプションや `-F` を通してしまう | 設定 `merge_repo`（このリポジトリ）を足し、2 つの形を**トークンの並びそのまま**で比べるようにした。順番・書き方・オプションが 1 つでも違えば止める。テスト 30 件 |
| 2 | P1 | `.claude/settings.json`・`guard.py` | `gh pr merge` を allow にしたので、guard が途中でエラーになると（fail open）止まらない | `gh pr merge` を allow から外した（PC では毎回たずねられる）。guard の中のエラーでも、マージらしい操作（`merge` と `gh`／`api.github.com`）は止める側に倒す。テスト 2 件 |
| 3 | P1 | `docs/MERGE_PROCEDURE.md` | 「PASS のあとが文書だけならマージ可」の例外で、`CLAUDE.md` など規則の変更がレビューなしで入りうる | 例外をやめた。先頭の SHA そのものへの PASS だけ。レビューの記録に PR・ベース・SHA を書いて照らし合わせる |
| 4 | P2 | `README.md`・`AGENTS.md`・`team-cycle.md` | 「権限を広げる PR は持ち主の確認」の書き方がそろっていない | 同じ文を `CLAUDE.md`・`AGENTS.md`・`README.md`・`team-cycle.md`・`MERGE_PROCEDURE.md` に入れた。確認はマージする SHA を示して取る |
