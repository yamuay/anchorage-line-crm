# STEP-003-A8 Codex レビューの要約（公開用）

- PR 24。対象: `907af6a..8092c86`（A7 の P2 の手引きの修正と A7 の要約）、パッチの SHA-256 `bc7a5544636cc15dc9b4f2967cc3b6255d388215f100a63bed699452350caef2`（Codex が同じ値を出し、変わったファイルが 2 つだけなことも確かめた）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`8092c86` の worktree、`scripts/` は `main` と同じ。gpt-6.2-sol・medium・read-only）、終了コード 0（8/10）。`8092c86` で `npm ci`・`npm test` を PC（Windows）で回し 101 件 PASS（Claude 側が回した結果。Codex の原文のラベルは ASSUMED。Codex は読み取り専用で実行できない）。`test-launchers.ps1` ALL PASS
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\STEP-003_A8\`。result の SHA-256 `e4be17980922fae3110c6ee336acb8487d367b8f133cf305c02e840de6fa7299`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **PASS**（`8092c86` に対して。P0・P1 なし、P2 3 件）。A7 の P2 は RESOLVED。下の 3 件は、Codex の原文ではいずれも VERIFIED（コードを読んで確かめた）
- マージ: Claude が `8092c86` を指定してマージ（マージコミット `3986eb3`。CI 成功・先頭の SHA への Codex PASS）

| # | 重さ | 場所 | 指摘 | 対応（別の PR） |
|---|---|---|---|---|
| 1 | P2 | `docs/cutover-guide.md` | 総当たりの間（接続元 30）の 429 の「15分」は目安。記録は接続元ごとに 15 分で消え、30 を下回れば表示より早く入れる | 手引きに「目安」と、早く入れることがある理由を書いた |
| 2 | P2 | `docs/cutover-guide.md` | 引用した 429 の文に実際には無い「あと」がある。D1 障害の段落に 503・Retry-After: 60 が無い | 文を `src/admin.js` と同じにし、429・503・Retry-After: 60 を書いた |
| 3 | P2 | `review_feedback/STEP-003_A7_summary.md` | 「101 件 PASS」が Claude 側の結果であることと、マージの確かめ (b) が PASS だったことが無い | A7 の原文のラベル（ASSUMED、VERIFIED — PASS）を書き足した |
