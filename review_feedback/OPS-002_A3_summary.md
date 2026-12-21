# OPS-002-A3 Codex レビューの要約（公開用）

- PR 22（ベース `ops-001-review-harness`）。対象: `ce85ed0..9c9306d`（A2 のあとの修正）、パッチの SHA-256 `e20a6937263cb0afece44178d4026c185c9fb7a411ecef53f8bcff709c32888b`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（`fc70162`、gpt-6.2-sol・medium・read-only）、終了コード 0（3/10）。実行前に `test-launchers.ps1` ALL PASS。`9c9306d` の `test_guard.py` を PC（Windows、Python 3.12.10）で回し ALL PASS（PASS 531 行・FAIL 0 行）。その結果をプロンプトで渡した（Codex 自身は回していない）
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\OPS-002_A3\`。result.md の SHA-256 `ecffffbb36ca97225d33c8ae8718856535440d3eeae1c853bcd8a5fe2d49e9d2`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **FAIL**（P1 3 件、P2 2 件）。A2 #1（ホスト）・#2（ラッパー）・#4（記録）と A1 #1（リポジトリと API の形）は RESOLVED。A2 #3・A1 #2（guard が失敗したとき）は OPEN。Codex は 1 行照合を「打ち間違いの確認としては妥当」とした

| # | 重さ | 場所 | 指摘 | 対応 |
|---|---|---|---|---|
| 1 | P1 | `guard.py` | 1 行が合っていても、どの `gh` の実行ファイル・どのトークンで動くかは決めていない（`PATH`・関数・別名・`GH_TOKEN`） | **ACCEPTED**（Ryota 2026-12-21 決定カード「マージをまかせる仕組み、どこまで固めますか？」で「柵として受け入れて進める」を選択）。guard は柵で、ランチャーは作らない |
| 2 | P1 | `guard.py`・`settings.json` | guard が失敗したときに止まり切らない（stdin の読み込みが例外処理の外、`tool_name` の型、`\u` で書いた merge、フックが起動できないとき） | 読み込みと型の確認を例外処理の内側に入れた。`\u` を含む読めない要求も止める。settings のフックに `onFailure: "block"` を足した。テスト 5 件 |
| 3 | P1 | `MERGE_PROCEDURE.md`・`guard.py` | guard は Codex の PASS・CI・持ち主の確認を読まない。GitHub 側でも強制されていない | **ACCEPTED**（同上）。CI の成功は GitHub の `main` のルールセットで必須にする（持ち主の設定）。Codex の PASS と持ち主の確認は手順書の決まりとして守る |
| 4 | P2 | `MERGE_PROCEDURE.md` | マージキューが必須のときは、CLI の形がキューや自動マージに入る | このリポジトリはキューを使わないこと、使うなら CLI の形を使わないこと、API の形を先に使うことを書いた |
| 5 | P2 | `progress.md` | A2 を完了と NOT RUN の両方に書いていた | 直した |
