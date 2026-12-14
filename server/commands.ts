// "Computer" commands: the word "computer" followed by one command word. The server spots
// these in the transcript of your speech and acts on them itself, in every mode, so they
// do not depend on Gemini noticing them.

export type Mode = 'talk' | 'agent' | 'chrome' | 'typing';
export type Command = Mode | 'apply' | 'stop' | 'quiet' | 'mute' | 'language' | 'push' | 'handsfree';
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

// Finds a command in what was just heard. `rest` is whatever was said after it.
export function findCommand(heard: string): { command: Command; rest: string; language?: Language } | undefined {
  const found = heard.match(COMMAND);
  if (!found) return undefined;
  const said = found[1].toLowerCase().replace(/[\s,-]+/g, ' ');
  const word = ALIASES[said] ?? said;
  const rest = heard.slice(found.index! + found[0].length);
  if (word in LANGUAGES) {
    return { command: 'language', rest, language: { name: word[0].toUpperCase() + word.slice(1), code: LANGUAGES[word] } };
  }
  return { command: WORDS[word], rest };
}
