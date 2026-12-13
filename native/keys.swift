// Types into whatever app is in front, for typing mode. It stays running and takes one
// request per line on standard input, so there is no new process for every few words.
//
//   {"op":"type","text":"hello"}     types the text
//   {"op":"backspace","count":5}     presses Delete that many times
//   {"op":"return"}                  presses Return
//
// Each request gets one line back: {"app":"Terminal"} naming the app that was in front,
// or {"error":"..."}.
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

func reply(_ object: [String: String]) {
  let data = try! JSONSerialization.data(withJSONObject: object)
  FileHandle.standardOutput.write(data + Data([0x0A]))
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
