// Each space marks a card boundary. The browser and the learning API use the same answers.
(() => {
  "use strict";

  function question(id, prompt, order, hint, ...alternatives) {
    const words = order.split(" ");
    const punctuation = prompt.endsWith("？") ? "？" : "。";
    return { id, prompt, words, hint, punctuation, orders: [order, ...alternatives] };
  }

  const QUESTIONS_BY_LEVEL = {
    1: [
      question("tea", "私はお茶を飲みます。", "我 喝 茶",
        "「何を」にあたる言葉は、動詞「喝」の後に置きます。"),
      question("student", "彼女は学生です。", "她 是 學生",
        "「AはBです」と紹介するときは、AとBを「是」でつなぎます。"),
      question("music", "弟は音楽を聴きます。", "弟弟 聽 音樂",
        "「誰が → 聴く → 何を」の順に並べます。"),
      question("mango", "兄はマンゴーが好きです。", "哥哥 喜歡 芒果",
        "好きなものは「喜歡」の後に置きます。"),
      question("dance", "姉はダンスができます。", "姐姐 會 跳舞",
        "習ってできるようになったことは、動詞の前に「會」を置いて表します。"),
      question("cat", "私は猫を一匹飼っています。", "我 養 一隻 貓",
        "猫を数えるときは「隻」を使います。数と量詞は名詞の前に置きます。"),
      question("breakfast", "私たちは朝ごはんを食べます。", "我們 吃 早餐",
        "「誰が → 食べる → 何を」の順に並べます。"),
      question("taipei", "父は台北に住んでいます。", "爸爸 住 在 台北",
        "住んでいる場所は「住在」の後に置きます。"),
    ],
    2: [
      question("coffee", "あなたはコーヒーを飲みますか？", "你 喝 咖啡 嗎",
        "「はい・いいえ」で答える質問は、普通の文の最後に「嗎」を付けて作れます。"),
      question("no-meat", "私は肉を食べません。", "我 不 吃 肉",
        "普段しないことを表す「不」は、動詞の直前に置きます。"),
      question("where", "あなたはどこへ行きたいですか？", "你 想 去 哪裡",
        "「想」は動詞の前へ。行き先を尋ねる「哪裡」は地名と同じ位置に置きます。"),
      question("no-time", "彼は時間がありません。", "他 沒 有 時間",
        "「有」を否定するときは、直前に「沒」を置きます。"),
      question("what", "あなたは何を買いたいですか？", "你 想 買 什麼",
        "買いたいものが入る位置に、疑問詞「什麼」を置きます。"),
      question("not-teacher", "私は先生ではありません。", "我 不 是 老師",
        "「〜ではない」は「是」の前に「不」を置いて表します。"),
      question("tickets", "チケットは何枚必要ですか？", "你 需要 幾 張 票",
        "枚数は「幾 ＋ 量詞 ＋ 名詞」の順で尋ねます。チケットの量詞は「張」です。"),
      question("swim", "妹は泳げますか？", "妹妹 會 游泳 嗎",
        "「會 ＋ 動詞」で能力を表し、最後に「嗎」を付けて尋ねます。"),
    ],
    3: [
      question("library", "私は毎日図書館で本を読みます。", "我 每天 在 圖書館 看書",
        "時間は主語の前後に置けます。「在 ＋ 場所」は動作の前に置きます。",
        "每天 我 在 圖書館 看書"),
      question("train", "明日、私たちは電車で台南へ行きます。", "我們 明天 坐火車 去 台南",
        "移動手段を「去」の前に置きます。明日を表す「明天」は文頭でも使えます。",
        "明天 我們 坐火車 去 台南"),
      question("yesterday", "昨日、彼は学校に行きませんでした。", "他 昨天 沒 去 學校",
        "過去にしなかったことは「沒 ＋ 動詞」で表します。「昨天」は主語の前後に置けます。",
        "昨天 他 沒 去 學校"),
      question("dinner", "今晩、あなたは家で晩ごはんを食べますか？", "你 今天晚上 在家 吃 晚餐 嗎",
        "時間と場所は動詞の前に置き、質問の「嗎」で文を終えます。",
        "今天晚上 你 在家 吃 晚餐 嗎"),
      question("after-class", "放課後、私は友達と一緒にバスケをします。", "我 放學後 跟朋友 一起 打籃球",
        "「誰と一緒に」は「跟 ＋ 人 ＋ 一起」で表し、動作の前に置きます。",
        "放學後 我 跟朋友 一起 打籃球"),
      question("morning", "姉は毎朝7時に起きます。", "姐姐 每天 早上 七點 起床",
        "時間は「毎日 → 朝 → 7時」のように、大きい単位から小さい単位へ並べます。",
        "每天 早上 七點 姐姐 起床", "每天 早上 姐姐 七點 起床", "每天 姐姐 早上 七點 起床"),
      question("bus", "母は毎日バスで通勤します。", "媽媽 每天 坐 公車 上班",
        "「坐 ＋ 乗り物」で移動手段を示し、その後に目的の動作を置きます。",
        "每天 媽媽 坐 公車 上班"),
      question("lunch", "今日のお昼、私は牛肉麺を食べたいです。", "我 今天中午 想 吃 牛肉麵",
        "「想 ＋ 動詞」で希望を表します。時間は文頭か主語のすぐ後に置けます。",
        "今天中午 我 想 吃 牛肉麵"),
    ],
  };
  for (const [level, questions] of Object.entries(QUESTIONS_BY_LEVEL)) {
    for (const item of questions) item.level = Number(level);
  }

  function shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function shuffledWords(question) {
    const words = shuffle(question.words);
    // Even when the time expression has two valid positions, never start solved.
    if (question.orders.includes(words.join(" "))) words.reverse();
    return words;
  }

  function gradeOrder(question, input) {
    if (typeof input !== "string" || input.length !== question.orders[0].length) return null;
    if (input.split(" ").sort().join(" ") !== [...question.words].sort().join(" ")) return null;
    return { input, is_correct: question.orders.includes(input) };
  }

  const data = { QUESTIONS_BY_LEVEL, shuffle, shuffledWords, gradeOrder };
  if (typeof module === "object" && module.exports) module.exports = data;
  else window.ChaiGoGrammarData = data;
})();
