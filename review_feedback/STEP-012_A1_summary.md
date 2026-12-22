# STEP-012-A1 Codex レビューの要約（公開用）

- PR 28。対象: `41666e6..8a4d688`、パッチの SHA-256 `10aa2ecc551f898c3a793a8e9fd59f783bf7cc6af0188726903c4a81739c4978`（Codex の 1 行目と一致）
- 実行: 2026-12-22、Ryota の PC、ランチャー（1/10）。前後のスナップショットに差なし。PC での `npm test` は NOT RUN（guard が worktree の作成を止めた）。CI は `8a4d688` で `checks`（npm test 106 件）・`launchers` とも PASS
- 原文: PC の `%LOCALAPPDATA%\anchorage-line-crm\review_feedback\STEP-012_A1\`。result.md の SHA-256 `02100a3951058f895446dc3f2b6913fc66bf0b4f69f2a2b4d7dc81f32c1af8d9`
- 独立性の限界: プロンプトとパッチは Claude が書いた。読み取り専用でもディスク上のメモは読める。
- 判定: **FAIL**（P1 3 件・P2 2 件）。5 件とも Codex のラベルは VERIFIED（コードを読んだ確認で、動かした再現ではない）

| # | 重さ | 場所 | 指摘 | 対応 |
|---|---|---|---|---|
| 1 | P1 | `src/admin.js`・`src/engine.js`・`src/extras.js` | 予約の `media` が壊れていると、友だちの画面が開けない。cron も形を確かめずに使う | 保存した添付も `cleanMedia` で確かめる。画面は「[添付を読めません]」と出して開き、cron は送る前に失敗にする（エラーに中身を出さない） |
| 2 | P1 | `src/reply-client.js`・`src/admin.js`・`src/engine.js` | 同じ返信・予約が 2 回届くと、2 回送る・予約が 2 つできる。記録の失敗が送信の失敗に見える（PR の前からある） | フォームに 1 回ごとの印を付け、内容と合わせて再送キーを作る。即時は LINE の再送キー、予約は `retry_key` の一意の制約で 1 回にする。記録の失敗は送信の結果と分ける |
| 3 | P1 | `src/extras.js`・`src/engine.js` | 予約が「送信中」のまま止まると、誰も拾わない（PR の前からある） | 再送キーと送り始めた時刻を保存し、15 分たったら同じキーで送り直す。23 時間を過ぎたら送らず、確認を促す |
| 4 | P2 | `README.md`・`migrations/0012_reply_media.sql` | 反映の順番と、前の版に戻すときの添付の扱いが書かれていない | README に書いた |
| 5 | P2 | `src/admin.js`・`src/engine.js` | 名前などを差し込んだあとの長さを確かめていない | 5000 文字と 5 件を、組み立てたあとに確かめる（即時・予約とも） |
