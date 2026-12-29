// プロラインフリーから移した「稼働中の運用」だけの定義。
// 文面中の (moon grin) などはプロラインの絵文字名。emoji.js で絵文字に置き換える。
// [[name]] は「LINE登録名さん」に置き換える（旧 [[linenamesan]]）。

// ---- 待ち時間の書き方 ----
// {s:10} 10秒後 / {m:10} 10分後 / {h:1} 1時間後 / {d:1, at:'18:00'} 1日後の18:00
// steps[].after は「このメッセージを送ってから次を送るまで」の待ち時間（プロラインと同じ）

const t = (text) => ({ type: 'text', text });
const img = (file) => ({ type: 'image', file });
const vid = (file) => ({ type: 'video', file });
// ボタン付きの質問（postbackで返る）
const ask = (text, options) => ({ type: 'buttons', text, options });

const NAME = '[[name]]';

// menu のリッチメニューが未登録の間は、切り替わったと案内しない文面（noMenuText）を送る
const tMenu = (menu, text, noMenuText) => ({ type: 'text', text, menu, noMenuText });

const welcomeMember = (storeName, reviewUrl, menu) => {
  const body = (first) => `${NAME}、ご入会ありがとうございます(please!)
${first}

アンカレ・ラウンジのログイン用パスワードが登録時のメールアドレス宛に届いておりますので、アンカレ・ラウンジにログインできることを確認してください(smartphone)

また、アンカレッジでトレーニングするときは、アンカレ・ラウンジで表示されるQRコードを入館時に入り口のQRコードリーダーにかざしてください(eyes)
ピッ！っと音がなればOKですよ(good)

最後に、今後のサービス向上のためにも、今回ご入会を決めた想いを口コミとしていただけないでしょうか(content)
　${reviewUrl}

それでは、${NAME}のまたのお越しをお待ちしております。`;
  return tMenu(menu, body(`メンバー登録が完了しましたので、${storeName}のメンバー用リッチメニューに切り替えることができました(shiny)`), body(`${storeName}のメンバー登録が完了しました(shiny)`));
};

const joinUrlMsg = (storeName, url) => t(
`${NAME}、こちらのURLから${storeName}のメンバー登録をお願いします(moon excited)
${url}`);

export const STORES = {
  ohashi:   { name: 'アンカレッジ大橋', menu: 'store_ohashi',   tag: '大橋', join: '38', done: '40',
              entryUrl: 'https://www.anchorage.asia/forms/memberentry',
              reviewUrl: 'https://g.page/r/Cd8x0CTgyiLPEAg/review?openExternalBrowser=1',
              nearText: 'アンカレッジ大橋駅前がお近くなのですね(blush)' },
  hakata:   { name: 'アンカレッジ博多', menu: 'store_hakata',   tag: '博多', join: '35', done: '37',
              entryUrl: 'https://www.anchorage.asia/forms/memberentry_hakata',
              reviewUrl: 'https://g.page/r/CZ-ERGnXqH2XEAg/review?openExternalBrowser=1',
              nearText: 'アンカレッジ博多駅前がお近くなのですね(blush)' },
  arae:     { name: 'アンカレッジ荒江', menu: 'store_arae',     tag: '荒江', join: '39', done: '41',
              entryUrl: 'https://www.anchorage.asia/forms/memberentry_arae/',
              reviewUrl: 'https://g.page/r/CZG_Y4SGcc0YEAg/review?openExternalBrowser=1',
              nearText: 'アンカレッジ荒江四角がお近くなのですね(blush)' },
  nagahama: { name: 'アンカレッジ長浜', menu: 'store_nagahama', tag: '長浜', join: '36', done: '42',
              entryUrl: 'https://www.anchorage.asia/forms/memberentry_nagahama/',
              reviewUrl: 'https://g.page/r/CR7gn7sWErUWEAg/review?openExternalBrowser=1',
              nearText: 'アンカレッジ キテラタウン福岡長浜がお近くなのですね(blush)' },
};

// 店舗タグは1つだけ残す（前に答えた店舗のタグを外す）
const otherStoreTags = (key) => Object.entries(STORES).filter(([k]) => k !== key).map(([, s]) => s.tag);

const storeReply = (key) => {
  const s = STORES[key];
  return {
    messages: [tMenu(s.menu, `${NAME}、回答ありがとうございます(sunny)
${s.name}のリッチメニューになりました(glad)
リッチメニューでは会員QRコードが表示できるアンカレ・ラウンジのアクセスと、スタンダードなどのクラスレッスンの予約ができます(please!)
来館時にぜひご利用ください(smartphone)
それでは、${NAME}のまたのお越しをお待ちしております`,
`${NAME}、回答ありがとうございます(sunny)
${s.name}のメンバーとして登録しました(glad)
それでは、${NAME}のまたのお越しをお待ちしております`)],
    setStore: key, member: 1, tagsAdd: [s.tag, 'メンバー'], tagsRemove: ['見込み客', ...otherStoreTags(key)],
    menu: s.menu, start: ['21'], stop: ['25', '33', '30', '53'],
  };
};

// ---------------- ボタン応答（postback） ----------------
export const REPLIES = {
  member_yes: { messages: [t('回答ありがとうございます(content)')], start: ['26'], stop: ['4'] },
  member_no:  { messages: [t('回答ありがとうございます(content)')], start: ['33'], stop: ['21', '17'] },
  active:     { messages: [t('回答ありがとうございます(content)')], tagsAdd: ['アクティブ'], start: ['25'], stop: ['26'] },
  inactive:   { messages: [t('回答ありがとうございます(content)')], tagsRemove: ['アクティブ'], start: ['25'], stop: ['26'] },
  store_ohashi: storeReply('ohashi'),
  store_hakata: storeReply('hakata'),
  store_arae: storeReply('arae'),
  store_nagahama: storeReply('nagahama'),
  near_ohashi:   { messages: [t(STORES.ohashi.nearText)],   tagsAdd: ['大橋'], tagsRemove: otherStoreTags('ohashi'), setStore: 'ohashi' },
  near_hakata:   { messages: [t(STORES.hakata.nearText)],   tagsAdd: ['博多'], tagsRemove: otherStoreTags('hakata'), setStore: 'hakata' },
  near_arae:     { messages: [t(STORES.arae.nearText)],     tagsAdd: ['荒江'], tagsRemove: otherStoreTags('arae'), setStore: 'arae' },
  near_nagahama: { messages: [t(STORES.nagahama.nearText)], tagsAdd: ['長浜'], tagsRemove: otherStoreTags('nagahama'), setStore: 'nagahama' },
  near_none:     { messages: [t('回答ありがとうございます(content)')], tagsAdd: ['見込み客', '商圏外'] },
};

// ブロック解除（再友だち追加）時
export const ON_REFOLLOW = {
  messages: [t(`${NAME}、ブロック解除ありがとうございます(please!)
また少しずつメッセージ配信をしていきますので今後ともよろしくお願いします。`)],
  menuIfNotMember: 'prospect_trial', startIfNotMember: ['4'],
};
// 新規友だち追加時
export const ON_FOLLOW = { start: ['1'] };

// ---------------- キーワード応答 ----------------
// クーポンURLは engine 側で発行（[[coupon:trial]] / [[coupon:join]]）
export const KEYWORDS = {
  '#無料体験クーポン': { messages: [t(`無料体験クーポンをお知らせします。
このURLをタップして無料体験クーポンをゲットしましょう(cony kiss)
[[coupon:trial]]`)], start: ['53'] },
  '#入会特典クーポン': { messages: [t(`入会特典クーポンをお知らせします。
このURLをタップしてお得な入会特典をゲットしましょう(cony kiss)
[[coupon:join]]`)], start: ['30'] },
  '#物販料金表': { messages: [img('image_979dbecd2dbda59696155e126142d964.png')] },
  '#問い合わせ': { messages: [t('質問がある場合、引き続きキーボードからお書きください。'), img('image_1b93ebe2a4b865877e6217b97a8d1890.png')] },
  // 入会申込QRコード（/j/店舗 → このキーワードを送信させる）
  'メンバー登録申込（大橋）': { start: ['38'] },
  'メンバー登録申込（博多）': { start: ['35'] },
  'メンバー登録申込（荒江）': { start: ['39'] },
  'メンバー登録申込（長浜）': { start: ['36'] },
};

// CRM が知らないボタン（切替の前にプロラインが送った質問・古いメニューのタブなど）を押したとき。スタッフの「未返信」にも出す
export const OLD_BUTTON = { messages: [t(`このボタンは、今は使えなくなりました。
お手数ですが、ご用件やご回答を、このトークに文字で送ってください。スタッフが確認します。`)] };

// キーワードに一致しないメッセージへの自動返信（プロラインの「応答メッセージ」と同じ）。
// 「#」「＃」で始まる発言には返さない
export const AUTO_REPLY = { messages: [t(`メッセージありがとうございます(blush)
確認してから順次返信いたします(LINE messenger)`)] };

// ---------------- クーポン ----------------
export const COUPONS = {
  trial: {
    title: '【1週間限定】お試し無料体験クーポン', color: '#f37021',
    image: 'image_4f0d09e7d4cdfefb7f5ea21f54f36f26.jpg',
    validFor: { d: 6, at: '22:00' },
    body: `1週間の限定クーポンで、キックボクシング未経験のあなたにオススメのスタンダードトレーニングとサーキットジムワークなど、1回限りのお試し体験トレーニングが無料(通常３,300円)となります。
※ パーソナルトレーニングの体験は対象外です。
※ クーポン利用には、体験の感想とアンケートを投稿することが条件になります。
※ クーポンの対象は1名のみです。複数名でご利用の場合はそれぞれクーポンをご提示ください。

そして、体験直後に限り入会すると、入会特典として会費が毎月1,100円オフ＆1ヶ月間無料となります。
さらに、ANCHORAGEオリジナルのインナーグローブ、Tシャツ、ハーフパンツも入会特典としてついてくるので、なんと最大で21,900円分が無料となります。
※ ご入会時にこちらのクーポンをスタッフにお見せください。
※ マンスリーメンバーのみ会費1ヶ月分が無料となります。
※ パーソナルトレーニングは対象外です。
適用条件：これまでメンバー登録されていない人に限ります。`,
  },
  join: {
    title: '【2週間限定】特別入会キャンペーン', color: '#06C755',
    image: 'https://anchorage.heteml.net/wp/wp-content/themes/anchorage_re/common/free_month.png', // サイト側の画像をそのまま表示
    validFor: { d: 14, at: '22:00' },
    body: `体験直後に限り入会すると、入会特典として会費が毎月1,100円オフ＆1ヶ月間無料となります。
さらに、ANCHORAGEオリジナルのインナーグローブ、Tシャツ、ハーフパンツも入会特典としてついてくるので、なんと最大で21,900円分が無料となります。
※ ご入会時にこちらのクーポンをスタッフにお見せください。
※ マンスリーメンバーのみ会費1ヶ月分が無料となります。
※ パーソナルトレーニングは対象外です。
適用条件：これまでメンバー登録されていない人に限ります。`,
  },
};

// ---------------- ステップ配信シナリオ ----------------
// start: 直接登録されたときの「開始までの待ち時間」。シナリオ末尾からの自動移動(next)では無視して即配信（プロラインと同じ）。
export const SCENARIOS = {
  '1': { name: 'あいさつ', start: {}, next: '4', steps: [
    { after: { s: 10 }, tagsAdd: ['見込み客'], menu: 'prospect_trial', messages: [t(
`${NAME}

『キックボクシングジム アンカレッジ』をお友だち登録いただきありがとうございます(moon with tongue out)
LINE公式アカウントではアンカレッジの近況や試合情報、イベント情報を発信していきます(ear)

また、メニューからジムの見学や体験のご予約、メンバーの場合はトレーニングクラスの予約サイトにもアクセスできます(book)その他、ちょっとしたことでも質問してみたいということがあれば気軽にお問い合わせください(eyes)

それでは、${NAME}の楽しいキックライフをスタッフ一同サポートさせていただきます(raising hand)

もし通知が多いと感じたら、この画面内のトーク設定より「通知」をOFFにしてみてくださいね(moon wink)`)] },
  ] },

  '4': { name: '会員有無判定', start: {}, next: '33', steps: [
    { after: { d: 1, at: '18:00' }, tagsAdd: ['見込み客'], menu: 'prospect_trial', startOthers: ['44'], messages: [
      t(`${NAME}、こんにちは(happy)

アンカレッジの公式LINEアカウントでは、アンカレッジのメンバーかどうかを確認してメンバー特典もしくはお友だち追加特典を提供することができるようになりました(love)`),
      ask('これまで1度でもアンカレッジでメンバー登録したことがありますか？', [['メンバー登録済み', 'member_yes'], ['メンバー未登録', 'member_no']]),
    ] },
  ] },

  '26': { name: '会員情報判定1(アクティブ判定)', start: {}, next: '33', steps: [
    { after: { d: 1, at: '18:00' }, messages: [ask('最後にアンカレッジに行ったのはいつですか？', [
      ['1週間以内', 'active'], ['1ヶ月以内', 'active'], ['3ヶ月以内', 'active'],
      ['6ヶ月以内', 'inactive'], ['1年以内', 'inactive'], ['1年以上前', 'inactive']])] },
  ] },

  '25': { name: '会員情報判定2(店舗判定)', start: {}, next: '33', steps: [
    { after: { d: 1, at: '18:00' }, messages: [ask('どの店舗に通われてますか？', [
      ['アンカレッジ博多', 'store_hakata'], ['アンカレッジ長浜', 'store_nagahama'],
      ['アンカレッジ荒江', 'store_arae'], ['アンカレッジ大橋', 'store_ohashi']])] },
  ] },

  '33': { name: '新規見込み客の掘り起こし', start: {}, steps: [
    { after: { s: 10 }, tagsAdd: ['見込み客'], tagsRemove: ['メンバー'], messages: [ask('どちらのジムがお近くでしょうか。', [
      ['アンカレッジ博多', 'near_hakata'], ['アンカレッジ長浜', 'near_nagahama'], ['アンカレッジ荒江', 'near_arae'],
      ['アンカレッジ大橋', 'near_ohashi'], ['どこも近くない', 'near_none']])] },
    { after: { d: 7, at: '18:00' }, messages: [t(`アンカレッジに興味をもっていただきありがとうございます(please!)


これからも、${NAME}が楽しいと思えるコンテンツを配信していますので、次回の配信をお待ちください(raising hand)`)] },
  ] },

  // 入会申込（QRコード → キーワード）
  '38': { name: '会員登録 大橋', start: {}, steps: [{ after: { d: 1, at: '17:00' }, startOthers: ['44'], messages: [joinUrlMsg('アンカレッジ大橋', STORES.ohashi.entryUrl)] }] },
  '35': { name: '会員登録 博多', start: {}, steps: [{ after: { d: 1, at: '17:00' }, startOthers: ['44'], messages: [joinUrlMsg('アンカレッジ博多', STORES.hakata.entryUrl)] }] },
  '39': { name: '会員登録 荒江', start: {}, steps: [{ after: { d: 1, at: '17:00' }, startOthers: ['44'], messages: [joinUrlMsg('アンカレッジ荒江', STORES.arae.entryUrl)] }] },
  '36': { name: '会員登録 長浜', start: {}, steps: [{ after: { h: 1 }, startOthers: ['44'], messages: [joinUrlMsg('アンカレッジ長浜', STORES.nagahama.entryUrl)] }] },

  // 入会完了（管理画面のボタンで登録）。1 番も止める（あいさつが終わると 4 番が始まり、見込み客のタグとメニューに戻るため）。ほかの店舗の申込と入会完了も止める（申込とちがう店舗に入会したとき・店舗を押しまちがえたとき、あとに押した方だけにするため）
  '40': { name: '会員登録完了 大橋', start: {}, next: '21', stopOnStart: ['1', '4', '26', '25', '35', '36', '38', '39', '33', '53', '30', '37', '41', '42'], steps: [{ after: { h: 1 }, setStore: 'ohashi', member: 1, tagsAdd: ['大橋', 'メンバー', 'アクティブ'], tagsRemove: ['見込み客', ...otherStoreTags('ohashi')], menu: 'store_ohashi', messages: [welcomeMember('アンカレッジ大橋', STORES.ohashi.reviewUrl, STORES.ohashi.menu)] }] },
  '37': { name: '会員登録完了 博多', start: {}, next: '21', stopOnStart: ['1', '4', '26', '25', '35', '36', '38', '39', '33', '53', '30', '40', '41', '42'], steps: [{ after: { h: 1 }, setStore: 'hakata', member: 1, tagsAdd: ['博多', 'メンバー', 'アクティブ'], tagsRemove: ['見込み客', ...otherStoreTags('hakata')], menu: 'store_hakata', messages: [welcomeMember('アンカレッジ博多', STORES.hakata.reviewUrl, STORES.hakata.menu)] }] },
  '41': { name: '会員登録完了 荒江', start: {}, next: '21', stopOnStart: ['1', '4', '26', '25', '35', '36', '38', '39', '33', '53', '30', '40', '37', '42'], steps: [{ after: { h: 1 }, setStore: 'arae', member: 1, tagsAdd: ['荒江', 'メンバー', 'アクティブ'], tagsRemove: ['見込み客', ...otherStoreTags('arae')], menu: 'store_arae', messages: [welcomeMember('アンカレッジ荒江', STORES.arae.reviewUrl, STORES.arae.menu)] }] },
  '42': { name: '会員登録完了 長浜', start: {}, next: '21', stopOnStart: ['1', '4', '26', '25', '35', '36', '38', '39', '33', '53', '30', '40', '37', '41'], steps: [{ after: { h: 1 }, setStore: 'nagahama', member: 1, tagsAdd: ['長浜', 'メンバー', 'アクティブ'], tagsRemove: ['見込み客', ...otherStoreTags('nagahama')], menu: 'store_nagahama', messages: [welcomeMember('アンカレッジ長浜', STORES.nagahama.reviewUrl, STORES.nagahama.menu)] }] },

  '21': { name: '新規会員フォローアップ', start: { d: 0, at: '18:00' }, next: '17', steps: [
    { after: { d: 1, at: '18:00' }, tagsAdd: ['メンバー'], tagsRemove: ['見込み客'], messages: [t(
`${NAME}、こんばんは(moon grin)
アンカレッジにご入会いただきありがとうございます(please!)

キックボクシングはハードなスポーツですが、怪我なく安全にトレーニングできるよう、前後のストレッチをオススメしてます(explaining)

https://www.anchorage.asia/column/1027/

朝起きてから、日中の空き時間に、夜のお風呂上がりなど、１日に何度もストレッチするとカラダも柔らかく代謝も上がりますよ(cony smile)

それでは、${NAME}のまたのお越しをお待ちしております(joyful)`)] },
    { after: { d: 1, at: '18:00' }, messages: [t(
`${NAME}、こんばんは(moon grin)
アンカレッジのメンバー限定で、今回はバンテージの巻き方をお知らせします(rock)

バンテージを巻く目的は、手首と拳の保護です(explaining)毎回巻くのは面倒ですが、力を抜いてパンチを打つためにはバンテージが欠かせません(novice driver badge)

◆バンテージの巻き方 右手編
https://www.anchorage.asia/column/968/

◆バンテージの巻き方 左手編
https://www.anchorage.asia/column/924/

それでは、${NAME}のまたのお越しをお待ちしております(joyful)`)] },
    { after: { d: 1, at: '18:00' }, messages: [t(
`${NAME}、こんばんは(moon grin)
アンカレッジのメンバー限定で、今回はパンチの打ち方とキックの蹴り方を学べる動画をお知らせしますので、ご自身のトレーニングに活用してみてください(good)
(small yellow diamond)パンチの打ち方
https://youtu.be/Q90w6tb5SM4

(small yellow diamond)キックの蹴り方
https://youtu.be/84gIlW6u4EM

それでは、${NAME}のまたのお越しをお待ちしております(joyful)`)] },
    // 旧4通目はアンケートフォーム（移行しない）への誘導のため、フォーム部分を除いて残す
    { after: { d: 7, at: '18:00' }, messages: [t(
`${NAME}、こんばんは(moon grin)

ご入会から1週間が経ちました(moon wink)
キックボクシングは、短期間では動きもブサイクでなかなかうまくなりませんが、スポーツなので何度も何度も繰り返すことで少しずつカラダが覚えてくれますよ(good)少しずつ動きを覚えていくと、確実に上手くなる実感があり体力もついていくので、どんどんトレーニングが楽しくなってきますよ(happy)`)] },
  ] },

  '17': { name: '既存会員フォローアップ', start: { d: 0, at: '18:15' }, steps: [
    { after: { d: 7, at: '18:15' }, messages: [t(
`${NAME}、こんばんは(moon grin)
今日は、アンカレッジのホームページにあるスタッフブログのアクセスランキングをお知らせします(love)
人気の記事を読んで今後のキックライフにお役立てください(moon grin)

５位 キックボクシングジムのマススパーリングとは？
https://www.anchorage.asia/column/5163/


４位 ジムでトレーニング前後にするストレッチ
https://www.anchorage.asia/column/1027/


３位 バンテージ巻き方（右手編）
https://www.anchorage.asia/column/968/


２位 体重より体脂肪率を測ってジムでのトレーニングを継続
https://www.anchorage.asia/column/5208/


１位 キックボクシングの階級と減量について
https://www.anchorage.asia/column/1604/


やはり、キックボクシングに限らずボクシングでも同じように区分けされている階級と、それに向けた減量が堂々の第１位となっていました(happy)

それでは、${NAME}のまたのお越しをお待ちしております(joyful)`)] },
    { after: { d: 7, at: '18:15' }, messages: [t(
`${NAME}、こんばんは(moon grin)
アンカレッジのメンバー限定で、今回は海外のキックボクシング動画集をシェアします(praying)

◆INTERNATIONAL KICKBOXING
https://www.youtube.com/playlist?list=PLydUeLby-D1NOadE7tC_r8cIPYpwB7PxO

海外の有名選手のあんな技やこんな技を真似してオリジナルの自分の技にしていきましょう(joyful)

それでは、${NAME}のまたのお越しをお待ちしております(please!)`)] },
    { after: { d: 7, at: '18:15' }, messages: [t(
`${NAME}、こんばんは(moon grin)
アンカレッジのメンバー限定で、今回は日本のキックボクシング(ムエタイルーツ)とキックボクシング(K-1ルール)の動画集をシェアします(gingerbread man)

◆JAPAN KICKBOXING
https://www.youtube.com/playlist?list=PLydUeLby-D1M1Jke5blC5TiRX98k8IWbz

ムエタイルールでは首相撲からのヒジ、ヒザといった特有の攻防が魅力的です(grin)

◆K-1、RISE、Krush、RIZIN
https://www.youtube.com/playlist?list=PLydUeLby-D1Ola2ms-qdronsRxiZQCN8e

K-1ルールはRISEやKrush、RIZINなど様々なキックボクシング大会で採用されてるルールです(shiny)
首相撲からのヒジ、ヒザが多いムエタイルールよりも、バチバチに打ち合うルールは日本人好みなのかもしれませんね(love)

ぜひたくさんの選手の動画を見て真似できるところをどんどん真似してトレーニングしていきましょう(TV)

それでは、${NAME}のまたのお越しをお待ちしております(joyful)`)] },
  ] },

  '53': { name: '体験無料クーポン発行', start: { s: 10 }, next: '30', issueCoupon: 'trial', steps: [
    { after: { d: 7, at: '22:00' }, messages: [t(
`こんな経験ありませんでしたか(?)
・ジムやスポーツクラブは続かない(tear)
・自宅で筋トレは続かない(bittersmile)
・近くのジョギングも続かない(ah...)
・同じトレーニングが面白くない(moon stone face)

それは、続かないのではなく、効果を感じないからなんです(shocked)

でも、ご安心ください(please!)
そんなあなたでも、キックボクシングジムのアンカレッジなら大丈夫(shiny)

サンドバッグやミットに打ち込む音と振動を感じながら汗だくになって「キツいけど楽しい(moon grin)」っていう新しい自分に出会えますよ(good)

まずはメニューから体験予約をタップしてお越しください(ok gesture)
30分後には「ちゃんとキツい！でも楽しいから続けられる！」がわかりますよ(moon excited)`), img('image_4f0d09e7d4cdfefb7f5ea21f54f36f26.jpg')] },
    { after: { s: 10 }, messages: [t(
`${NAME}、こんにちは(sparkling eyes)
無料体験クーポンは終了しました(moon excited)

無料体験クーポンは終了しましたが、まだ始めるかどうか悩んでいる${NAME}に、2週間限定の入会特典クーポンをお知らせします(please!)
[[coupon:join]]`)] },
  ] },

  '30': { name: '入会特典クーポン発行', start: { d: 3, at: '17:00' }, next: '33', steps: [
    { after: { d: 3, at: '22:00' }, messages: [
      t(`${NAME}、こんにちは(sparkling eyes)
入会キャンペーンの有効期間はあと12日です(moon excited)
本日はアンカレッジに通う女性会員さんの事例をマンガにしましたのでご覧ください(ear)`),
      img('image_a3ba5fb8ccff0f39b1f9f776ad0e0532.png'),
      t(`アンカレッジのキックボクシングは、初心者や女性でもしっかりとした体力づくり、カラダづくりができますよ(ok gesture)
それは、みんなで楽しいグループレッスンがあったり、ご自分のペースで自由にトレーニングできるジムワークがあります(moon big eyes)

さぁ、${NAME}も楽しいキックボクシングにチャレンジしてみましょう(relief)
メニューから体験予約をタップして、ご予約をお待ちしております(good)`)] },
    { after: { d: 3, at: '22:00' }, messages: [
      t(`${NAME}、こんにちは(sparkling eyes)
入会キャンペーンの有効期間はあと9日です(moon excited)

今日は、キックボクシングのグループレッスンである「スタンダードトレーニング」の参考動画を紹介します(please!)`),
      vid('video_547b92af49e4302a19ec25edcea08a70.mp4'),
      t(`スタンダードトレーニングは、キックボクシングの未経験者でも、運動苦手な人でもしっかりとした体力づくり、カラダづくりができます(ok gesture)
みんなで楽しくワイワイしながら、ハードだけど楽しく続けられるキックボクシングのトレーニングをぜひご体験ください(moon big eyes)

メニューから体験予約をタップして、${NAME}のお越しをお待ちしております(good)`)] },
    { after: { d: 3, at: '22:00' }, messages: [
      t(`${NAME}、こんにちは(sparkling eyes)
入会キャンペーンの有効期間はあと6日です(moon excited)

今日は、アンカレッジ代表の想いをお伝えします(raising hand)`),
      img('image_6826edfebb06c778ebf131960ff278eb.jpg'),
      t(`私は東京で20代後半になって運動不足を感じはじめ、キックボクシングジムに入会しました(content)運動を始めたことで、体力が向上し、健康的な仲間との出会いがありました(shiny)
一方、会社で体調不良の同僚たちを見て、忙しさを言い訳に運動しないことは社会問題であると感じました(book)そんな経験から、地元の福岡で、誰もが気軽にキックボクシングで運動不足を解消し、身も心も強くなれるジム「アンカレッジ」を開設しました(sunny)
私自身の体験が、アンカレッジの理念と指導方針の基になっています(please!)

代表プロフィール
氏名：山川 良太（やまかわ りょうた）
生年月日：昭和54年11月17日
出身：福岡市南区出身
所属：OGUNI-GYM
リングネーム：凌太
戦績：30戦13勝14敗3分 元NJKFライト級1位
※2018年11月1日付`),
      vid('video_8c943fc4d36599f06da8733699892e23.mp4')] },
  ] },
};

export { t, img, vid, ask };
