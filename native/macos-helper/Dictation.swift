import AppKit
import ApplicationServices
import CryptoKit
import Carbon.HIToolbox

// The request reader can revoke a pending insert while the main thread is blocked on AX.
final class DictationGate {
    private let lock = NSLock()
    private var epoch: UInt64 = 0

    func revoke() {
        lock.lock()
        epoch &+= 1
        lock.unlock()
    }

    func current() -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        return epoch
    }
}

private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}

private func element(_ root: AXUIElement, _ name: String, _ pid: pid_t) -> AXUIElement? {
    guard let raw = attribute(root, name), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
    let result = raw as! AXUIElement
    var owner: pid_t = 0
    guard AXUIElementGetPid(result, &owner) == .success, owner == pid else { return nil }
    return result
}

private func selection(_ raw: CFTypeRef?) -> NSRange? {
    guard let raw, CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
    let ax = raw as! AXValue
    var range = CFRange()
    guard AXValueGetType(ax) == .cfRange, AXValueGetValue(ax, .cfRange, &range),
          range.location >= 0, range.location <= 1_000_000, range.length >= 0, range.length <= 1_000_000 else { return nil }
    return NSRange(location: range.location, length: range.length)
}

private struct Editor {
    let pid: pid_t
    let app: AXUIElement
    let window: AXUIElement
    let field: AXUIElement
    let range: NSRange
    let digest: SHA256.Digest

    static func focused() -> Editor? {
        guard AXIsProcessTrusted(), !IsSecureEventInputEnabled(), let front = NSWorkspace.shared.frontmostApplication, front.isActive else { return nil }
        let pid = front.processIdentifier
        guard pid > 0, pid != getppid(), pid != getpid() else { return nil }
        let app = AXUIElementCreateApplication(pid)
        guard AXUIElementSetMessagingTimeout(app, 0.08) == .success,
              let window = element(app, kAXFocusedWindowAttribute, pid),
              let field = element(app, kAXFocusedUIElementAttribute, pid),
              AXUIElementSetMessagingTimeout(field, 0.08) == .success,
              let owner = element(field, kAXWindowAttribute, pid), CFEqual(owner, window),
              attribute(field, kAXFocusedAttribute) as? Bool == true,
              let role = attribute(field, kAXRoleAttribute) as? String,
              role == kAXTextAreaRole || role == kAXTextFieldRole else { return nil }

        // NSTextView omits AXEnabled. Plain NSTextField omits subrole and multiple ranges.
        // Accept only unsupported attributes, never timeouts, denied access or explicit false.
        var enabled: CFTypeRef?
        let enabledStatus = AXUIElementCopyAttributeValue(field, kAXEnabledAttribute as CFString, &enabled)
        guard (enabledStatus == .success && enabled as? Bool == true)
              || (role == kAXTextAreaRole && enabledStatus == .attributeUnsupported) else { return nil }
        var subrole: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(field, kAXSubroleAttribute as CFString, &subrole)
        guard status == .attributeUnsupported || status == .noValue ||
              (status == .success && subrole as? String == kAXSearchFieldSubrole) else { return nil }
        var writable = DarwinBoolean(false)
        guard AXUIElementIsAttributeSettable(field, kAXSelectedTextAttribute as CFString, &writable) == .success,
              writable.boolValue,
              let range = selection(attribute(field, kAXSelectedTextRangeAttribute)) else { return nil }
        var selections: CFTypeRef?
        let result = AXUIElementCopyAttributeValue(field, kAXSelectedTextRangesAttribute as CFString, &selections)
        if role != kAXTextFieldRole || result != .attributeUnsupported {
            guard result == .success, let ranges = selections as? [CFTypeRef],
                  ranges.count == 1, selection(ranges[0]) == range else { return nil }
        }
        guard let value = attribute(field, kAXValueAttribute) as? String,
              value.utf16.count <= 1_000_000, Range(range, in: value) != nil else { return nil }
        return Editor(pid: pid, app: app, window: window, field: field, range: range,
                      digest: SHA256.hash(data: Data(value.utf8)))
    }

    func matchesFocus() -> Bool {
        guard let current = Editor.focused() else { return false }
        return pid == current.pid && CFEqual(window, current.window) && CFEqual(field, current.field)
            && range == current.range && digest == current.digest
    }
}

final class DictationPress {
    enum Phase { case preparing, recording, released }
    let token: String
    let appName: String
    var phase = Phase.preparing
    private let editor: Editor?
    private let epoch: UInt64
    private let gate: DictationGate
    private let started = ProcessInfo.processInfo.systemUptime
    private var observer: AXObserver?
    private var activation: NSObjectProtocol?
    private var changed = false

    init(gate: DictationGate, token: String) {
        self.token = token
        self.gate = gate
        epoch = gate.current()
        let front = NSWorkspace.shared.frontmostApplication
        appName = String((front?.localizedName ?? "App").prefix(100))
        editor = Editor.focused()
        guard let editor, editor.pid == front?.processIdentifier else { return }
        var watch: AXObserver?
        guard AXObserverCreate(editor.pid, { _, _, _, ref in
            if let ref { Unmanaged<DictationPress>.fromOpaque(ref).takeUnretainedValue().changed = true }
        }, &watch) == .success, let watch else { return }
        let ref = Unmanaged.passUnretained(self).toOpaque()
        for (target, name) in [(editor.app, kAXFocusedWindowChangedNotification),
                               (editor.app, kAXFocusedUIElementChangedNotification),
                               (editor.field, kAXSelectedTextChangedNotification),
                               (editor.field, kAXValueChangedNotification)] {
            guard AXObserverAddNotification(watch, target, name as CFString, ref) == .success else { return }
        }
        observer = watch
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(watch), .commonModes)
        activation = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.changed = true }
    }

    deinit {
        if let observer { CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes) }
        if let activation { NSWorkspace.shared.notificationCenter.removeObserver(activation) }
    }

    func valid() -> Bool {
        guard observer != nil, !changed, editor?.matchesFocus() == true else { return false }
        let elapsed = ProcessInfo.processInfo.systemUptime - started
        guard elapsed < 75, gate.current() == epoch, AXIsProcessTrusted(), !IsSecureEventInputEnabled() else { return false }
        return [CGEventType.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown].allSatisfy {
            CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) > elapsed
        }
    }

    func insert(_ text: String) -> Bool {
        guard phase == .released, let editor, valid(),
              let current = attribute(editor.field, kAXValueAttribute) as? String,
              SHA256.hash(data: Data(current.utf8)) == editor.digest,
              let range = Range(editor.range, in: current) else { return false }
        let expected = current.replacingCharacters(in: range, with: text)
        guard valid(), gate.current() == epoch, AXUIElementSetAttributeValue(editor.field, kAXSelectedTextAttribute as CFString, text as CFString) == .success,
              let actual = attribute(editor.field, kAXValueAttribute) as? String else { return false }
        return actual.utf16.elementsEqual(expected.utf16)
    }
}
