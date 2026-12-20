// Shared question data for the browser game and its server-side record API.
// Exposed as a small global so this page also works when opened from file://.
(() => {

const TONE_OPTIONS = [
  { value: 1, label: "第一聲", contour: "平聲", arrow: "→", hint: "平らに伸ばす" },
  { value: 2, label: "第二聲", contour: "上揚", arrow: "↗", hint: "上がる声" },
  { value: 3, label: "第三聲", contour: "先降後升", arrow: "↘↗", hint: "下がって上がる" },
  { value: 4, label: "第四聲", contour: "下降", arrow: "↘", hint: "下がる声" },
];

function tonePairs(patterns) {
  return patterns.map((pattern, index) => {
    const tones = Array.from(pattern, Number);
    const label = tones.map((tone) => TONE_OPTIONS[tone - 1].label).join("＋");
    return { value: index + 1, label, contour: tones.join("–"), tones };
  });
}

// Preserve the original four IDs for previous rounds and learning history.
const LV2_ANSWER_OPTIONS = tonePairs(["11", "14", "32", "34"]);
const LV2_ADDITIONAL_OPTIONS = tonePairs(["21", "31", "14", "44"]);

const QUESTIONS_PER_ROUND = 3;
const LV2_QUESTIONS_PER_ROUND = 3;
const LV3_QUESTIONS_PER_ROUND = 3;

// Durations match the published audio files, in milliseconds for LINE.
const lv1AnswerKey = [
  { syllable: "ma", filename: "ma_01.mp3", answer: 1, durationMs: 1380 },
  { syllable: "ma", filename: "ma_02.mp3", answer: 2, durationMs: 1920 },
  { syllable: "ma", filename: "ma_03.mp3", answer: 3, durationMs: 1060 },
  { syllable: "ma", filename: "ma_04.mp3", answer: 4, durationMs: 1100 },
  { syllable: "ba", filename: "ba_01.mp3", answer: 1, durationMs: 1520 },
  { syllable: "ba", filename: "ba_02.mp3", answer: 2, durationMs: 1260 },
  { syllable: "ba", filename: "ba_03.mp3", answer: 3, durationMs: 1120 },
  { syllable: "ba", filename: "ba_04.mp3", answer: 4, durationMs: 1240 },
  { syllable: "qi", filename: "qi_01.mp3", answer: 1, durationMs: 3080 },
  { syllable: "qi", filename: "qi_02.mp3", answer: 2, durationMs: 2760 },
  { syllable: "qi", filename: "qi_03.mp3", answer: 3, durationMs: 2480 },
  { syllable: "qi", filename: "qi_04.mp3", answer: 4, durationMs: 3060 },
];

const LV1_QUESTIONS = lv1AnswerKey.map(({ syllable, filename, answer, durationMs }) => ({
  id: `lv1-${syllable}-${answer}`,
  level: 1,
  audioId: `lv1/${filename}`,
  audioUrl: `./ToneGame/audio/lv1/${filename}`,
  answer,
  durationMs,
}));

// The final two digits of each LV2 filename supply the tones for both games.
const LV2_WORDS = [
  { filename: "開心11.m4a", syllables: ["kai", "xin"], durationMs: 1900 },
  { filename: "天氣14.m4a", syllables: ["tian", "qi"], durationMs: 2000 },
  { filename: "草莓32.m4a", syllables: ["cao", "mei"], durationMs: 1600 },
  { filename: "可愛34.m4a", syllables: ["ke", "ai"], durationMs: 1840 },
  { filename: "學生21.m4a", syllables: ["xue", "sheng"], durationMs: 2460 },
  { filename: "老師31.m4a", syllables: ["lao", "shi"], durationMs: 2600 },
  { filename: "咖啡11.m4a", syllables: ["ka", "fei"], durationMs: 2460 },
  { filename: "再見44.m4a", syllables: ["zai", "jian"], durationMs: 2060 },
].map(({ filename, syllables, durationMs }) => {
  const [, word, pattern] = filename.match(/^(.{2})([1-4]{2})\.m4a$/u);
  const numbered = syllables.map((syllable, i) => syllable + pattern[i]);
  return { word, filename, durationMs, pattern, syllables: numbered };
});

const LV2_QUESTIONS = LV2_WORDS.map(({ word, filename, durationMs, pattern }) => {
  const matches = (option) => option.tones.join("") === pattern;
  const options = LV2_ANSWER_OPTIONS.some(matches) ? LV2_ANSWER_OPTIONS : LV2_ADDITIONAL_OPTIONS;
  const answer = options.find(matches).value;
  return { ...wordQuestion(2, { word, filename, durationMs, answer }), options };
});

// Keep the answer IDs stable for saved rounds. Each phrase has its own
// distractors so every choice has one tone per spoken syllable.
const LV3_QUESTIONS = [
  { word: "便利商店", answer: 1, durationMs: 2700, patterns: ["4414", "2414", "4424", "2424"] },
  { word: "明天會下雨", answer: 2, durationMs: 3020, patterns: ["21442", "21443", "21343", "21342"] },
  { word: "大家好", answer: 3, durationMs: 2200, patterns: ["213", "423", "413", "223"] },
  { word: "台灣很熱", answer: 4, durationMs: 2680, patterns: ["2144", "3134", "3144", "2134"] },
].map(({ patterns, ...question }) => ({
  ...wordQuestion(3, question),
  options: patterns.map((pattern, index) => ({
    value: index + 1, label: [...pattern].join("–"), contour: "逐字聲調", tones: Array.from(pattern, Number),
  })),
}));

function wordQuestion(level, { word, answer, durationMs, filename = `${word}.m4a` }) {
  const audioId = `lv${level}/${filename}`;
  return { id: `lv${level}-${word}`, level, word, audioId, audioUrl: `./ToneGame/audio/${audioId}`, answer, durationMs };
}

// Older records used one shared list of the four correct patterns.
const LV3_ANSWER_OPTIONS = LV3_QUESTIONS.map(({ options, answer }) => options[answer - 1]);

const LEVELS = [
  {
    id: 1,
    title: "LV1｜単音節の声調",
    status: "available",
    questionCount: LV1_QUESTIONS.length,
    questionsPerRound: QUESTIONS_PER_ROUND,
    description: "ma・ba・qi の四声を聞き分けます。",
  },
  {
    id: 2,
    title: "LV2｜二音節の声調",
    status: "available",
    questionCount: LV2_QUESTIONS.length,
    questionsPerRound: LV2_QUESTIONS_PER_ROUND,
    description: "八つの音声から毎回ランダムに三題出題し、二文字語の声調の組み合わせを聞き分けます。",
  },
  {
    id: 3,
    title: "LV3｜ステップアップ",
    status: "available",
    questionCount: LV3_QUESTIONS.length,
    questionsPerRound: LV3_QUESTIONS_PER_ROUND,
    description: "四つの句から毎回ランダムに三題出題し、句全体の声調パターンを聞き分けます。",
  },
  {
    id: 4,
    title: "LV4｜上級チャレンジ",
    status: "incomplete",
    questionCount: 0,
    description: "準備中",
  },
];

const LV1_QUESTION_BY_ID = Object.fromEntries(
  LV1_QUESTIONS.map((question) => [question.id, question]),
);
const QUESTIONS_BY_LEVEL = Object.freeze({
  1: LV1_QUESTIONS,
  2: LV2_QUESTIONS,
  3: LV3_QUESTIONS,
});
const ANSWER_OPTIONS_BY_LEVEL = Object.freeze({
  1: TONE_OPTIONS,
  2: LV2_ANSWER_OPTIONS,
  3: LV3_ANSWER_OPTIONS,
});

function answerOptionsFor(question) {
  return question.options ?? ANSWER_OPTIONS_BY_LEVEL[question.level];
}

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const random = globalThis.crypto?.getRandomValues
      ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000
      : Math.random();
    const swapIndex = Math.floor(random * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

const toneGameData = Object.freeze({
  answerOptionsFor,
  shuffle,
  TONE_OPTIONS,
  LV2_ANSWER_OPTIONS,
  LV3_ANSWER_OPTIONS,
  QUESTIONS_PER_ROUND,
  LV2_QUESTIONS_PER_ROUND,
  LV3_QUESTIONS_PER_ROUND,
  LV1_QUESTIONS,
  LV2_WORDS,
  LV2_QUESTIONS,
  LV3_QUESTIONS,
  QUESTIONS_BY_LEVEL,
  ANSWER_OPTIONS_BY_LEVEL,
  LEVELS,
  LV1_QUESTION_BY_ID,
});
if (typeof module === "object" && module.exports) module.exports = toneGameData;
else window.ChaiGoToneGameData = toneGameData;
})();
