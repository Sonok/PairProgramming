// Types into whatever app is in front, for typing mode. It stays running and takes one
// request per line on standard input, so there is no new process for every few words.
//
//   {"op":"type","text":"hello"}     types the text
//   {"op":"backspace","count":5}     presses Delete that many times
//   {"op":"return"}                  presses Return
//
// Each request gets one line back: {"app":"Terminal"} naming the app that was in front,
// or {"error":"..."}.
//
// It also watches the right Option key, for hold-to-talk, and writes {"hold":true} when
// it goes down and {"hold":false} when it comes up, whichever app is in front.
import AppKit
import ApplicationServices

let source = CGEventSource(stateID: .hidSystemState)

func press(_ key: CGKeyCode, text: [UniChar]? = nil) {
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: down) else { continue }
    event.flags = [] // whatever modifier keys are held must not turn this into a shortcut
    if let text { event.keyboardSetUnicodeString(stringLength: text.count, unicodeString: text) }
    event.post(tap: .cghidEventTap)
  }
  usleep(1500) // apps drop keys that arrive with no gap at all
}

let output = NSLock() // two threads write lines; each line must go out whole
func write(_ object: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: object)
  output.lock()
  FileHandle.standardOutput.write(data + Data([0x0A]))
  output.unlock()
}
func reply(_ object: [String: String]) { write(object) }

// Hold-to-talk: look at the right Option key 40 times a second and report changes.
let RIGHT_OPTION: CGKeyCode = 61
Thread.detachNewThread {
  var held = false
  while true {
    // Either sign will do: the key itself reads as down, or the modifier flags say Option
    // is held and that it is the right-hand one (0x40 is the right Option bit).
    let flags = CGEventSource.flagsState(.combinedSessionState).rawValue
    let now = CGEventSource.keyState(.combinedSessionState, key: RIGHT_OPTION) || (flags & 0x80000 != 0 && flags & 0x40 != 0)
    if now != held {
      held = now
      write(["hold": held])
    }
    usleep(25_000)
  }
}

while let line = readLine() {
  guard let request = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
        let op = request["op"] as? String else {
    reply(["error": "bad request"])
    continue
  }
  if op == "check" {
    reply(["app": AXIsProcessTrusted() ? "ok" : ""])
    continue
  }
  guard AXIsProcessTrusted() else {
    reply(["error": "not allowed"])
    continue
  }
  let app = NSWorkspace.shared.frontmostApplication?.localizedName ?? ""
  switch op {
  case "type":
    // One character per key press: some apps keep only the first character of a longer one.
    for character in (request["text"] as? String ?? "") { press(0, text: Array(String(character).utf16)) }
  case "backspace":
    for _ in 0..<max(0, request["count"] as? Int ?? 0) { press(51) }
  case "return":
    press(36)
  default:
    reply(["error": "unknown op"])
    continue
  }
  reply(["app": app])
}
