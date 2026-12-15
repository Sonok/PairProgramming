// Browser side: captures the mic (and optionally the screen), streams them to the
// local server, and plays Gemini's audio.
import { createGate } from './gate.js';

const TAG_AUDIO = 1;
const TAG_VIDEO = 2;
const TAG_HIGHLIGHT = 3; // a close-up of the text highlighted on the screen
// The screen is sent only when it changes. Gemini needs a second or more to take in each
// frame, and a question waits behind any frames still queued, so a steady stream of
// frames of the same page makes every answer late.
const LOOK_MS = 250; // how often the screen is checked for changes
const FRAME_GAP_MS = 3000; // at least this long between sent frames
const FRAME_SETTLE_MS = 600; // the screen must hold still this long before it is sent...
const FRAME_FORCE_MS = 8000; // ...unless it never holds still (a video, steady typing)
// How different a thumbnail must be from the sent one (0 to 255, averaged). Low enough
// that highlighting a word or two counts; a blinking cursor stays well under it.
const CHANGED = 0.03;
const MOVING = 0.01; // how different from the last look counts as still moving
const FRAME_MAX = 1280; // longest side of a sent frame, in pixels
const STATUS_TEXT = {
  idle: 'Not started',
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  closed: 'Disconnected',
};

const $ = (id) => document.getElementById(id);
let ws, micStream, micSource, captureNode, captureCtx, playCtx, playback, loudness;
let running = false;
let bubble = null; // transcript paragraph currently being filled
let screenStream, screenVideo; // screenVideo is only used where frames can't be read directly
let frameBusy = false;
let lastFrame = 0; // when a frame was last sent
let lastLook = 0;
let changedAt = 0; // when the screen last moved
let shot; // the latest look at the screen, scaled for sending
let sharp; // the same look at full size, for the close-up of highlighted text
let seen, sent; // thumbnails of the latest look and of the frame Gemini has
let stale = false; // the screen differs from what Gemini has
let gate = createGate();
let muted = false; // nothing is spoken, typed, or done while this is on
let micOff = false; // muted with the button: the mic is not sent at all
let soft = false; // quiet voice: you are talking low, so less is asked of the mic and Gemini speaks quietly
const SOFT_LEVEL = 0.1; // a low voice is turned up to about this level before it is sent (a normal voice is 0.05 to 0.2)
const SOFT_MOST = 40; // but never by more than this many times
let canClean = false; // the server can take noise out of the mic itself
let softLevel = 0; // how loud your low voice has been lately
const SOFT_PLAYBACK = 0.3; // and how much Gemini's voice is turned down
// Turns a chunk of low speech up. How far depends on how low you have been talking, and
// changes slowly, so the words keep their shape.
function louder(chunk) {
  let sum = 0;
  for (const s of chunk) sum += s * s;
  const level = Math.sqrt(sum / chunk.length) / 0x8000;
  if (!level) return chunk; // silence stays silence
  // Follows your voice up quickly and down slowly, so the room between your words,
  // which is let through for a moment, does not get turned up as if it were you.
  softLevel = softLevel ? softLevel + (level - softLevel) * (level > softLevel ? 0.2 : 0.01) : level;
  const times = Math.min(SOFT_MOST, Math.max(1, SOFT_LEVEL / softLevel));
  return chunk.map((s) => Math.max(-0x8000, Math.min(0x7fff, s * times)));
}

// Opens the mic. Normally the browser cleans it up and leaves its level alone: automatic
// gain turns the room up whenever you stop talking, which makes background voices as loud
// as yours, and voiceIsolation is used where the browser has it. For quiet voice it is the
// other way round: noise removal takes a faint voice or a whisper for noise and removes
// it, so that is off, and the browser's own gain is on.
//
// Quiet voice, and train mode with it, wants the mic untouched when it can have it: the server
// takes the noise out itself, with a model that keeps a faint voice, and the browser
// doing it first only removes what that model needs.
const MICS = {
  normal: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false, voiceIsolation: true },
  soft: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true, voiceIsolation: false },
  raw: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false, voiceIsolation: false },
};
const train = () => soft && holdToTalk;
const micWanted = () => (soft ? (canClean ? 'raw' : train() ? 'normal' : 'soft') : 'normal');
const raw = () => soft && canClean; // the server cleans the mic and finds your voice in it
let micOpened = 'normal';
function openMic() {
  micOpened = micWanted();
  return navigator.mediaDevices.getUserMedia({ audio: MICS[micOpened] });
}

// Quiet voice was switched: the mic is opened again with the other settings.
async function reopenMic() {
  if (!micSource || micWanted() === micOpened) return;
  const next = await openMic();
  if (!running) return next.getTracks().forEach((t) => t.stop());
  micSource.disconnect();
  micStream.getTracks().forEach((t) => t.stop());
  micStream = next;
  micSource = captureCtx.createMediaStreamSource(next);
  micSource.connect(captureNode);
  gate = createGate(); // levels are different now; what was learned no longer holds
  softLevel = 0;
}
let voiceOnly = false; // only speech that sounds like you is heard
let holding = false; // in noise mode: you are being heard right now
let holdToTalk = false; // noise mode: the mic is heard only while the bar's button is on, or the right Option key is held

$('toggle').onclick = () => (running ? stop() : start().catch(fail));
$('hold').onclick = () => {
  ws?.send(JSON.stringify({ type: 'talk', holdToTalk: !holdToTalk }));
};
$('voice').onclick = () => ws?.send(JSON.stringify({ type: 'voice', on: !voiceOnly }));
let reader = false; // whatever you highlight is read aloud
$('reader').onclick = () => ws?.send(JSON.stringify({ type: 'reader', on: !reader }));
$('train').onclick = () => ws?.send(JSON.stringify({ type: 'train', on: !train() }));
$('soft').onclick = () => ws?.send(JSON.stringify({ type: 'soft', on: !soft }));
$('learn').onclick = () => ws?.send(JSON.stringify({ type: 'learn' }));
$('mute').onclick = () => {
  // The button is the full mute: the mic stops leaving the browser. Saying "mute"
  // keeps the mic on so that "unmute" can be heard.
  micOff = !muted;
  ws?.send(JSON.stringify({ type: 'mute', muted: !muted }));
};
$('share').onclick = () => (screenStream ? stopShare() : startShare().catch(shareFailed));

async function start() {
  running = true;
  $('toggle').textContent = 'Stop';
  $('toggle').className = 'stop';
  $('detail').hidden = true;
  setStatus('connecting');

  micStream = await openMic();
  $('mic').dataset.on = 'true';
  $('share').disabled = false;
  $('mute').disabled = false;
  $('hold').disabled = false;
  $('voice').disabled = $('learn').disabled = $('soft').disabled = $('reader').disabled = $('train').disabled = false;

  // Playback runs at 24 kHz, the rate of Gemini's audio.
  playCtx = new AudioContext({ sampleRate: 24000 });
  await playCtx.audioWorklet.addModule('worklets/playback.js');
  playback = new AudioWorkletNode(playCtx, 'pcm-playback');
  loudness = playCtx.createGain(); // Gemini's voice is turned down in quiet voice
  loudness.gain.value = soft ? SOFT_PLAYBACK : 1;
  playback.connect(loudness).connect(playCtx.destination);

  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => ws.send(JSON.stringify({ type: 'start' }));
  ws.onmessage = onServerMessage;
  ws.onclose = () => running && fail(new Error('Lost connection to the local server.'));

  // Capture runs at the mic's own rate; the worklet downsamples to 16 kHz.
  captureCtx = new AudioContext();
  await captureCtx.audioWorklet.addModule('worklets/capture.js');
  const capture = new AudioWorkletNode(captureCtx, 'pcm-capture');
  capture.port.onmessage = (e) => {
    showLevel(new Int16Array(e.data));
    // In quiet voice nothing is filtered here: the server cleans up what the mic heard and
    // finds your voice in what is left.
    for (const chunk of raw() ? [new Int16Array(e.data)] : gate(new Int16Array(e.data), holdToTalk, !holdToTalk || holding, soft)) {
      if (!micOff) sendBinary(TAG_AUDIO, performance.now() < deafUntil ? new ArrayBuffer(chunk.byteLength) : (soft && !raw() ? louder(chunk) : chunk).buffer);
    }
    // Screen sending is driven from here, not a timer: browsers slow timers down
    // in background tabs, and this page is usually in the background.
    if (screenVideo?.videoWidth) lookAt(screenVideo, screenVideo.videoWidth, screenVideo.videoHeight);
    sendFrame();
  };
  captureNode = capture;
  micSource = captureCtx.createMediaStreamSource(micStream);
  micSource.connect(capture);
}

function stop() {
  running = false;
  stopShare();
  setMuted(false);
  $('share').disabled = true;
  $('mute').disabled = true;
  $('hold').disabled = true;
  $('voice').disabled = $('learn').disabled = $('soft').disabled = $('reader').disabled = $('train').disabled = true;
  showSoft(false);
  showReader(false);
  showVoice({});
  holdToTalk = false;
  $('hold').textContent = 'Noise mode: off';
  $('hold').className = 'secondary';
  ws?.close();
  micStream?.getTracks().forEach((t) => t.stop());
  micSource = undefined;
  captureCtx?.close();
  playCtx?.close();
  $('toggle').textContent = 'Start';
  $('toggle').className = '';
  $('mic').dataset.on = 'false';
  $('level').style.width = '0';
  setStatus('idle');
  setMode('talk');
}

function fail(err) {
  stop();
  setStatus('closed');
  showDetail(err.name === 'NotAllowedError' ? 'Microphone permission was denied.' : err.message);
}

async function startShare() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
  if (!running) return stream.getTracks().forEach((t) => t.stop());
  screenStream = stream;
  const track = stream.getVideoTracks()[0];
  track.onended = stopShare; // the browser's own "Stop sharing" button
  $('share').textContent = 'Stop sharing';
  $('screen').dataset.on = 'true';
  $('sharing').hidden = false;
  shot = sharp = seen = sent = undefined;
  stale = false;

  if (window.MediaStreamTrackProcessor) {
    // Chrome and Edge: read frames straight off the track. Works in a background tab.
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    for (;;) {
      const { value: frame, done } = await reader.read();
      if (done) break;
      lookAt(frame, frame.displayWidth, frame.displayHeight);
      frame.close();
    }
  } else {
    screenVideo = document.createElement('video');
    screenVideo.muted = true;
    screenVideo.srcObject = stream;
    await screenVideo.play();
  }
}

function stopShare() {
  screenStream?.getTracks().forEach((t) => t.stop());
  if (screenStream && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'screen', on: false }));
  screenStream = screenVideo = shot = sharp = undefined;
  $('closeup').hidden = true;
  $('share').textContent = 'Share screen';
  $('screen').dataset.on = 'false';
  $('sharing').hidden = true;
}

function shareFailed(err) {
  stopShare();
  if (err.name !== 'NotAllowedError') showDetail(`Screen sharing failed: ${err.message}`); // NotAllowedError: you cancelled the picker
}

// Takes a look at the screen and works out whether it has changed since Gemini last saw it.
function lookAt(source, width, height) {
  const now = performance.now();
  if (now - lastLook < LOOK_MS) return;
  lastLook = now;
  // Compare a small copy first. The copies that get sent are only made when the screen
  // differs from what Gemini has, so an unchanged page costs almost nothing.
  const look = thumbnail(source);
  if (!seen || difference(look, seen) > MOVING) changedAt = now;
  seen = look;
  stale = !sent || difference(look, sent) > CHANGED;
  if (!stale) return;

  const scale = Math.min(1, FRAME_MAX / Math.max(width, height));
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  if (shot?.width !== w || shot.height !== h) shot = new OffscreenCanvas(w, h);
  shot.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, w, h);
  if (sharp?.width !== width || sharp.height !== height) sharp = new OffscreenCanvas(width, height);
  sharp.getContext('2d').drawImage(source, 0, 0);
}

// A small copy of the picture, for comparing. Small changes such as a blinking cursor
// or a ticking clock barely show in it, so they do not count as a new screen.
const thumb = new OffscreenCanvas(160, 90).getContext('2d', { willReadFrequently: true });
thumb.imageSmoothingQuality = 'high'; // average the screen down, rather than sampling a few of its pixels
function thumbnail(picture) {
  thumb.drawImage(picture, 0, 0, 160, 90);
  return thumb.getImageData(0, 0, 160, 90).data;
}

function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

// Finds text highlighted on the screen and returns a picture of just those words on white,
// or undefined if nothing is highlighted. Gemini can read a highlight in the full frame but
// cannot tell where it stops, so it gets the highlighted words by themselves as well.
// `small` is the scaled frame, used to find the highlight; `full` is the screen at full
// size, which the words are copied from so they stay sharp.
// The macOS text selection colour in light mode is about (179, 215, 255). A screen capture
// does not reproduce colours exactly, so this takes any pale blue near it: bright in blue,
// with green in between and red clearly lowest.
const isSelection = (r, g, b) => b > 215 && b - r > 40 && b - r < 110 && g - r > 15 && g - r < 62 && b - g > 15 && b - g < 68;
function highlighted(small, full) {
  const { width, height } = small;
  const pixels = small.getContext('2d').getImageData(0, 0, width, height).data;
  // For each row of the frame, where the selection colour starts and ends.
  const rows = [];
  for (let y = 0; y < height; y++) {
    let from = -1, to = -1, count = 0;
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      if (!isSelection(pixels[i], pixels[i + 1], pixels[i + 2])) continue;
      if (from < 0) from = x;
      to = x;
      count++;
    }
    rows.push(count >= 12 ? [Math.max(0, from - 3), Math.min(width - 1, to + 3)] : null);
  }
  // The tallest run of such rows is the highlight. Small gaps between lines are allowed.
  let best, start = -1, last = -1;
  for (let y = 0; y <= height + 5; y++) {
    if (rows[y]) {
      if (start < 0) start = y;
      last = y;
    } else if (start >= 0 && y - last > 4) {
      if (!best || last - start > best[1] - best[0]) best = [start, last];
      start = -1;
    }
  }
  if (!best || best[1] - best[0] < 6) return undefined;

  const [top, bottom] = best;
  let left = width, right = 0;
  for (let y = top; y <= bottom; y++) {
    if (!rows[y]) continue;
    left = Math.min(left, rows[y][0]);
    right = Math.max(right, rows[y][1]);
  }
  // Copy each row's highlighted stretch from the full-size screen. The rest stays white.
  const k = full.width / width;
  const pad = 10;
  const big = new OffscreenCanvas(Math.round((right - left + 1) * k) + 2 * pad, Math.round((bottom - top + 1) * k) + 2 * pad);
  const draw = big.getContext('2d');
  draw.fillStyle = 'white';
  draw.fillRect(0, 0, big.width, big.height);
  for (let y = top; y <= bottom; y++) {
    if (!rows[y]) continue;
    const sx = Math.floor(rows[y][0] * k), sy = Math.floor(y * k);
    const sw = Math.ceil((rows[y][1] + 1) * k) - sx, sh = Math.ceil((y + 1) * k) - sy;
    draw.drawImage(full, sx, sy, sw, sh, sx - Math.floor(left * k) + pad, sy - Math.floor(top * k) + pad, sw, sh);
  }
  if (big.width <= FRAME_MAX) return big;
  const fitted = new OffscreenCanvas(FRAME_MAX, Math.round((big.height * FRAME_MAX) / big.width));
  fitted.getContext('2d').drawImage(big, 0, 0, fitted.width, fitted.height);
  return fitted;
}

// Makes the next look count as new, for when Gemini may have missed the last frame.
function sendScreenAgain() {
  sent = undefined;
  lastLook = 0;
  stale = !!shot;
}

// Sends the latest look as a JPEG, if the screen has changed and has stopped moving.
async function sendFrame() {
  if (!shot || !stale || frameBusy || muted) return;
  const now = performance.now();
  if (sent) {
    const waited = now - lastFrame;
    if (waited < FRAME_GAP_MS) return;
    if (now - changedAt < FRAME_SETTLE_MS && waited < FRAME_FORCE_MS) return;
  }
  frameBusy = true;
  lastFrame = now;
  sent = seen;
  stale = false;
  const picture = shot;
  const closeUp = highlighted(shot, sharp);
  try {
    const jpeg = await picture.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
    sendBinary(TAG_VIDEO, await jpeg.arrayBuffer());

    const preview = $('preview');
    preview.width = 320;
    preview.height = Math.round((320 * picture.height) / picture.width);
    preview.getContext('2d').drawImage(picture, 0, 0, preview.width, preview.height);

    // The highlighted text goes right after the screen it is on, and is shown on the page.
    $('closeup').hidden = !closeUp;
    if (closeUp) {
      const blob = await closeUp.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      sendBinary(TAG_HIGHLIGHT, await blob.arrayBuffer());
      const shown = $('closeup-picture');
      shown.width = closeUp.width;
      shown.height = closeUp.height;
      shown.getContext('2d').drawImage(closeUp, 0, 0);
    }
  } finally {
    frameBusy = false;
  }
}

function sendBinary(tag, buffer) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  const msg = new Uint8Array(1 + buffer.byteLength);
  msg[0] = tag;
  msg.set(new Uint8Array(buffer), 1);
  ws.send(msg);
}

function onServerMessage(e) {
  if (typeof e.data !== 'string') return playback.port.postMessage(e.data, [e.data]); // Gemini audio
  const msg = JSON.parse(e.data);
  if (msg.type === 'status') {
    setStatus(msg.state);
    if (msg.state === 'connected') sendScreenAgain(); // a new connection may not have the last frame
    if (msg.state === 'closed') fail(new Error(msg.detail || 'Session closed.'));
  } else if (msg.type === 'interrupted') {
    playback.port.postMessage('clear'); // you started talking: cut the voice off now
    bubble = null;
  } else if (msg.type === 'transcript') {
    addTranscript(msg.role, msg.text);
  } else if (msg.type === 'turnComplete') {
    bubble = null;
  } else if (msg.type === 'claude') {
    addClaude(msg.agent, msg.kind, msg.text);
  } else if (msg.type === 'muted') {
    setMuted(msg.muted);
  } else if (msg.type === 'mode') {
    setMode(msg.mode);
    tones([msg.mode === 'typing' ? 990 : 520]); // one high note: typing has started; one middle note: another mode
  } else if (msg.type === 'reader') {
    showReader(msg.on);
  } else if (msg.type === 'soft') {
    canClean = !!msg.clean;
    showSoft(msg.on);
  } else if (msg.type === 'voice') {
    showVoice(msg);
  } else if (msg.type === 'voice-score') {
    // How alike the last speech was to your voice, so the pass mark can be judged.
    const score = msg.score === undefined ? 'too short' : msg.score.toFixed(2);
    $('voice').textContent = `Only my voice: on (${score}, ${msg.you ? 'you' : 'not you'})`;
    $('voice').className = msg.you ? '' : 'secondary';
  } else if (msg.type === 'ack') {
    acknowledge(msg.text, msg.aloud);
  } else if (msg.type === 'talk') {
    if (msg.holdToTalk !== holdToTalk) tones([msg.holdToTalk ? 780 : 520]);
    holdToTalk = msg.holdToTalk;
    holding = !!msg.holding;
    showTrain();
    $('hold').textContent = holdToTalk ? (msg.holding ? 'Noise mode: listening…' : 'Noise mode: not listening') : 'Noise mode: off';
    $('hold').className = holdToTalk && msg.holding ? '' : 'secondary';
    if (msg.unavailable) showDetail('Noise mode needs the typing helper. Run bin/pair restart to build it.');
  } else if (msg.type === 'language') {
    addClaude('memory', 'step', `Language — ${msg.name}`);
    tones([520]);
  } else if (msg.type === 'workspace') {
    $('workspace').textContent = `in ${msg.path}`;
  }
}

function setStatus(state) {
  $('status').dataset.state = state;
  $('status').textContent = STATUS_TEXT[state];
}

function setMuted(value) {
  muted = value;
  if (!muted) micOff = false;
  if (!muted) sendScreenAgain(); // the screen may have changed while muted
  if (muted) playback?.port.postMessage('clear'); // cut off anything being said
  $('mute').textContent = muted ? 'Unmute' : 'Mute';
  $('mute').className = muted ? 'stop' : 'secondary';
  $('mode').dataset.muted = muted;
  setMode($('mode').dataset.mode);
}

function setMode(mode) {
  $('mode').dataset.mode = mode;
  const name = { talk: 'Talk mode', agent: 'Agent mode', chrome: 'Chrome mode', typing: 'Typing mode' }[mode];
  $('mode').textContent = muted ? `Muted (${name.toLowerCase()})` : name;
}

// Says back what a command did. The mode label jumps, and with `aloud` the words are
// spoken by the browser, which works while muted and in typing mode, when Gemini is not
// heard. The mic is sent as silence while it speaks, so its voice is not taken for yours.
let deafUntil = 0;
function acknowledge(text, aloud) {
  $('mode').animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 500, easing: 'ease-out' });
  if (!aloud || !window.speechSynthesis) return;
  const say = new SpeechSynthesisUtterance(text);
  say.rate = 1.15;
  say.volume = soft ? 0.4 : 1;
  say.onstart = () => (deafUntil = performance.now() + 4000);
  say.onend = say.onerror = () => (deafUntil = performance.now() + 250);
  speechSynthesis.cancel(); // only the latest command is worth hearing
  speechSynthesis.speak(say);
}

function showReader(on) {
  reader = on;
  $('reader').textContent = `Read highlights: ${on ? 'on' : 'off'}`;
  $('reader').className = on ? '' : 'secondary';
}

function showTrain() {
  $('train').textContent = `Train mode: ${train() ? 'on' : 'off'}`;
  $('train').className = train() ? '' : 'secondary';
  reopenMic().catch(fail);
}

function showSoft(on) {
  soft = on;
  showTrain();
  loudness?.gain.setTargetAtTime(soft ? SOFT_PLAYBACK : 1, playCtx.currentTime, 0.05);
  $('soft').textContent = `Quiet voice: ${soft ? 'on' : 'off'}`;
  $('soft').className = soft ? '' : 'secondary';
}

function showVoice({ available = true, learned = false, on = false, learning }) {
  voiceOnly = on;
  $('voice').textContent = `Only my voice: ${on ? 'on' : 'off'}`;
  $('voice').className = on ? '' : 'secondary';
  $('learn').textContent = learning !== undefined ? `Learning… ${Math.round(learning * 100)}%` : learned ? 'Learn my voice again' : 'Learn my voice';
  if (!available) showDetail('Voice recognition needs its model. Run bin/pair restart to download it.');
}

function showDetail(text) {
  $('detail').textContent = text;
  $('detail').hidden = false;
}

function showLevel(samples) {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / samples.length) / 0x8000;
  $('level').style.width = `${Math.min(100, rms * 400)}%`;
}

function addTranscript(role, text) {
  const box = $('transcript');
  box.querySelector('.empty')?.remove();
  if (!bubble || bubble.dataset.role !== role) {
    bubble = document.createElement('p');
    bubble.dataset.role = role;
    bubble.className = role;
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = role === 'user' ? 'You' : 'Gemini';
    bubble.append(who, document.createTextNode(''));
    box.append(bubble);
  }
  bubble.lastChild.textContent += text;
  box.scrollTop = box.scrollHeight;
}

// One line per thing Claude does: the task, each file it touches, and the outcome.
function addClaude(agent, kind, text) {
  const box = $('claude');
  box.querySelector('.empty')?.remove();
  const line = document.createElement('p');
  line.className = kind;
  const label = { start: { browser: 'Browser task', typing: 'Typing' }[agent] ?? 'Writing task', step: '', done: 'Done', error: 'Failed' }[kind];
  if (label) {
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = label;
    line.append(who);
  }
  line.append(document.createTextNode(text));
  box.append(line);
  box.scrollTop = box.scrollHeight;
  if ((kind === 'done' || kind === 'error') && agent !== 'typing') chime(kind === 'done');
}

// A short tone when Claude finishes a task, so you know without watching: two rising
// notes for done, one low note for failed.
function chime(ok) {
  tones(ok ? [660, 880] : [220]);
}

function tones(pitches) {
  if (!playCtx || muted) return;
  pitches.forEach((pitch, i) => {
    const tone = playCtx.createOscillator();
    const volume = playCtx.createGain();
    const at = playCtx.currentTime + i * 0.14;
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.12, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
    tone.connect(volume).connect(playCtx.destination);
    tone.start(at);
    tone.stop(at + 0.25);
  });
}
