// Noise gate for the mic. Background sound is replaced with silence, so Gemini hears where
// your sentences start and stop, and only your voice can interrupt it. Four things are
// kept out:
//   - steady noise (a fan, a hum, a room): the gate learns its level and wants more than that
//   - beeps: a pure tone never opens the gate, however loud
//   - clicks, key presses, and bumps: sound has to last a moment before the gate opens
//   - quieter voices and music (a TV, people across the room): once it has heard you, a
//     sound has to be a fair fraction as loud as your voice
const OPEN_AT = 3; // times louder than the steady noise counts as a sound worth passing
const QUIETEST = 0.006; // never pass anything below this (full scale is 1)
const NEAR_VOICE = 0.3; // and at least this fraction of how loud your voice usually is
const ONSET = 3; // chunks in a row a sound must last before the gate opens (a chunk is 40 ms)
const HOLD = 12; // chunks kept open after the last loud one (about half a second)
// Noise mode is stricter, for places where the people around you are nearly as loud as you.
const STRICT_ROOM_CAP = 0.8; // of your level: the most the room's own loudness can ask for
const STRICT_NEAR_VOICE = 0.55; // a sound has to be over half as loud as you to open the gate
const STRICT_HOLD = 6; // and less of the room is let through after your last word
const STRICT_STAY = 0.6; // but once open, this fraction of the opening level keeps it open, so the soft ends of your words are kept
// Quiet voice is the other way: for talking low, in a place that is itself quiet.
const SOFT_OPEN_AT = 1.5; // only half as much again as the room's level is asked for
const SOFT_QUIETEST = 0.0005; // a whisper close to the mic is about 0.002
const SOFT_ONSET = 2; // a whisper wavers, so two chunks in a row are enough
const SOFT_HOLD = 20; // and it is kept open longer after each sound, so words that trail off are kept
const LEAD = ONSET + 2; // chunks from just before the gate opened that are sent too

// True for a beep or other pure tone: the wave crosses zero at an even pace. In a voice
// the gaps between crossings vary a lot.
function isTone(chunk) {
  const gaps = [];
  let last = -1;
  for (let i = 1; i < chunk.length; i++) {
    if (chunk[i - 1] < 0 && chunk[i] >= 0) {
      if (last >= 0) gaps.push(i - last);
      last = i;
    }
  }
  if (gaps.length < 6) return false;
  const mean = gaps.reduce((a, b) => a + b) / gaps.length;
  const spread = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
  return spread / mean < 0.2;
}

export function createGate() {
  let noise = 0.01; // running estimate of the steady background level
  let voice = 0; // how loud your voice usually is; 0 until it has been heard
  let run = 0; // loud chunks in a row
  let open = 0; // chunks left before closing
  let before = []; // the last few chunks heard while closed

  // Takes one chunk of 16-bit samples and returns the chunks to send in its place.
  // `strict` is noise mode. `yours` is false when the sound is known not to be you (noise
  // mode with the talk button off): the room is still measured, but nothing heard then
  // counts towards how loud your voice is. `soft` is quiet voice: how loud you usually
  // are is set aside, neither asked for nor changed, and it takes much less to be heard.
  return (chunk, strict = false, yours = true, soft = false) => {
    if (soft) yours = false;
    let sum = 0;
    for (const s of chunk) sum += s * s;
    const level = Math.sqrt(sum / chunk.length) / 0x8000;
    // In noise mode the room is loud for seconds at a time and would be taken for steady
    // noise, so once your level is known the room cannot push the bar past it.
    const room = strict && voice ? Math.min(noise * OPEN_AT, voice * STRICT_ROOM_CAP) : noise * OPEN_AT;
    const bar = soft ? Math.max(noise * SOFT_OPEN_AT, SOFT_QUIETEST) : Math.max(room, QUIETEST, voice * (strict ? STRICT_NEAR_VOICE : NEAR_VOICE));
    const tone = isTone(chunk);
    const loud = level > bar && !tone;
    const stay = strict && !soft && level > bar * STRICT_STAY && !tone;
    // The noise estimate falls quickly and rises slowly, and barely rises at all while you talk.
    noise = Math.max(0.0005, level < noise ? (noise + level) / 2 : noise + (level - noise) * (open ? 0.0005 : 0.02));
    run = loud ? run + 1 : 0;

    if (!yours) {
      // someone else: your level is neither learned from this nor forgotten during it
    } else if (open && loud) {
      voice += (level - voice) * 0.03; // follows your usual level; one shout barely moves it
    } else {
      voice *= 0.999; // forgets over about half a minute, in case you moved or speak more softly
    }

    if (loud && (open || run >= (soft ? SOFT_ONSET : ONSET))) {
      const out = open ? [chunk] : [...before, chunk];
      if (!voice && yours) voice = level;
      before = [];
      open = soft ? SOFT_HOLD : strict ? STRICT_HOLD : HOLD;
      return out;
    }
    if (open) {
      if (!stay) open--;
      return [chunk];
    }
    before.push(chunk);
    if (before.length > LEAD) before.shift();
    return [new Int16Array(chunk.length)];
  };
}
