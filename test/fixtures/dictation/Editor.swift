import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let win = NSWindow(contentRect: NSRect(x: 140, y: 340, width: 520, height: 260), styleMask: [.titled, .closable], backing: .buffered, defer: false)
win.title = "Wick · 临时听写验收"
let view = NSTextView(frame: NSRect(x: 18, y: 139, width: 480, height: 92))
let user = NSTextField(frame: NSRect(x: 18, y: 78, width: 480, height: 32))
let secret = NSSecureTextField(frame: NSRect(x: 18, y: 25, width: 480, height: 32))
view.isEditable = true
view.isSelectable = true
view.isRichText = false
view.font = .systemFont(ofSize: 19)
user.placeholderString = "普通单行"
secret.placeholderString = "安全文本框"
for v in [view, user, secret] { win.contentView!.addSubview(v) }
func reply(_ s: String) { print(s); fflush(stdout) }
func reset() {
    view.isEditable = true
    view.string = "中文 🌏 示例原文"
    user.stringValue = "单行文本"
    secret.stringValue = ""
    win.makeFirstResponder(view)
    view.setSelectedRange((view.string as NSString).range(of: "示例"))
}
DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
    app.activate(ignoringOtherApps: true)
    win.makeKeyAndOrderFront(nil)
    reset()
    reply("ready")
}
DispatchQueue.global().async {
    while let cmd = readLine() {
        DispatchQueue.main.sync {
            switch cmd {
            case "quit": app.terminate(nil)
            case "reset": reset()
            case "change": view.string += "改变"
            case "move": view.setSelectedRange(NSRange(location: 0, length: 0))
            case "away": win.makeFirstResponder(user)
            case "back": win.makeFirstResponder(view)
            case "single": win.makeFirstResponder(user); user.currentEditor()?.selectedRange = NSRange(location: 0, length: 2)
            case "readonly": view.isEditable = false
            case "multi": view.selectedRanges = [NSValue(range: NSRange(location: 0, length: 1)), NSValue(range: NSRange(location: 6, length: 2))]
            case "secret": win.makeFirstResponder(secret)
            case "end": view.setSelectedRange(NSRange(location:(view.string as NSString).length, length: 0))
            case "read": reply(view.string + "|" + user.stringValue + "|" + String(secret.stringValue.count)); return
            default: reply("unknown"); return
            }
            reply("ok")
        }
    }
    DispatchQueue.main.async { app.terminate(nil) }
}
app.run()
