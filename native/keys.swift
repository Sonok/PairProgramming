// Types into whatever app is in front, for typing mode. It stays running and takes one
// request per line on standard input, so there is no new process for every few words.
//
//   {"op":"type","text":"hello"}     types the text
//   {"op":"backspace","count":5}     presses Delete that many times
//   {"op":"return"}                  presses Return
//
//   {"op":"selection","copy":true}  replies {"text":"..."}: the text highlighted in the app in front
//
// Each other request gets one line back: {"app":"Terminal"} naming the app that was in front,
// or {"error":"..."}.
//
// For push-to-talk it also shows a small bar at the bottom of the screen, with a button
// you click to be heard and click again to stop, and watches the right Option key, which
// does the same for as long as it is held:
//
//   {"op":"bar","show":true}         shows or hides the bar (no reply)
//   {"op":"flash","text":"Muted"}    shows the words above it for a moment (no reply)
//
// It writes {"hold":true} when you start being heard and {"hold":false} when you stop,
// whichever app is in front, and {"bar":false} when you hide the bar yourself.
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

// The text highlighted in the app in front, or "" if there is none. Apps are asked for it
// directly first. Many (most browsers) do not answer, and with `copy` set those are sent
// Command-C instead, after which the clipboard is put back as it was.
func selectedText(copy: Bool) -> String {
  var focused: CFTypeRef?
  if AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedUIElementAttribute as CFString, &focused) == .success, let focused {
    var value: CFTypeRef?
    if AXUIElementCopyAttributeValue(focused as! AXUIElement, kAXSelectedTextAttribute as CFString, &value) == .success,
       let text = value as? String, !text.isEmpty {
      return text
    }
  }
  guard copy else { return "" }
  let board = NSPasteboard.general
  let before = board.changeCount
  let saved: [[NSPasteboard.PasteboardType: Data]] = (board.pasteboardItems ?? []).map { item in
    Dictionary(uniqueKeysWithValues: item.types.compactMap { type in item.data(forType: type).map { (type, $0) } })
  }
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: source, virtualKey: 8, keyDown: down) else { continue } // 8 is C
    event.flags = .maskCommand
    event.post(tap: .cghidEventTap)
  }
  for _ in 0..<30 where board.changeCount == before { usleep(10_000) } // up to 0.3 s for the app to copy
  guard board.changeCount != before else { return "" }
  let text = board.string(forType: .string) ?? ""
  board.clearContents()
  board.writeObjects(saved.map { types in
    let item = NSPasteboardItem()
    for (type, data) in types { item.setData(data, forType: type) }
    return item
  })
  return text
}

let output = NSLock() // two threads write lines; each line must go out whole
func write(_ object: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: object)
  output.lock()
  FileHandle.standardOutput.write(data + Data([0x0A]))
  output.unlock()
}
func reply(_ object: [String: String]) { write(object) }

// Push-to-talk. You are heard while the bar's button is switched on, or while the right
// Option key is held.
let RIGHT_OPTION: CGKeyCode = 61
let state = NSLock()
var keyDown = false
var talkOn = false
var reported = false
func heard(key: Bool? = nil, talk: Bool? = nil) {
  state.lock()
  if let key { keyDown = key }
  if let talk { talkOn = talk }
  let now = keyDown || talkOn
  let changed = now != reported
  reported = now
  state.unlock()
  guard changed else { return }
  write(["hold": now])
  DispatchQueue.main.async { bar.show(listening: now) }
}

// The bar: a small dark pill at the bottom centre of the screen, above every other
// window. Clicking it does not take the keyboard away from the app you are in, and it is
// left out of screen sharing, so Gemini is not sent a new picture every time it changes.
final class Bar: NSObject {
  private var panel: NSPanel?
  private let talk = NSButton(title: "", target: nil, action: nil)

  func set(visible: Bool) {
    if visible {
      let panel = self.panel ?? build()
      self.panel = panel
      show(listening: reported)
      panel.orderFrontRegardless()
    } else {
      panel?.orderOut(nil)
      heard(talk: false) // with no button to show it, nothing is left switched on
    }
  }

  func show(listening: Bool) {
    let title = listening ? "●  Listening. Click to stop" : "Click to talk"
    talk.attributedTitle = NSAttributedString(string: title, attributes: [
      .foregroundColor: NSColor.white, .font: NSFont.systemFont(ofSize: 14, weight: .semibold),
    ])
    talk.layer?.backgroundColor = (listening ? NSColor(red: 0.85, green: 0.19, blue: 0.15, alpha: 1) : NSColor(white: 0.26, alpha: 1)).cgColor
  }

  @objc private func toggle() {
    state.lock()
    let on = !talkOn
    state.unlock()
    heard(talk: on)
  }

  @objc private func hide() {
    set(visible: false)
    write(["bar": false])
  }

  private func build() -> NSPanel {
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 330, height: 50), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.level = .statusBar
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.isMovableByWindowBackground = true // drag it anywhere
    panel.hidesOnDeactivate = false
    if ProcessInfo.processInfo.environment["PAIR_BAR_IN_CAPTURES"] == nil { panel.sharingType = .none }

    talk.target = self
    talk.action = #selector(toggle)
    talk.isBordered = false
    talk.wantsLayer = true
    talk.layer?.cornerRadius = 17
    talk.widthAnchor.constraint(equalToConstant: 240).isActive = true
    talk.heightAnchor.constraint(equalToConstant: 34).isActive = true

    let hide = NSButton(title: "", target: self, action: #selector(hide))
    hide.isBordered = false
    hide.attributedTitle = NSAttributedString(string: "Hide", attributes: [
      .foregroundColor: NSColor(white: 0.7, alpha: 1), .font: NSFont.systemFont(ofSize: 12),
    ])

    let row = NSStackView(views: [talk, hide])
    row.orientation = .horizontal
    row.spacing = 12
    row.edgeInsets = NSEdgeInsets(top: 8, left: 8, bottom: 8, right: 16)
    row.wantsLayer = true
    row.layer?.backgroundColor = NSColor(white: 0.09, alpha: 0.94).cgColor
    row.layer?.cornerRadius = 25
    panel.contentView = row

    // Bottom centre, just above the Dock.
    if let screen = NSScreen.main {
      panel.setFrameOrigin(NSPoint(x: screen.frame.midX - panel.frame.width / 2, y: screen.visibleFrame.minY + 14))
    }
    return panel
  }
}
let bar = Bar()

// A few words in large type at the bottom centre of the screen, gone after a moment: what
// a spoken command just did. It cannot be clicked and is left out of screen sharing.
final class Toast {
  private var panel: NSPanel?
  private let label = NSTextField(labelWithString: "")
  private var shown = 0

  func flash(_ text: String) {
    let panel = self.panel ?? build()
    self.panel = panel
    label.stringValue = text
    let size = NSSize(width: label.intrinsicContentSize.width + 56, height: 52)
    if let screen = NSScreen.main {
      panel.setFrame(NSRect(x: screen.frame.midX - size.width / 2, y: screen.visibleFrame.minY + 76, width: size.width, height: size.height), display: true)
    }
    panel.alphaValue = 1
    panel.orderFrontRegardless()
    shown += 1
    let this = shown
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) {
      guard this == self.shown else { return } // a later one is showing
      NSAnimationContext.runAnimationGroup({ $0.duration = 0.3; panel.animator().alphaValue = 0 }, completionHandler: {
        if this == self.shown { panel.orderOut(nil) }
      })
    }
  }

  private func build() -> NSPanel {
    let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.level = .statusBar
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    if ProcessInfo.processInfo.environment["PAIR_BAR_IN_CAPTURES"] == nil { panel.sharingType = .none }
    label.font = .systemFont(ofSize: 20, weight: .semibold)
    label.textColor = .white
    label.alignment = .center
    label.translatesAutoresizingMaskIntoConstraints = false
    let back = NSView()
    back.wantsLayer = true
    back.layer?.backgroundColor = NSColor(red: 0.10, green: 0.35, blue: 0.85, alpha: 0.96).cgColor
    back.layer?.cornerRadius = 26
    back.addSubview(label)
    label.centerXAnchor.constraint(equalTo: back.centerXAnchor).isActive = true
    label.centerYAnchor.constraint(equalTo: back.centerYAnchor).isActive = true
    panel.contentView = back
    return panel
  }
}
let toast = Toast()

Thread.detachNewThread {
  while true {
    // Either sign will do: the key itself reads as down, or the modifier flags say Option
    // is held and that it is the right-hand one (0x40 is the right Option bit).
    let flags = CGEventSource.flagsState(.combinedSessionState).rawValue
    let now = CGEventSource.keyState(.combinedSessionState, key: RIGHT_OPTION) || (flags & 0x80000 != 0 && flags & 0x40 != 0)
    heard(key: now)
    usleep(25_000)
  }
}

// Requests are read on their own thread; the main thread belongs to the bar.
Thread.detachNewThread {
while let line = readLine() {
  guard let request = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
        let op = request["op"] as? String else {
    reply(["error": "bad request"])
    continue
  }
  if op == "bar" {
    let show = request["show"] as? Bool ?? false
    DispatchQueue.main.async { bar.set(visible: show) }
    continue
  }
  if op == "selection" {
    guard AXIsProcessTrusted() else { reply(["error": "not allowed"]); continue }
    reply(["text": selectedText(copy: request["copy"] as? Bool ?? false)])
    continue
  }
  if op == "flash" {
    let text = request["text"] as? String ?? ""
    DispatchQueue.main.async { toast.flash(text) }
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
exit(0) // the server closed the pipe
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory) // no Dock icon, no menu bar
app.run()
