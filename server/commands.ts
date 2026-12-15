// "Computer" commands: the word "computer" followed by one command word. The server spots
// these in the transcript of your speech and acts on them itself, in every mode, so they
// do not depend on Gemini noticing them.

export type Mode = 'talk' | 'agent' | 'chrome' | 'typing';
export type Command = Mode | 'apply' | 'stop' | 'quiet' | 'mute' | 'language' | 'push' | 'handsfree' | 'learn' | 'voice' | 'everyone' | 'soft' | 'normal' | 'read' | 'reader' | 'train' | 'explain';
export interface Language {
  name: string;
  code: string; // BCP-47, as Gemini wants it
}

// What can follow "computer", and what each word means.
const WORDS: Record<string, Command> = {
  talk: 'talk',
  agent: 'agent',
  chrome: 'chrome',
  browser: 'chrome',
  typing: 'typing',
  type: 'typing',
  dictation: 'typing',
  apply: 'apply',
  application: 'apply',
  stop: 'stop',
  cancel: 'stop',
  quiet: 'quiet',
  hush: 'quiet',
  mute: 'mute',
  noise: 'push', // "computer, noise mode"
  noisy: 'push',
  push: 'push', // "computer, push to talk"
  hands: 'handsfree', // "computer, hands free"
  whisper: 'soft', // "computer, whisper": you are talking low
  soft: 'soft',
  softly: 'soft',
  low: 'soft',
  normal: 'normal', // "computer, normal voice"
  train: 'train', // "computer, train mode": a low voice in a loud place. Said again, it goes off
  explain: 'explain', // "computer, explain": explains what is highlighted
  read: 'read', // "computer, read": reads out what is highlighted
  reading: 'reader', // "computer, reading mode": reads whatever you highlight, until said again
  reader: 'reader',
  learn: 'learn', // "computer, learn my voice"
  voice: 'voice', // "computer, voice only": only your voice is heard
  everyone: 'everyone', // "computer, everyone": anyone is heard again
  anyone: 'everyone',
};

// Languages that can follow "computer", to change what Gemini speaks and listens for.
const LANGUAGES: Record<string, string> = {
  english: 'en-US',
  spanish: 'es-US',
  french: 'fr-FR',
  german: 'de-DE',
  italian: 'it-IT',
  portuguese: 'pt-BR',
  hindi: 'hi-IN',
  bengali: 'bn-IN',
  tamil: 'ta-IN',
  telugu: 'te-IN',
  marathi: 'mr-IN',
  gujarati: 'gu-IN',
  odia: 'or-IN',
  japanese: 'ja-JP',
  korean: 'ko-KR',
  mandarin: 'cmn-CN',
  arabic: 'ar-XA',
  russian: 'ru-RU',
  dutch: 'nl-NL',
  polish: 'pl-PL',
  turkish: 'tr-TR',
  vietnamese: 'vi-VN',
  indonesian: 'id-ID',
  thai: 'th-TH',
};
// Other ways a language's name gets said or written down by the speech recognizer.
// The recognizer is listening for English when "Odia" is said, so it often writes down the
// nearest English it knows.
const ALIASES: Record<string, string> = {
  ...Object.fromEntries(
    ['oriya', 'odiya', 'oria', 'odea', 'orea', 'oriah', 'odiah', 'odya', 'odisha', 'udia', 'audia', 'audio', 'o dia', 'oh dia', 'oh dear'].map((heard) => [heard, 'odia']),
  ),
  chinese: 'mandarin',
};
export const ENGLISH: Language = { name: 'English', code: LANGUAGES.english };

// The speech recognizer may put a comma or a full stop after "computer". "Computer, speak
// Spanish" and "computer, typing mode" work as well as the bare word.
const ALL = [...Object.keys(WORDS), ...Object.keys(LANGUAGES), ...Object.keys(ALIASES)].join('|').replaceAll(' ', '[\\s,-]+');
export const COMMAND = new RegExp(`\\bcomputer[\\s.,!?:;-]*(?:(?:speak|language|mode)[\\s.,:-]+)?(${ALL})\\b`, 'i');

// While another language is set, the recognizer writes everything in that language, so
// "computer, English" comes out as, say, "କମ୍ପ୍ୟୁଟର, ଇଂରାଜୀ" and the pattern above never sees
// it. These are "computer" and "English" as those languages write them, so there is
// always a way back.
const COMPUTER_ELSEWHERE = [
  'computer', 'komputer', 'computadora', 'computador', 'ordenador',
  'କମ୍ପ୍ୟୁଟର', 'କମ୍ପ୍ୟୁଟର୍', 'କମ୍ପୁଟର', 'कंप्यूटर', 'कम्प्यूटर', 'कंप्युटर', 'कॉम्प्युटर', 'कम्प्युटर', 'কম্পিউটার', 'கம்ப்யூட்டர்', 'கம்பியூட்டர்',
  'కంప్యూటర్', 'કમ્પ્યુટર', 'કોમ્પ્યુટર', 'コンピューター', 'コンピュータ', '컴퓨터', '电脑', '電腦', '计算机', '計算機', 'كمبيوتر', 'كومبيوتر',
  'компьютер', 'คอมพิวเตอร์',
];
const ENGLISH_ELSEWHERE = [
  'english', 'inglés', 'ingles', 'anglais', 'englisch', 'inglese', 'inglês', 'engels', 'angielski', 'ingilizce', 'inggris', 'tiếng anh',
  'ଇଂରାଜୀ', 'ଇଂରାଜି', 'ଇଂଲିଶ', 'ଇଂଲିସ', 'ଇଙ୍ଗ୍ଲିଶ', 'ଇଂଗ୍ଲିଶ', 'अंग्रेज़ी', 'अंग्रेजी', 'इंग्लिश', 'इंग्रजी', 'ইংরেজি', 'ইংলিশ', 'ஆங்கிலம்', 'இங்கிலீஷ்', 'இங்கிலிஷ்',
  'ఇంగ్లీష్', 'ఇంగ్లిష్', 'ఆంగ్లం', 'અંગ્રેજી', 'ઇંગ્લિશ', '英語', '英语', '英文', 'イングリッシュ', '영어', '잉글리시', 'الإنجليزية', 'الانجليزية', 'إنجليزي', 'انجليزي', 'انجلش',
  'английский', 'инглиш', 'อังกฤษ', 'อิงลิช',
];
// Anything but letters may sit between the two words, and one short word such as "speak".
const BACK_TO_ENGLISH = new RegExp(`(?:${COMPUTER_ELSEWHERE.join('|')})[^\\p{L}\\p{M}]*(?:[\\p{L}\\p{M}]{1,8}[^\\p{L}\\p{M}]+)?(?:${ENGLISH_ELSEWHERE.join('|')})`, 'iu');

// The language with this English name ("Odia", "spanish"), if it is one of ours.
export function languageNamed(name: string): Language | undefined {
  const said = name.trim().toLowerCase();
  const word = ALIASES[said] ?? said;
  return word in LANGUAGES ? { name: word[0].toUpperCase() + word.slice(1), code: LANGUAGES[word] } : undefined;
}

// Finds a command in what was just heard. `rest` is whatever was said after it.
export function findCommand(heard: string): { command: Command; rest: string; language?: Language } | undefined {
  const found = heard.match(COMMAND);
  if (!found) {
    const back = heard.match(BACK_TO_ENGLISH);
    return back ? { command: 'language', rest: heard.slice(back.index! + back[0].length), language: ENGLISH } : undefined;
  }
  const said = found[1].toLowerCase().replace(/[\s,-]+/g, ' ');
  const word = ALIASES[said] ?? said;
  const rest = heard.slice(found.index! + found[0].length);
  if (word in LANGUAGES) {
    return { command: 'language', rest, language: { name: word[0].toUpperCase() + word.slice(1), code: LANGUAGES[word] } };
  }
  return { command: WORDS[word], rest };
}
