// ============================================================
// pinyingame.js
// 華語娘｜ピンインチャレンジ
//
// LV1 規則：
// 1. 一個漢字一題
// 2. 每輪隨機 3 題
// 3. 必須輸入「拼音＋聲調」
// 4. ma1 / mā 都算正確
// 5. 第一次答錯 → 可以聽一次音
// 6. 聽音不算回答次數
// 7. 第二次答錯 → 算錯並進入下一題
//
// 音檔共用：
// ToneGame/audio/lv1/
// ============================================================

const games = new Map();


// ============================================================
// GitHub 音檔
// ============================================================

const AUDIO_BASE_URL =
  "https://raw.githubusercontent.com/finnapop/ChaiGo/main/ToneGame/audio";


// ============================================================
// LV1 題庫
//
// _01 = 一聲
// _02 = 二聲
// _03 = 三聲
// _04 = 四聲
// ============================================================

const lv1Questions = [

  // ----------------------------------------------------------
  // ma
  // ----------------------------------------------------------

  {
    char: "媽",
    pinyin: "ma1",
    audio: `${AUDIO_BASE_URL}/lv1/ma_01.mp3`,
    duration: 1500
  },
  {
    char: "麻",
    pinyin: "ma2",
    audio: `${AUDIO_BASE_URL}/lv1/ma_02.mp3`,
    duration: 1500
  },
  {
    char: "馬",
    pinyin: "ma3",
    audio: `${AUDIO_BASE_URL}/lv1/ma_03.mp3`,
    duration: 1500
  },
  {
    char: "罵",
    pinyin: "ma4",
    audio: `${AUDIO_BASE_URL}/lv1/ma_04.mp3`,
    duration: 1500
  },


  // ----------------------------------------------------------
  // ba
  // ----------------------------------------------------------

  {
    char: "八",
    pinyin: "ba1",
    audio: `${AUDIO_BASE_URL}/lv1/ba_01.mp3`,
    duration: 1500
  },
  {
    char: "拔",
    pinyin: "ba2",
    audio: `${AUDIO_BASE_URL}/lv1/ba_02.mp3`,
    duration: 1500
  },
  {
    char: "把",
    pinyin: "ba3",
    audio: `${AUDIO_BASE_URL}/lv1/ba_03.mp3`,
    duration: 1500
  },
  {
    char: "爸",
    pinyin: "ba4",
    audio: `${AUDIO_BASE_URL}/lv1/ba_04.mp3`,
    duration: 1500
  },


  // ----------------------------------------------------------
  // qi
  // ----------------------------------------------------------

  {
    char: "七",
    pinyin: "qi1",
    audio: `${AUDIO_BASE_URL}/lv1/qi_01.mp3`,
    duration: 1500
  },
  {
    char: "旗",
    pinyin: "qi2",
    audio: `${AUDIO_BASE_URL}/lv1/qi_02.mp3`,
    duration: 1500
  },
  {
    char: "起",
    pinyin: "qi3",
    audio: `${AUDIO_BASE_URL}/lv1/qi_03.mp3`,
    duration: 1500
  },
  {
    char: "氣",
    pinyin: "qi4",
    audio: `${AUDIO_BASE_URL}/lv1/qi_04.mp3`,
    duration: 1500
  }
];


// ============================================================
// 隨機抽 3 題
// ============================================================

function getRandomQuestions() {

  const shuffled =
    [...lv1Questions].sort(
      () => Math.random() - 0.5
    );

  return shuffled.slice(0, 3);
}


// ============================================================
// 拼音標準化
//
// ma1 → { base: "ma", tone: "1" }
// mā  → { base: "ma", tone: "1" }
//
// ma  → { base: "ma", tone: null }
// ============================================================

function normalizePinyin(text) {

  let value =
    text
      .trim()
      .toLowerCase()
      .normalize("NFC")
      .replace(/\s+/g, "");


  // ----------------------------------------------------------
  // 聲調符號
  // ----------------------------------------------------------

  const toneMap = {

    "ā": ["a", "1"],
    "á": ["a", "2"],
    "ǎ": ["a", "3"],
    "à": ["a", "4"],

    "ē": ["e", "1"],
    "é": ["e", "2"],
    "ě": ["e", "3"],
    "è": ["e", "4"],

    "ī": ["i", "1"],
    "í": ["i", "2"],
    "ǐ": ["i", "3"],
    "ì": ["i", "4"],

    "ō": ["o", "1"],
    "ó": ["o", "2"],
    "ǒ": ["o", "3"],
    "ò": ["o", "4"],

    "ū": ["u", "1"],
    "ú": ["u", "2"],
    "ǔ": ["u", "3"],
    "ù": ["u", "4"],

    "ǖ": ["ü", "1"],
    "ǘ": ["ü", "2"],
    "ǚ": ["ü", "3"],
    "ǜ": ["ü", "4"]
  };


  let detectedTone = null;


  for (
    const [mark, data]
    of Object.entries(toneMap)
  ) {

    if (value.includes(mark)) {

      value =
        value.replace(
          mark,
          data[0]
        );

      detectedTone =
        data[1];

      break;
    }
  }


  // ----------------------------------------------------------
  // 數字聲調
  // ----------------------------------------------------------

  const numberMatch =
    value.match(/([1-4])$/);


  if (numberMatch) {

    detectedTone =
      numberMatch[1];

    value =
      value.replace(
        /[1-4]$/,
        ""
      );
  }


  return {
    base: value,
    tone: detectedTone
  };
}


// ============================================================
// 判斷答案
// ============================================================

function isCorrectPinyin(
  userInput,
  correctPinyin
) {

  const user =
    normalizePinyin(
      userInput
    );

  const correct =
    normalizePinyin(
      correctPinyin
    );


  return (
    user.base === correct.base &&
    user.tone === correct.tone
  );
}


// ============================================================
// 聲調數字 → 聲調符號
//
// ma1 → mā
// ma2 → má
// ma3 → mǎ
// ma4 → mà
// ============================================================

function numberToToneMark(
  pinyin
) {

  const match =
    pinyin.match(
      /^(.+)([1-4])$/
    );


  if (!match) {
    return pinyin;
  }


  const base =
    match[1];

  const tone =
    Number(match[2]);


  const toneMarks = {

    a: ["ā", "á", "ǎ", "à"],
    e: ["ē", "é", "ě", "è"],
    i: ["ī", "í", "ǐ", "ì"],
    o: ["ō", "ó", "ǒ", "ò"],
    u: ["ū", "ú", "ǔ", "ù"],
    "ü": ["ǖ", "ǘ", "ǚ", "ǜ"]
  };


  let vowelIndex = -1;


  // ----------------------------------------------------------
  // a / e 優先
  // ----------------------------------------------------------

  for (
    const vowel of ["a", "e"]
  ) {

    const index =
      base.indexOf(vowel);

    if (index !== -1) {

      vowelIndex =
        index;

      break;
    }
  }


  // ----------------------------------------------------------
  // ou → o
  // ----------------------------------------------------------

  if (
    vowelIndex === -1
  ) {

    const ouIndex =
      base.indexOf("ou");


    if (
      ouIndex !== -1
    ) {

      vowelIndex =
        ouIndex;

    } else {

      // ------------------------------------------------------
      // 否則找最後一個母音
      // ------------------------------------------------------

      for (
        let i = base.length - 1;
        i >= 0;
        i--
      ) {

        if (
          toneMarks[base[i]]
        ) {

          vowelIndex =
            i;

          break;
        }
      }
    }
  }


  if (
    vowelIndex === -1
  ) {

    return pinyin;
  }


  const vowel =
    base[vowelIndex];


  const markedVowel =
    toneMarks[vowel]?.[
      tone - 1
    ];


  if (
    !markedVowel
  ) {

    return pinyin;
  }


  return (
    base.slice(
      0,
      vowelIndex
    ) +

    markedVowel +

    base.slice(
      vowelIndex + 1
    )
  );
}


// ============================================================
// 顯示 Level 選擇
// ============================================================

async function showLevelSelection(
  replyToken,
  reply
) {

  await reply(
    replyToken,
    [
      {
        type: "text",
        text:
          "🔤 ピンインチャレンジ\n\n" +
          "レベルを選んでね 💗\n\n" +
          "🟢 LV1　単漢字ピンイン\n" +
          "🔵 LV2　ステップアップ\n" +
          "🟣 LV3　単語ピンイン\n" +
          "🔴 LV4　上級チャレンジ\n\n" +
          "現在プレイできるのは：LV1\n\n" +
          "👉 「LV1」と入力してスタート！"
      }
    ]
  );
}


// ============================================================
// 顯示題目
// ============================================================

async function sendQuestion(
  event,
  game,
  introText,
  reply
) {

  const question =
    game.questions[
      game.questionIndex
    ];


  await reply(
    event.replyToken,
    [
      {
        type: "text",
        text:
          introText +
          `\n\n第 ${game.questionIndex + 1} / 3 問\n\n` +
          `【${question.char}】`
      },
      {
        type: "text",
        text:
          "ピンイン＋声調を入力してください。\n\n" +
          "例：ma1 または mā\n\n" +
          "🔊 1回目に間違えた後、音声ヒントを聞けます"
      }
    ]
  );
}


// ============================================================
// 開始 LV1
// ============================================================

async function startLevel1(
  event,
  { games, reply }
) {

  const userId =
    event.source.userId;


  const selectedQuestions =
    getRandomQuestions();


  games.set(
    userId,
    {
      level: 1,

      questionIndex: 0,

      score: 0,

      questions:
        selectedQuestions,

      // --------------------------------------------------------
      // 本題是否已經回答過一次
      // --------------------------------------------------------

      attempts: 0,

      // --------------------------------------------------------
      // 本題是否已經使用聽音提示
      // --------------------------------------------------------

      hintUsed: false
    }
  );


  const game =
    games.get(userId);


  await sendQuestion(
    event,
    game,
    "🔤 LV1 ピンインチャレンジ開始！💗\n\n" +
    "1ラウンド 3問\n" +
    "漢字を見て、ピンイン＋声調を入力してね！",
    reply
  );
}


// ============================================================
// 聽音提示
// ============================================================

async function playHint(
  event,
  game,
  reply
) {

  const question =
    game.questions[
      game.questionIndex
    ];


  await reply(
    event.replyToken,
    [
      {
        type: "audio",

        originalContentUrl:
          question.audio,

        duration:
          question.duration
      },
      {
        type: "text",

        text:
          "🔊 音声ヒント\n\n" +
          `【${question.char}】\n\n` +
          "もう一度、ピンイン＋声調を考えてみてね！"
      }
    ]
  );
}


// ============================================================
// 進入下一題
// ============================================================

async function nextQuestion(
  event,
  game,
  resultText,
  context
) {

  const { games, reply } = context;

  game.questionIndex++;

  game.attempts = 0;

  game.hintUsed = false;


  // ----------------------------------------------------------
  // 還有下一題
  // ----------------------------------------------------------

  if (
    game.questionIndex < 3
  ) {

    const nextQuestion =
      game.questions[
        game.questionIndex
      ];


    await reply(
      event.replyToken,
      [
        {
          type: "text",
          text:
            resultText +
            "\n\n" +
            `🔤 第 ${game.questionIndex + 1} / 3 問\n\n` +
            `【${nextQuestion.char}】\n\n` +
            "ピンイン＋声調を入力してください。\n\n" +
            "🔊 1回目に間違えた後、音声ヒントを聞けます"
        }
      ]
    );


    return true;
  }


  // ----------------------------------------------------------
  // 3 題全部完成
  // ----------------------------------------------------------

  const finalScore =
    game.score;


  const percentage =
    Math.round(
      (finalScore / 3) * 100
    );


  let resultMessage = "";


  if (
    percentage === 100
  ) {

    resultMessage =
      "🏆 全問正解！すごい！";

  } else if (
    percentage >= 66
  ) {

    resultMessage =
      "🎉 いい感じ！あと少しで満点！";

  } else {

    resultMessage =
      "💪 大丈夫！もう一度チャレンジしてみよう！";
  }


  const reward = context.stageReward?.(game) ?? "";
  games.delete(
    event.source.userId
  );


  await reply(
    event.replyToken,
    [
      {
        type: "text",
        text:
          resultText +
          "\n\n" +
          "🎊 LV1 チャレンジ完了！\n\n" +
          `成績：${finalScore} / 3\n` +
          `正答率：${percentage}%\n\n` +
          resultMessage +
          (reward ? `\n\n${reward}` : "") +
          "\n\n" +
          "もう一度チャレンジする？\n" +
          "「LV1」と入力してね！💗"
      }
    ]
  );


  return true;
}


// ============================================================
// 拼音遊戲 Handler
// ============================================================

export async function handlePinyinGame(
  event,
  message,
  context = { games, reply: replyToLine }
) {

  const { games, reply } = context;

  const userId =
    event.source.userId;


  const normalizedMessage =
    message
      .trim()
      .toLowerCase();


  // ==========================================================
  // ピンインチャレンジ開始
  // ==========================================================

  if (
    message === "ピンインチャレンジ開始" ||
    message === "開始拼音"
  ) {

    await showLevelSelection(
      event.replyToken,
      reply
    );

    return true;
  }


  // ==========================================================
  // LV1
  // ==========================================================

  if (
    normalizedMessage === "lv1" ||
    normalizedMessage === "level1"
  ) {

    await startLevel1(
      event,
      context
    );

    return true;
  }


  // ==========================================================
  // LV2
  // ==========================================================

  if (
    normalizedMessage === "lv2" ||
    normalizedMessage === "level2"
  ) {

    await reply(
      event.replyToken,
      [
        {
          type: "text",
          text:
            "🔵 LV2\n\n" +
            "🚧 現在準備中です。\n\n" +
            "まずは LV1 に挑戦してみてね！💗"
        }
      ]
    );


    return true;
  }


  // ==========================================================
  // LV3
  // ==========================================================

  if (
    normalizedMessage === "lv3" ||
    normalizedMessage === "level3"
  ) {

    await reply(
      event.replyToken,
      [
        {
          type: "text",
          text:
            "🟣 LV3\n\n" +
            "🚧 現在準備中です。\n\n" +
            "まずは LV1 に挑戦してみてね！💗"
        }
      ]
    );


    return true;
  }


  // ==========================================================
  // LV4
  // ==========================================================

  if (
    normalizedMessage === "lv4" ||
    normalizedMessage === "level4"
  ) {

    await reply(
      event.replyToken,
      [
        {
          type: "text",
          text:
            "🔴 LV4\n\n" +
            "🚧 現在準備中です。\n\n" +
            "まずは LV1 に挑戦してみてね！💗"
        }
      ]
    );


    return true;
  }


  // ==========================================================
  // 沒有正在進行拼音遊戲
  // ==========================================================

  if (
    !games.has(userId)
  ) {

    return false;
  }


  // ==========================================================
  // 取得目前遊戲
  // ==========================================================

  const game =
    games.get(userId);


  const question =
    game.questions[
      game.questionIndex
    ];


  // ==========================================================
  // 🔊 音声
  //
  // 只能在第一次答錯後使用
  // ==========================================================

  if (
    normalizedMessage === "音声" ||
    normalizedMessage === "おんせい" ||
    normalizedMessage === "聽音" ||
    normalizedMessage === "听音" ||
    normalizedMessage === "audio"
  ) {

    // --------------------------------------------------------
    // 還沒有答錯
    // --------------------------------------------------------

    if (
      game.attempts === 0
    ) {

      await reply(
        event.replyToken,
        [
          {
            type: "text",
            text:
              "💡 まず一度答えてみてね！\n\n" +
              "間違えた後に 🔊 音声ヒントを使えます。"
          }
        ]
      );


      return true;
    }


    // --------------------------------------------------------
    // 已經使用過提示
    // --------------------------------------------------------

    if (
      game.hintUsed
    ) {

      await reply(
        event.replyToken,
        [
          {
            type: "text",
            text:
              "🔊 この問題の音声ヒントは、もう使ったよ！"
          }
        ]
      );


      return true;
    }


    game.hintUsed =
      true;


    await playHint(
      event,
      game,
      reply
    );


    return true;
  }


  // ==========================================================
  // 第一次 / 第二次回答
  // ==========================================================

  game.attempts++;


  const isCorrect =
    isCorrectPinyin(
      message,
      question.pinyin
    );


  // ==========================================================
  // 答對
  // ==========================================================

  if (
    isCorrect
  ) {

    game.score++;


    const toneMarked =
      numberToToneMark(
        question.pinyin
      );


    await nextQuestion(
      event,
      game,
      "🎉 正解！\n\n" +
      `【${question.char}】 → ${toneMarked}\n` +
      `⭐ 現在のスコア：${game.score} / ${game.questionIndex + 1}`,
      context
    );


    return true;
  }


  // ==========================================================
  // 第一次答錯
  //
  // 還可以聽音
  // ==========================================================

  if (
    game.attempts === 1
  ) {

    const userPinyin =
      normalizePinyin(
        message
      );


    const correctPinyin =
      normalizePinyin(
        question.pinyin
      );


    let errorMessage =
      "";


    if (
      userPinyin.base ===
        correctPinyin.base &&
      userPinyin.tone !==
        correctPinyin.tone
    ) {

      errorMessage =
        "❌ ピンインは合っているけど、声調が違うよ！";

    } else {

      errorMessage =
        "❌ もう一度チャレンジしてみてね！";
    }


    await reply(
      event.replyToken,
      [
        {
          type: "text",
          text:
            errorMessage +
            "\n\n" +
            `【${question.char}】\n\n` +
            "🔊 「音声」と入力すると、1回だけヒントを聞けます！\n\n" +
            "もう一度答えてみてね！"
        }
      ]
    );


    return true;
  }


  // ==========================================================
  // 第二次答錯
  //
  // 正式算錯
  // 直接進下一題
  // ==========================================================

  const correctToneMarked =
    numberToToneMark(
      question.pinyin
    );


  await nextQuestion(
    event,
    game,
    "❌ 残念！\n\n" +
    `正解：${correctToneMarked}`,
    context
  );


  return true;
}


// ============================================================
// LINE Reply API
// ============================================================

async function replyToLine(
  replyToken,
  messages
) {

  const response =
    await fetch(
      "https://api.line.me/v2/bot/message/reply",
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json",

          "Authorization":
            `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`
        },

        body: JSON.stringify({
          replyToken,
          messages
        })
      }
    );


  if (!response.ok) {

    const errorText =
      await response.text();


    console.error(
      "LINE Reply API Error:",
      response.status,
      errorText
    );


    throw new Error(
      `LINE Reply API failed: ${response.status}`
    );
  }


  return response.json();
}
