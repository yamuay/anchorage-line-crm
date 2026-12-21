# STEP-003-A1 Codex レビューの要約（公開用）

- 対象: PR #15 `origin/main...origin/step-003-login-limit`（head e593e41）、パッチの SHA-256 `74b0a1bb649b112663c95ed51ff93659567cb814f5119b58c47e419b7fbf2556`（Codex が 1 行目で同じ値を出した）
- 実行: 2026-12-21、Ryota の PC、`scripts/run-codex-review.ps1`（PR #1 のランチャー。gpt-6.2-sol・medium・read-only）、終了コード 0
- 原文: PC の run_dir。result.md の SHA-256 `501cb82142fa0bb4fe8824a6013b9503e4c797354e92fbc14f25d5dce40d661c`
- 判定: **FAIL**（P1 3 件、P2 2 件）
- 独立性の限界: プロンプトは Claude が書いた。読み取り専用でもディスク上のメモは読める。

| # | 重さ | 場所 | 指摘 | 対応（d0a3872） |
|---|---|---|---|---|
| 1 | P1 | `src/staff.js` | 同時の失敗で上限を超える・期限切れの行で数え直しが重なり失敗を取りこぼす | 数え方を 1 つの SQL（ON CONFLICT DO UPDATE の CASE）にした。同時の失敗のテストを追加 |
| 2 | P1 | `src/staff.js`・`src/admin.js` | D1 のエラーで正しい人も入れない。実行時の CREATE TABLE とモジュールの旗 | 制限の読み書きが失敗したら、制限なしでパスワードの確認だけ行う（ログに出す）。実行時の DDL を外し、0011 を deploy の前に適用する前提にした |
| 3 | P1 | `src/staff.js`・0011 | 失敗のたびの書き込みで D1 の無料枠を食う。IPv6 でアドレスを変えられる | IPv6 は /64 ごと。失敗中の接続元が 30 を超えたら、記録の無い接続元は確かめる前に断る（書かない）。期限切れの行は cron で消す。索引を追加 |
| 4 | P2 | `src/staff.js` | cf-connecting-ip が無いと共通の枠 | 方針として残す（Cloudflare 経由なら必ず付く） |
| 5 | P2 | `src/staff.js` | 同じ回線のスタッフも締め出される | 方針として残す（10 回／15 分は普段の使い方では届かない） |

直したあとの変更は、まだレビューを通していない（STEP-003-A2 で確かめる）。
