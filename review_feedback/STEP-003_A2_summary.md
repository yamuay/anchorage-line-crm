# STEP-003-A2 Codex レビューの要約（公開用）

- 対象: `e593e41..b609627`（A1 のあとの修正）、パッチの SHA-256 `7a7b0a6f7668e36f61e80df4de1aa2e4d0f6cb84a700d0dc05db6df90dea2e4d`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、ランチャー（gpt-6.2-sol・medium・read-only）、終了コード 0
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\STEP-003_A2\`。result.md の SHA-256 `fe16f75d27a319d468a1633b49ba09caad25ca4bc4903403340ecd4cf4b4b087`
- 判定: **FAIL**（P1 3 件、P2 3 件）。A1: 指摘2 RESOLVED、指摘4・5 ACCEPTED、指摘1・3 OPEN

| # | 重さ | 場所 | 指摘 | 対応（db49ed4） |
|---|---|---|---|---|
| 1 | P1 | `src/staff.js` | 残り 1 回のところへ同時に来ると、上限を超えて確かめられる | 確かめる前に 1 つの SQL で枠を取る（RETURNING）。テスト追加 |
| 2 | P1 | `src/staff.js` | 新しい接続元の上限（30）が同時だと超える | 上限の確かめを同じ SQL に入れた。テスト追加 |
| 3 | P1 | `src/staff.js` | 攻撃中は正しい人も新しい接続元からは入れない。持ち主の了承と戻し方が要る | **持ち主が了承（Ryota 2026-12-21、決定カードで「止める（正しい人も最大15分待つ）」を選択）**。戻し方を `docs/cutover-guide.md` に書いた |
| 4 | P2 | `src/staff.js` | `::ffff:a.b.c.d` が IPv4 と別のキー。おかしな形を受け付ける | 全体を検証し、IPv4 のキーにそろえた。テスト追加 |
| 5 | P2 | `src/index.js` | 取り込みが失敗すると掃除が飛ぶ | 掃除を別の waitUntil にした |
| 6 | P2 | `test/step.test.js` | 書き込みの失敗のテストが無い | 読めるが書けない D1 のテストを追加 |

直したあとの変更は、まだレビューを通していない（STEP-003-A3 で確かめる。残りは A3・A4）。
