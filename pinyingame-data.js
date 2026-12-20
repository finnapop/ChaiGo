// Shared by the full pinyin game and the daily question.
(() => {
const QUESTIONS = [
  { level: 1, char: "媽", pinyin: "ma1", audio: "./ToneGame/audio/lv1/ma_01.mp3" },
  { level: 1, char: "麻", pinyin: "ma2", audio: "./ToneGame/audio/lv1/ma_02.mp3" },
  { level: 1, char: "馬", pinyin: "ma3", audio: "./ToneGame/audio/lv1/ma_03.mp3" },
  { level: 1, char: "罵", pinyin: "ma4", audio: "./ToneGame/audio/lv1/ma_04.mp3" },
  { level: 1, char: "八", pinyin: "ba1", audio: "./ToneGame/audio/lv1/ba_01.mp3" },
  { level: 1, char: "拔", pinyin: "ba2", audio: "./ToneGame/audio/lv1/ba_02.mp3" },
  { level: 1, char: "把", pinyin: "ba3", audio: "./ToneGame/audio/lv1/ba_03.mp3" },
  { level: 1, char: "爸", pinyin: "ba4", audio: "./ToneGame/audio/lv1/ba_04.mp3" },
  { level: 1, char: "七", pinyin: "qi1", audio: "./ToneGame/audio/lv1/qi_01.mp3" },
  { level: 1, char: "旗", pinyin: "qi2", audio: "./ToneGame/audio/lv1/qi_02.mp3" },
  { level: 1, char: "起", pinyin: "qi3", audio: "./ToneGame/audio/lv1/qi_03.mp3" },
  { level: 1, char: "氣", pinyin: "qi4", audio: "./ToneGame/audio/lv1/qi_04.mp3" },
];

const LV2_QUESTIONS = [
  { level: 2, char: "開心", pinyin: "kai1xin1", pinyinMarked: "kāixīn", audio: "./ToneGame/audio/lv2/開心.m4a" },
  { level: 2, char: "天氣", pinyin: "tian1qi4", pinyinMarked: "tiānqì", audio: "./ToneGame/audio/lv2/天氣.m4a" },
  { level: 2, char: "草莓", pinyin: "cao3mei2", pinyinMarked: "cǎoméi", audio: "./ToneGame/audio/lv2/草莓.m4a" },
  { level: 2, char: "可愛", pinyin: "ke3ai4", pinyinMarked: "kě'ài", audio: "./ToneGame/audio/lv2/可愛.m4a" },
];

const LV3_QUESTIONS = [
  { level: 3, char: "便利商店", pinyin: "bian4li4shang1dian4", pinyinMarked: "biàn lì shāng diàn", audio: "./ToneGame/audio/lv3/便利商店.m4a" },
  { level: 3, char: "明天會下雨", pinyin: "ming2tian1hui4xia4yu3", pinyinMarked: "míng tiān huì xià yǔ", audio: "./ToneGame/audio/lv3/明天會下雨.m4a" },
  { level: 3, char: "大家好", pinyin: "da4jia1hao3", pinyinMarked: "dà jiā hǎo", audio: "./ToneGame/audio/lv3/大家好.m4a" },
  { level: 3, char: "台灣很熱", pinyin: "tai2wan1hen3re4", pinyinMarked: "tái wān hěn rè", audio: "./ToneGame/audio/lv3/台灣很熱.m4a" },
];

const QUESTIONS_BY_LEVEL = { 1: QUESTIONS, 2: LV2_QUESTIONS, 3: LV3_QUESTIONS };

function normalizePinyin(text) {
  let value = text.trim().toLowerCase().normalize("NFC").replace(/\s+/g, "");
  const toneMap = {
    "ā": ["a", "1"], "á": ["a", "2"], "ǎ": ["a", "3"], "à": ["a", "4"],
    "ē": ["e", "1"], "é": ["e", "2"], "ě": ["e", "3"], "è": ["e", "4"],
    "ī": ["i", "1"], "í": ["i", "2"], "ǐ": ["i", "3"], "ì": ["i", "4"],
    "ō": ["o", "1"], "ó": ["o", "2"], "ǒ": ["o", "3"], "ò": ["o", "4"],
    "ū": ["u", "1"], "ú": ["u", "2"], "ǔ": ["u", "3"], "ù": ["u", "4"],
    "ǖ": ["ü", "1"], "ǘ": ["ü", "2"], "ǚ": ["ü", "3"], "ǜ": ["ü", "4"],
  };

  let detectedTone = null;
  for (const [mark, [vowel, tone]] of Object.entries(toneMap)) {
    if (!value.includes(mark)) continue;
    value = value.replace(mark, vowel);
    detectedTone = tone;
    break;
  }

  const numberMatch = value.match(/([1-4])$/);
  if (numberMatch) {
    detectedTone = numberMatch[1];
    value = value.replace(/[1-4]$/, "");
  }

  return { base: value, tone: detectedTone };
}

function normalizePinyinSequence(text, expectedPinyin = "") {
  const toneMap = {
    "ā": ["a", "1"], "á": ["a", "2"], "ǎ": ["a", "3"], "à": ["a", "4"],
    "ē": ["e", "1"], "é": ["e", "2"], "ě": ["e", "3"], "è": ["e", "4"],
    "ī": ["i", "1"], "í": ["i", "2"], "ǐ": ["i", "3"], "ì": ["i", "4"],
    "ō": ["o", "1"], "ó": ["o", "2"], "ǒ": ["o", "3"], "ò": ["o", "4"],
    "ū": ["u", "1"], "ú": ["u", "2"], "ǔ": ["u", "3"], "ù": ["u", "4"],
    "ǖ": ["ü", "1"], "ǘ": ["ü", "2"], "ǚ": ["ü", "3"], "ǜ": ["ü", "4"],
  };
  const value = text.trim().toLowerCase().normalize("NFC").replace(/u:/g, "ü");
  const expectedSyllables = expectedPinyin.match(/[a-zü]+[1-4]/g) || [];
  const plainExpected = expectedSyllables.map((syllable) => syllable.slice(0, -1)).join("");

  // Number input already identifies each syllable's tone directly.
  if (/[1-4]/.test(value)) {
    return value.replace(/[\s'’·-]/g, "");
  }

  let base = "";
  const tonesByOffset = new Map();
  for (const character of value) {
    const marked = toneMap[character];
    if (marked) {
      tonesByOffset.set(base.length, marked[1]);
      base += marked[0];
    } else if (/[a-zü]/.test(character)) base += character;
    else if (/[\s'’·-]/.test(character)) continue;
    else base += character;
  }

  if (!expectedSyllables.length || base !== plainExpected) return base;

  let offset = 0;
  return expectedSyllables.map((syllable) => {
    const syllableBase = syllable.slice(0, -1);
    const tone = tonesByOffset.get(offset) || [...tonesByOffset.entries()]
      .find(([position]) => position >= offset && position < offset + syllableBase.length)?.[1];
    offset += syllableBase.length;
    return `${syllableBase}${tone || ""}`;
  }).join("");
}

function pinyinBaseSequence(text, expectedPinyin) {
  return normalizePinyinSequence(text, expectedPinyin).replace(/[1-4]/g, "");
}

function formattedPinyin(question) {
  return question.pinyinMarked || numberToToneMark(question.pinyin);
}

function numberToToneMark(pinyin) {
  const match = pinyin.match(/^(.+)([1-4])$/);
  if (!match) return pinyin;
  const [, base, toneText] = match;
  const toneMarks = {
    a: ["ā", "á", "ǎ", "à"], e: ["ē", "é", "ě", "è"],
    i: ["ī", "í", "ǐ", "ì"], o: ["ō", "ó", "ǒ", "ò"],
    u: ["ū", "ú", "ǔ", "ù"], "ü": ["ǖ", "ǘ", "ǚ", "ǜ"],
  };
  const tone = Number(toneText);
  let vowelIndex = -1;

  for (const vowel of ["a", "e"]) {
    const index = base.indexOf(vowel);
    if (index !== -1) {
      vowelIndex = index;
      break;
    }
  }

  if (vowelIndex === -1) {
    const ouIndex = base.indexOf("ou");
    if (ouIndex !== -1) vowelIndex = ouIndex;
    else {
      for (let index = base.length - 1; index >= 0; index -= 1) {
        if (toneMarks[base[index]]) {
          vowelIndex = index;
          break;
        }
      }
    }
  }

  if (vowelIndex === -1) return pinyin;
  const markedVowel = toneMarks[base[vowelIndex]]?.[tone - 1];
  if (!markedVowel) return pinyin;
  return `${base.slice(0, vowelIndex)}${markedVowel}${base.slice(vowelIndex + 1)}`;
}

function checkPinyin(question, answer) {
  const isMultiSyllable = question.level >= 2;
  const userPinyin = isMultiSyllable ? normalizePinyinSequence(answer, question.pinyin) : normalizePinyin(answer);
  const correctPinyin = isMultiSyllable ? normalizePinyinSequence(question.pinyin) : normalizePinyin(question.pinyin);
  const isCorrect = isMultiSyllable
    ? userPinyin === correctPinyin
    : userPinyin.base === correctPinyin.base && userPinyin.tone === correctPinyin.tone;
  const hasCorrectBase = isMultiSyllable
    ? pinyinBaseSequence(answer, question.pinyin) === pinyinBaseSequence(question.pinyin)
    : userPinyin.base === correctPinyin.base;
  return { isCorrect, hasCorrectBase };
}

function questionId(question) {
  return `lv${question.level}-${question.pinyin}-${question.char}`;
}

const pinyinGameData = Object.freeze({ QUESTIONS_BY_LEVEL, formattedPinyin, checkPinyin, questionId });
if (typeof module === "object" && module.exports) module.exports = pinyinGameData;
else window.ChaiGoPinyinGameData = pinyinGameData;
})();
