# OPS-001-A1 Codex レビューの要約（公開用）

- 対象: PR #1 `origin/main...origin/ops-001-review-harness`（head 7a033f5）、パッチの SHA-256 `af3898ef6817719e48282026ee62681d4ffc60ac3ec6898b71d3e9f82c68d1d7`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、`scripts/run-codex-review.ps1`（gpt-6.2-sol・medium・read-only・ephemeral、ユーザー側 MCP 2 つを無効化）、終了コード 0
- 原文: PC の run_dir（`%TEMP%\anchorage-line-crm-codex-review\OPS-001_A1_…`）。result.md の SHA-256 `c2b272630c73d4e875418c471e0ba2a8bdaf415bf655d3be17634784bd7919a5`
- 判定: **FAIL**（P1 5 件、P2 2 件）
- 独立性の限界: プロンプトは Claude が書いた。読み取り専用でもディスク上のメモは読める。

| # | 重さ | 場所 | 指摘 | 対応 |
|---|---|---|---|---|
| 1 | P1 | `.claude/hooks/guard.py` | 文字列を見る柵なので、`npm test` などから動く子プロセスの git は見えない。`main` の保護が GitHub 側で決まっていない | 柵であることは設計どおり（README・CLAUDE.md に明記）。**GitHub の `main` のルールセット（PR 必須・force push 禁止）を持ち主が入れる**。Claude の側では設定を変えられない |
| 2 | P1 | `guard.py`・`settings.json` | 設定ファイルが無い・壊れているとき、codex・grok の制限が外れる。入力が壊れているときは通す | 設定が無くても codex・grok はランチャー専用のままにした（既定値に入れ、テストを追加）。壊れた入力で通す動きは、セッションを止めないための元の設計として残す |
| 3 | P1 | `.claude/settings.json` | `npx` を付けない `wrangler`、`npm run db:init` が ask に無い | ask に追加（wrangler deploy / d1 execute / secret / r2 object、npm run db:init、本番 LINE を触る scripts/*.mjs）。README の説明も直した |
| 4 | P1 | `scripts/run-codex-review.ps1`・`run-grok-critique.ps1` | プロジェクトの `.codex/config.toml` の MCP は止めていない。Grok 自身の道具は確かめていない | プロジェクトの `.codex/config.toml` の MCP も止めるようにした。Grok の道具の一覧はランチャーでは確かめられない（説明に明記済み）。要約しか渡さないので残す |
| 5 | P1 | `team-cycle.md`・`CLAUDE.md` | 公開リポジトリに Codex の出力の原文を入れる手順になっている | 原文は PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\` に置き、リポジトリには伏せた要約だけを入れる手順に変えた |
| 6 | P2 | ランチャー | リポジトリの中のフォルダを、確かめる前に作ってしまう | 確かめてから作る順番にした |
| 7 | P2 | `.github/workflows/ci.yml` | 文書だけの PR で CI が動かないのに、マージの手順は CI の成功を前提にしている。課金の説明が公開リポジトリに合っていない | `paths-ignore` を外し、説明を直した |

直したあとの変更は、まだレビューを通していない（OPS-001-A2 で確かめる）。
