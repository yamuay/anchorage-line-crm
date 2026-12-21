# OPS-001-A3 Codex レビューの要約（公開用）

- 対象: `7a033f5..cd13e2d`（A1 のあとの修正と、ランチャーの名前の一覧の修正）、パッチの SHA-256 `0ee592f984751d4472ec0986ffa88d5b3038e6e095c9f369594a811313ba9bb2`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（gpt-6.2-sol・medium・read-only）、終了コード 0。実行前に `test-launchers.ps1` 41 件 ALL PASS
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\OPS-001_A3\`。result.md の SHA-256 `d25ae2cbf8d63c73c045b8e31c8fedf84b2071dce89fc0a27847b391b591cfb5`
- 独立性の限界: プロンプトは Claude が書いた。読み取り専用でもディスク上のメモは読める（Codex OPS-001-A4 指摘3 で追記）。
- メモ: OPS-001-A2 はランチャーの不具合（名前の一覧が入れ子）で Codex を呼ぶ前に止まった（NOT RUN）。cd13e2d で直した
- 判定: **FAIL**（P1 1 件、P2 1 件）。A1 の 7 件のうち 6 件 RESOLVED、1 件 OPEN

| # | 重さ | 場所 | 指摘 | 対応 |
|---|---|---|---|---|
| A1-1 | P1 | GitHub の設定 | `main` を守るルールセット（PR 必須・force push 禁止）がまだ有効になっていない | **持ち主の作業**。有効にしたら Claude が確かめて記録する |
| 新 | P2 | `scripts/run-codex-review.ps1` | JSON の `disabled_user_mcp_servers` に、プロジェクトの設定の MCP も入る | 名前を `mcp_disable_overrides` に変えた |
