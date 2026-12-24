import AppKit
import ApplicationServices

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let target = Int32(CommandLine.arguments[1])!
let gate = DictationGate()
var held: DictationPress?
func reply(_ text: String) { print(text); fflush(stdout) }
func ownFixture() -> Bool {
    guard let front = NSWorkspace.shared.frontmostApplication else { return false }
    return front.processIdentifier == target && front.executableURL?.lastPathComponent == "WickDictationEditor"
}
reply(AXIsProcessTrusted() ? "trusted" : "untrusted")
DispatchQueue.global().async {
    while let cmd = readLine() {
        DispatchQueue.main.sync {
            if cmd == "quit" { app.terminate(nil); return }
            guard ownFixture() else { held = nil; reply("not-fixture"); return }
            switch cmd {
            case "begin":
                gate.revoke()
                let press = DictationPress(gate: gate, token: UUID().uuidString)
                held = press
                guard press.valid() else { reply("refused"); return }
                press.phase = .recording
                reply("eligible")
            case "revoke":
                gate.revoke()
                reply("revoked")
            case "end":
                if held?.phase == .recording { held?.phase = .released }
                guard ownFixture(), held?.appName == "WickDictationEditor" else { reply("wrong-editor"); return }
                let inserted = held?.insert("好") ?? false
                held = nil
                reply(inserted ? "inserted": "refused")
            default: reply("unknown")
            }
        }
    }
    DispatchQueue.main.async { app.terminate(nil) }
}
app.run()
