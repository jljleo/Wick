import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ScreenCaptureKit

/// Native screen capture, accessibility tree and synthetic input for desktop control.
/// All commands arrive on the main thread; replies go through the shared NDJSON writer.
final class DesktopControl: NSObject {
    typealias Emit = ([String: Any]) -> Void
    typealias EmitAsync = ([String: Any]) -> Void
    typealias Respond = (String, Any) -> Void
    typealias RespondError = (String, String, String) -> Void

    private let emit: Emit
    private let emitAsync: EmitAsync
    private let respond: Respond
    private let respondError: RespondError

    private var frontmost: NSRunningApplication?
    private var workspaceObserver: NSObjectProtocol?
    private var elementStore: [Int: [String: AXUIElement]] = [:]
    private var sentinelTap: CFMachPort?
    private var sentinelSource: CFRunLoopSource?
    /// Process-unique tag; generated once so a re-armed tap keeps ignoring its own synthetic events.
    private let sentinelUserData: Int64 = {
        var value: Int64 = 0
        while value == 0 { value = Int64.random(in: Int64.min...Int64.max) }
        return value
    }()
    private var takeoverThreshold: CGFloat = 16
    private var lastPointer: CGPoint?
    private var sentinelActive = false
    private let abortLock = NSLock()
    private var actionAborted = false
    private var pendingAborts = 0

    private static let interactiveRoles: Set<String> = [
        "AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXComboBox", "AXMenuButton",
        "AXMenuItem", "AXLink", "AXTextField", "AXTextArea", "AXSearchField", "AXSlider",
        "AXTab", "AXTabGroup", "AXRow", "AXCell", "AXIncrementor", "AXDisclosureTriangle",
    ]

    init(
        emit: @escaping Emit,
        emitAsync: @escaping EmitAsync,
        respond: @escaping Respond,
        respondError: @escaping RespondError
    ) {
        self.emit = emit
        self.emitAsync = emitAsync
        self.respond = respond
        self.respondError = respondError
        super.init()
        trackFrontmostApplication()
    }

    deinit {
        if let workspaceObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(workspaceObserver)
        }
    }

    func capabilities() -> [String] {
        var result = ["desktop_control"]
        if #available(macOS 14.0, *) {
            result.append("screen_capture")
        }
        return result
    }

    /// Returns true when the command was one of ours.
    func handle(_ command: String, _ request: [String: Any], id: String) -> Bool {
        switch command {
        case "get_desktop_permissions":
            respond(id, permissionsPayload())
        case "get_frontmost_context":
            respond(id, frontmostContext(includeSelectedText: request["includeSelectedText"] as? Bool ?? false) as Any)
        case "capture_screen":
            handleCapture(request, id: id)
        case "observe_ax":
            handleObserve(request, id: id)
        case "desktop_open":
            handleOpen(request, id: id)
        case "desktop_ax_action":
            handleAxAction(request, id: id)
        case "desktop_click":
            handleClick(request, id: id)
        case "desktop_type":
            handleType(request, id: id)
        case "desktop_scroll":
            handleScroll(request, id: id)
        case "set_takeover_sentinel":
            let active = request["active"] as? Bool ?? false
            setSentinel(active: active, threshold: request["moveThresholdPt"] as? Double)
            if active && !sentinelActive {
                respondError(id, "sentinel_unavailable", "takeover sentinel unavailable: failed to install CGEvent tap")
            } else {
                respond(id, ["active": sentinelActive])
            }
        case "abort_desktop_control":
            completeQueuedAbort()
            stopSentinel()
            respond(id, ["flushed": 0])
        default:
            return false
        }
        return true
    }

    /// Called from the read loop (not the main queue) so a long typing/click sequence can be stopped.
    func preempt(_ line: String) {
        if line.contains("abort_desktop_control") {
            abortLock.lock()
            pendingAborts += 1
            actionAborted = true
            abortLock.unlock()
        }
    }

    private func markAborted() {
        abortLock.lock()
        actionAborted = true
        abortLock.unlock()
    }

    private func completeQueuedAbort() {
        abortLock.lock()
        if pendingAborts > 0 { pendingAborts -= 1 }
        actionAborted = pendingAborts > 0
        abortLock.unlock()
    }

    private var isAborted: Bool {
        abortLock.lock()
        defer { abortLock.unlock() }
        return actionAborted || pendingAborts > 0
    }

    private func clearAbort() {
        abortLock.lock()
        // Never wipe a queued abort_desktop_control that arrived in stdin before this command ran.
        actionAborted = pendingAborts > 0
        abortLock.unlock()
    }

    /// Called from `finish()` so quitting never leaves a live event tap behind.
    func shutdown() {
        stopSentinel()
    }

    // MARK: - Permissions

    private func permissionState(_ granted: Bool) -> String {
        granted ? "granted" : "denied"
    }

    private func permissionsPayload() -> [String: Any] {
        let screenRecording: Bool
        if #available(macOS 10.15, *) {
            screenRecording = CGPreflightScreenCaptureAccess()
        } else {
            screenRecording = false
        }
        return [
            "screenRecording": permissionState(screenRecording),
            "accessibility": permissionState(AXIsProcessTrusted()),
        ]
    }

    // MARK: - Frontmost application

    private func trackFrontmostApplication() {
        if let current = NSWorkspace.shared.frontmostApplication, current.processIdentifier != getpid() {
            frontmost = current
        }
        workspaceObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard
                let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
                app.processIdentifier != getpid()
            else { return }
            self?.frontmost = app
        }
    }

    private func frontmostContext(includeSelectedText: Bool) -> [String: Any]? {
        guard let app = frontmost ?? NSWorkspace.shared.frontmostApplication, app.processIdentifier != getpid() else {
            return nil
        }
        let element = applicationElement(pid: app.processIdentifier)
        var context: [String: Any] = [
            "appName": app.localizedName ?? "Unknown",
            "bundleId": app.bundleIdentifier ?? NSNull(),
            "pid": Int(app.processIdentifier),
            "windowTitle": NSNull(),
            "windowId": NSNull(),
            "selectedText": NSNull(),
        ]
        if let window = elementAttribute(element, kAXFocusedWindowAttribute) {
            context["windowTitle"] = stringAttribute(window, kAXTitleAttribute) ?? NSNull()
            context["windowId"] = focusedWindowID(window, pid: app.processIdentifier) ?? NSNull()
            if includeSelectedText, let selected = elementAttribute(window, kAXFocusedUIElementAttribute) {
                context["selectedText"] = stringAttribute(selected, kAXSelectedTextAttribute) ?? NSNull()
            }
        }
        return context
    }

    private func focusedWindowID(_ window: AXUIElement, pid: pid_t) -> Int? {
        guard #available(macOS 14.0, *), CGPreflightScreenCaptureAccess(),
              let bounds = boundsPayload(window),
              let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
                as? [[String: Any]] else { return nil }
        let matches = windows.compactMap { row -> Int? in
            guard row[kCGWindowOwnerPID as String] as? Int == Int(pid),
                  row[kCGWindowLayer as String] as? Int == 0,
                  let frame = row[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: frame as CFDictionary),
                  rect.origin.x == bounds["x"], rect.origin.y == bounds["y"],
                  rect.width == bounds["width"], rect.height == bounds["height"] else { return nil }
            return row[kCGWindowNumber as String] as? Int
        }
        return matches.count == 1 ? matches[0] : nil
    }

    // MARK: - Screen capture

    private func handleCapture(_ request: [String: Any], id: String) {
        guard #available(macOS 14.0, *) else {
            respondError(id, "unsupported_os", "ScreenCaptureKit single-frame capture requires macOS 14 or newer")
            return
        }
        let target = request["target"] as? String ?? "frontmost_window"
        let windowId = (request["windowId"] as? Double).map { CGWindowID($0) }
        let excludePid = (request["excludePid"] as? Double).map { pid_t($0) }
        let maxLongEdge = (request["maxLongEdge"] as? Double).map { CGFloat($0) } ?? 1920
        let format = (request["format"] as? String) == "png" ? "png" : "jpeg"
        capture(
            target: target,
            windowId: windowId,
            excludePid: excludePid,
            maxLongEdge: maxLongEdge,
            format: format,
            id: id
        )
    }

    @available(macOS 14.0, *)
    private func capture(
        target: String,
        windowId: CGWindowID?,
        excludePid: pid_t?,
        maxLongEdge: CGFloat,
        format: String,
        id: String
    ) {
        Task { @MainActor in
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                let selection = try self.resolveCaptureSelection(
                    content: content,
                    target: target,
                    windowId: windowId,
                    excludePid: excludePid
                )
                let scaleFactor = selection.scaleFactor
                let bounds = selection.logicalBounds
                let (width, height) = self.capturePixelSize(bounds: bounds, scale: scaleFactor, maxLongEdge: maxLongEdge)
                let configuration = SCStreamConfiguration()
                configuration.width = Int(width)
                configuration.height = Int(height)
                configuration.showsCursor = false
                configuration.capturesAudio = false
                configuration.scalesToFit = true
                let image = try await SCScreenshotManager.captureImage(
                    contentFilter: selection.filter,
                    configuration: configuration
                )
                guard let encoded = self.encode(image, format: format) else {
                    self.respondError(id, "capture_failed", "screen capture could not be encoded")
                    return
                }
                self.respond(id, [
                    "mimeType": format == "png" ? "image/png" : "image/jpeg",
                    "dataBase64": encoded.base64EncodedString(),
                    "imageWidth": image.width,
                    "imageHeight": image.height,
                    "logicalBounds": [
                        "x": bounds.origin.x,
                        "y": bounds.origin.y,
                        "width": bounds.width,
                        "height": bounds.height,
                    ],
                    "scaleFactor": scaleFactor,
                    "appName": selection.appName,
                    "bundleId": selection.bundleId ?? NSNull(),
                    "windowTitle": selection.windowTitle ?? NSNull(),
                    "windowId": selection.windowId.map { Int($0) } ?? NSNull(),
                ] as [String: Any])
            } catch let error as CaptureError {
                self.respondError(id, error.code, error.message)
            } catch {
                self.respondError(id, "capture_failed", "\(error)")
            }
        }
    }

    private struct CaptureSelection {
        let filter: SCContentFilter
        let logicalBounds: CGRect
        let scaleFactor: CGFloat
        let appName: String
        let bundleId: String?
        let windowTitle: String?
        let windowId: CGWindowID?
    }

    private struct CaptureError: Error {
        let code: String
        let message: String
    }

    @available(macOS 14.0, *)
    private func resolveCaptureSelection(
        content: SCShareableContent,
        target: String,
        windowId: CGWindowID?,
        excludePid: pid_t?
    ) throws -> CaptureSelection {
        let excludedApps = content.applications.filter { app in
            app.processID == getpid() || (excludePid != nil && app.processID == excludePid!)
        }
        if target == "cursor_display" || target == "window" || target == "frontmost_window" {
            let window: SCWindow?
            if target == "window" {
                guard let windowId else {
                    throw CaptureError(code: "capture_invalid_target", message: "window capture needs windowId")
                }
                window = content.windows.first { $0.windowID == windowId }
            } else if target == "frontmost_window" {
                let pid = frontmost?.processIdentifier
                window = content.windows
                    .filter { $0.isOnScreen && $0.frame.width > 1 && $0.frame.height > 1 }
                    .first { candidate in
                        guard let pid else { return false }
                        return candidate.owningApplication?.processID == pid
                    }
            } else {
                window = nil
            }
            if let window {
                let filter = SCContentFilter(desktopIndependentWindow: window)
                let app = window.owningApplication
                return CaptureSelection(
                    filter: filter,
                    logicalBounds: window.frame,
                    scaleFactor: scaleFactor(for: window.frame),
                    appName: app?.applicationName ?? frontmost?.localizedName ?? "Unknown",
                    bundleId: app?.bundleIdentifier ?? frontmost?.bundleIdentifier,
                    windowTitle: window.title,
                    windowId: window.windowID
                )
            }
            if target == "window" {
                throw CaptureError(code: "capture_window_missing", message: "requested window is not capturable")
            }
        }
        let mouse = NSEvent.mouseLocation
        let primaryHeight = primaryScreenHeight()
        let cursor = CGPoint(x: mouse.x, y: primaryHeight - mouse.y)
        guard let display = content.displays.first(where: { $0.frame.contains(cursor) }) ?? content.displays.first else {
            throw CaptureError(code: "capture_display_missing", message: "no capturable display is available")
        }
        let filter = SCContentFilter(display: display, excludingApplications: excludedApps, exceptingWindows: [])
        return CaptureSelection(
            filter: filter,
            logicalBounds: display.frame,
            scaleFactor: scaleFactor(for: display.frame),
            appName: frontmost?.localizedName ?? "Desktop",
            bundleId: frontmost?.bundleIdentifier,
            windowTitle: nil,
            windowId: nil
        )
    }

    private func capturePixelSize(
        bounds: CGRect,
        scale: CGFloat,
        maxLongEdge: CGFloat
    ) -> (width: CGFloat, height: CGFloat) {
        let nativeWidth = bounds.width * scale
        let nativeHeight = bounds.height * scale
        let longEdge = max(nativeWidth, nativeHeight)
        guard longEdge > maxLongEdge, longEdge > 0 else {
            return (max(1, nativeWidth.rounded()), max(1, nativeHeight.rounded()))
        }
        let ratio = maxLongEdge / longEdge
        return (max(1, (nativeWidth * ratio).rounded()), max(1, (nativeHeight * ratio).rounded()))
    }

    private func primaryScreenHeight() -> CGFloat {
        NSScreen.screens.first {
            abs($0.frame.origin.x) < 0.01 && abs($0.frame.origin.y) < 0.01
        }?.frame.height ?? NSScreen.main?.frame.height ?? 0
    }

    private func scaleFactor(for rect: CGRect) -> CGFloat {
        // NSScreen.frame uses AppKit coordinates (bottom-left origin), while capture rects use Quartz coordinates (top-left origin).
        let primaryHeight = primaryScreenHeight()
        let match = NSScreen.screens.first { screen in
            let frame = screen.frame
            let quartz = CGRect(
                x: frame.origin.x,
                y: primaryHeight - frame.origin.y - frame.height,
                width: frame.width,
                height: frame.height
            )
            return quartz.intersects(rect)
        }
        return match?.backingScaleFactor ?? 2
    }

    private func encode(_ image: CGImage, format: String) -> Data? {
        let rep = NSBitmapImageRep(cgImage: image)
        if format == "png" {
            return rep.representation(using: .png, properties: [:])
        }
        return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    }

    // MARK: - Accessibility

    private func applicationElement(pid: pid_t) -> AXUIElement {
        let element = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(element, 1.0)
        AXUIElementSetAttributeValue(element, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        AXUIElementSetAttributeValue(element, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        return element
    }

    private func handleObserve(_ request: [String: Any], id: String) {
        let app = frontmost ?? NSWorkspace.shared.frontmostApplication
        guard let pid = (request["pid"] as? Double).map(pid_t.init) ?? app?.processIdentifier else {
            respondError(id, "ax_unavailable", "no frontmost application is available")
            return
        }
        let timeout = (request["timeoutMs"] as? Double).map { $0 / 1000 } ?? 1.0
        let maxDepth = Int((request["maxDepth"] as? Double) ?? 6)
        let maxNodes = Int((request["maxNodes"] as? Double) ?? 400)
        let root = applicationElement(pid: pid)
        AXUIElementSetMessagingTimeout(root, Float(timeout))
        guard let window = elementAttribute(root, kAXFocusedWindowAttribute) else {
            respondError(id, "ax_unavailable", "application has no accessible window")
            return
        }
        var refs: [String: AXUIElement] = [:]
        var elements: [[String: Any]] = []
        var queue: [(AXUIElement, String?, Int)] = [(window, nil, 0)]
        var index = 0
        while !queue.isEmpty && elements.count < maxNodes {
            let (element, parentRef, depth) = queue.removeFirst()
            index += 1
            let ref = "e\(index)"
            refs[ref] = element
            let role = stringAttribute(element, kAXRoleAttribute) ?? "AXUnknown"
            let actions = availableActions(element)
            let title = stringAttribute(element, kAXTitleAttribute) ?? stringAttribute(element, kAXDescriptionAttribute)
            let value = stringAttribute(element, kAXValueAttribute)
            let interactive = !actions.isEmpty || Self.interactiveRoles.contains(role)
            if interactive || title != nil || value != nil {
                elements.append([
                    "ref": ref,
                    "parentRef": parentRef ?? NSNull(),
                    "depth": depth,
                    "role": role,
                    "title": title ?? NSNull(),
                    "value": value ?? NSNull(),
                    "enabled": boolAttribute(element, kAXEnabledAttribute) ?? true,
                    "actions": actions,
                    "bounds": boundsPayload(element) ?? NSNull(),
                ])
            }
            guard depth < maxDepth, elements.count < maxNodes else { continue }
            for child in childElements(element) {
                queue.append((child, interactive || parentRef == nil ? ref : parentRef, depth + 1))
            }
        }
        elementStore[Int(pid)] = refs
        let appInfo = app?.processIdentifier == pid ? app : NSRunningApplication(processIdentifier: pid)
        respond(id, [
            "appName": appInfo?.localizedName ?? "Unknown",
            "bundleId": appInfo?.bundleIdentifier ?? NSNull(),
            "pid": Int(pid),
            "windowTitle": stringAttribute(window, kAXTitleAttribute) ?? NSNull(),
            "logicalBounds": boundsPayload(window) ?? [
                "x": 0, "y": 0, "width": 0, "height": 0,
            ],
            "elements": elements,
        ])
    }

    private func handleAxAction(_ request: [String: Any], id: String) {
        guard
            let pid = (request["pid"] as? Double).map(Int.init),
            let ref = request["ref"] as? String,
            let action = request["action"] as? String
        else {
            respondError(id, "ax_invalid_request", "desktop_ax_action needs pid, ref and action")
            return
        }
        guard let element = elementStore[pid]?[ref] else {
            respondError(id, "ax_ref_expired", "element reference is no longer available; observe again")
            return
        }
        var error: AXError = .success
        switch action {
        case "press":
            error = AXUIElementPerformAction(element, kAXPressAction as CFString)
        case "set_value":
            guard let value = request["value"] as? String else {
                respondError(id, "ax_invalid_request", "set_value needs a value")
                return
            }
            error = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, value as CFTypeRef)
        case "focus":
            error = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        case "select":
            error = AXUIElementSetAttributeValue(element, kAXSelectedAttribute as CFString, kCFBooleanTrue)
        default:
            respondError(id, "ax_invalid_request", "unsupported accessibility action")
            return
        }
        if error == .success {
            respond(id, ["performed": true])
        } else {
            respondError(id, "ax_action_failed", "AX action \(action) failed with error \(error.rawValue)")
        }
    }

    private func copyAttribute(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
        return value
    }

    private func elementAttribute(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
        guard let value = copyAttribute(element, attribute), CFGetTypeID(value) == AXUIElementGetTypeID() else {
            return nil
        }
        return (value as! AXUIElement)
    }

    private func axValueAttribute(_ element: AXUIElement, _ attribute: String) -> AXValue? {
        guard let value = copyAttribute(element, attribute), CFGetTypeID(value) == AXValueGetTypeID() else {
            return nil
        }
        return (value as! AXValue)
    }

    private func stringAttribute(_ element: AXUIElement, _ attribute: String) -> String? {
        guard let value = copyAttribute(element, attribute) else { return nil }
        if let text = value as? String { return text }
        if let number = value as? NSNumber { return number.stringValue }
        return nil
    }

    private func boolAttribute(_ element: AXUIElement, _ attribute: String) -> Bool? {
        (copyAttribute(element, attribute) as? NSNumber)?.boolValue
    }

    private func availableActions(_ element: AXUIElement) -> [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(element, &names) == .success, let list = names as? [String] else {
            return []
        }
        let allowed: Set<String> = ["press", "set_value", "focus", "select"]
        return list.filter { allowed.contains(normalizeAction($0)) }.map(normalizeAction)
    }

    private func normalizeAction(_ name: String) -> String {
        switch name {
        case "AXPress": return "press"
        case "AXConfirm": return "press"
        case "AXSetValue": return "set_value"
        case "AXFocused": return "focus"
        case "AXSelected": return "select"
        default: return name.lowercased()
        }
    }

    private func childElements(_ element: AXUIElement) -> [AXUIElement] {
        guard let children = copyAttribute(element, kAXChildrenAttribute) as? [AXUIElement] else { return [] }
        return children
    }

    private func boundsPayload(_ element: AXUIElement) -> [String: Double]? {
        guard
            let positionValue = axValueAttribute(element, kAXPositionAttribute),
            let sizeValue = axValueAttribute(element, kAXSizeAttribute)
        else { return nil }
        var point = CGPoint.zero
        var size = CGSize.zero
        guard
            AXValueGetValue(positionValue, .cgPoint, &point),
            AXValueGetValue(sizeValue, .cgSize, &size),
            size.width > 0,
            size.height > 0
        else { return nil }
        return ["x": point.x, "y": point.y, "width": size.width, "height": size.height]
    }

    // MARK: - Open target

    private func handleOpen(_ request: [String: Any], id: String) {
        if let rawUrl = request["url"] as? String, let url = URL(string: rawUrl) {
            let opened = NSWorkspace.shared.open(url)
            respond(id, ["opened": opened])
            return
        }
        if let bundleId = request["bundleId"] as? String {
            if let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first {
                running.activate(options: [.activateIgnoringOtherApps])
                respond(id, ["opened": true, "appName": running.localizedName ?? bundleId])
                return
            }
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else {
                respondError(id, "desktop_open_failed", "application \(bundleId) is not installed")
                return
            }
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) { app, error in
                if let error {
                    self.respondError(id, "desktop_open_failed", "\(error)")
                } else {
                    self.respond(id, ["opened": true, "appName": app?.localizedName ?? bundleId])
                }
            }
            return
        }
        if let appName = request["appName"] as? String, !appName.isEmpty {
            let opened = NSWorkspace.shared.launchApplication(appName)
            respond(id, ["opened": opened, "appName": appName])
            return
        }
        respondError(id, "desktop_open_invalid", "desktop_open needs appName, bundleId or url")
    }

    // MARK: - Synthetic input

    private func makeEventSource() -> CGEventSource? {
        let source = CGEventSource(stateID: .privateState)
        source?.userData = sentinelUserData
        return source
    }

    private func handleClick(_ request: [String: Any], id: String) {
        guard
            let x = request["x"] as? Double, x.isFinite,
            let y = request["y"] as? Double, y.isFinite,
            let button = request["button"] as? String,
            let rawCount = request["clickCount"] as? Double, rawCount.isFinite
        else {
            respondError(id, "desktop_click_invalid", "desktop_click needs x, y, button and clickCount")
            return
        }
        let clickCount = Int(max(1.0, min(2.0, rawCount)))
        let source = makeEventSource()
        clearAbort()
        let mouseButton: CGMouseButton = button == "right" ? .right : .left
        let downType: CGEventType = button == "right" ? .rightMouseDown : .leftMouseDown
        let upType: CGEventType = button == "right" ? .rightMouseUp : .leftMouseUp
        let point = CGPoint(x: x, y: y)
        var aborted = false
        for click in 1...max(1, min(2, clickCount)) {
            if isAborted { aborted = true; break }
            let down = CGEvent(mouseEventSource: source, mouseType: downType, mouseCursorPosition: point, mouseButton: mouseButton)
            down?.setIntegerValueField(.mouseEventClickState, value: Int64(click))
            down?.post(tap: .cghidEventTap)
            let up = CGEvent(mouseEventSource: source, mouseType: upType, mouseCursorPosition: point, mouseButton: mouseButton)
            up?.setIntegerValueField(.mouseEventClickState, value: Int64(click))
            up?.post(tap: .cghidEventTap)
            usleep(20_000)
        }
        respond(id, ["performed": !aborted, "aborted": aborted])
    }

    private func handleType(_ request: [String: Any], id: String) {
        clearAbort()
        let modifiers = (request["modifiers"] as? [String]) ?? []
        if let key = request["key"] as? String {
            guard let code = Self.keyCodes[key.lowercased()] else {
                respondError(id, "desktop_type_invalid", "unsupported key \(key)")
                return
            }
            let source = makeEventSource()
            let flags = modifierFlags(modifiers)
            let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)
            down?.flags = flags
            down?.post(tap: .cghidEventTap)
            let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
            up?.flags = flags
            up?.post(tap: .cghidEventTap)
            respond(id, ["performed": true, "method": "cgevent"])
            return
        }
        guard let text = request["text"] as? String, !text.isEmpty else {
            respondError(id, "desktop_type_invalid", "desktop_type needs text or key")
            return
        }
        if isAscii(text) && !text.contains("\n") && !text.contains("\r") {
            let aborted = typeUnicode(text)
            respond(id, ["performed": !aborted, "method": "cgevent", "aborted": aborted])
            return
        }
        let aborted = pasteWithClipboardRestore(text)
        respond(id, ["performed": !aborted, "method": "clipboard_paste", "aborted": aborted])
    }

    private func isAscii(_ text: String) -> Bool {
        text.unicodeScalars.allSatisfy { $0.isASCII }
    }

    private func typeUnicode(_ text: String) -> Bool {
        let source = makeEventSource()
        for scalar in text.unicodeScalars {
            if isAborted { return true }
            var unit = UniChar(scalar.value)
            guard let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true) else { continue }
            down.keyboardSetUnicodeString(stringLength: 1, unicodeString: &unit)
            down.post(tap: .cghidEventTap)
            guard let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) else { continue }
            up.keyboardSetUnicodeString(stringLength: 1, unicodeString: &unit)
            up.post(tap: .cghidEventTap)
        }
        return isAborted
    }

    /// Non-ASCII text can drop glyphs when typed as key events, so paste it and put the
    /// user's clipboard back exactly as it was.
    private func pasteWithClipboardRestore(_ text: String) -> Bool {
        let pasteboard = NSPasteboard.general
        let snapshot = snapshotPasteboard(pasteboard)
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
        let source = makeEventSource()
        let vKey: CGKeyCode = 9
        let down = CGEvent(keyboardEventSource: source, virtualKey: vKey, keyDown: true)
        down?.flags = .maskCommand
        down?.post(tap: .cghidEventTap)
        let up = CGEvent(keyboardEventSource: source, virtualKey: vKey, keyDown: false)
        up?.flags = .maskCommand
        up?.post(tap: .cghidEventTap)
        // During an emergency stop, skip waiting the full 150ms and restore the user's clipboard immediately.
        for _ in 0..<5 {
            if isAborted { break }
            usleep(30_000)
        }
        restorePasteboard(pasteboard, snapshot: snapshot)
        return isAborted
    }

    private func snapshotPasteboard(_ pasteboard: NSPasteboard) -> [[String: Any]] {
        (pasteboard.pasteboardItems ?? []).map { item in
            var entries: [String: Any] = [:]
            for type in item.types {
                if let data = item.data(forType: type) {
                    entries[type.rawValue] = data
                }
            }
            return entries
        }
    }

    private func restorePasteboard(_ pasteboard: NSPasteboard, snapshot: [[String: Any]]) {
        pasteboard.clearContents()
        guard !snapshot.isEmpty else { return }
        let items = snapshot.map { entries -> NSPasteboardItem in
            let item = NSPasteboardItem()
            for (rawType, data) in entries {
                if let data = data as? Data {
                    item.setData(data, forType: NSPasteboard.PasteboardType(rawType))
                }
            }
            return item
        }
        pasteboard.writeObjects(items)
    }

    private func modifierFlags(_ modifiers: [String]) -> CGEventFlags {
        var flags: CGEventFlags = []
        for modifier in modifiers {
            switch modifier {
            case "command": flags.insert(.maskCommand)
            case "shift": flags.insert(.maskShift)
            case "option": flags.insert(.maskAlternate)
            case "control": flags.insert(.maskControl)
            default: break
            }
        }
        return flags
    }

    private func clampedInt32(_ value: Double) -> Int32 {
        let clamped = max(Double(Int32.min), min(Double(Int32.max), value))
        return Int32(clamped)
    }

    private func handleScroll(_ request: [String: Any], id: String) {
        guard
            let x = request["x"] as? Double, x.isFinite,
            let y = request["y"] as? Double, y.isFinite,
            let deltaX = request["deltaX"] as? Double, deltaX.isFinite,
            let deltaY = request["deltaY"] as? Double, deltaY.isFinite
        else {
            respondError(id, "desktop_scroll_invalid", "desktop_scroll needs x, y, deltaX and deltaY")
            return
        }
        clearAbort()
        if isAborted {
            respond(id, ["performed": false, "aborted": true])
            return
        }
        let source = makeEventSource()
        let move = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)
        move?.post(tap: .cghidEventTap)
        guard let scroll = CGEvent(
            scrollWheelEvent2Source: source,
            units: .pixel,
            wheelCount: 2,
            wheel1: clampedInt32(deltaY),
            wheel2: clampedInt32(deltaX),
            wheel3: 0
        ) else {
            respondError(id, "desktop_scroll_invalid", "scroll event could not be created")
            return
        }
        scroll.post(tap: .cghidEventTap)
        respond(id, ["performed": true])
    }

    // MARK: - Physical takeover sentinel

    private func setSentinel(active: Bool, threshold: Double?) {
        takeoverThreshold = CGFloat(threshold ?? 16)
        if active {
            startSentinel()
        } else {
            stopSentinel()
        }
    }

    private func startSentinel() {
        guard sentinelTap == nil else {
            sentinelActive = true
            return
        }
        lastPointer = nil
        let mask = (1 << CGEventType.leftMouseDown.rawValue)
            | (1 << CGEventType.rightMouseDown.rawValue)
            | (1 << CGEventType.keyDown.rawValue)
            | (1 << CGEventType.mouseMoved.rawValue)
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: CGEventMask(mask),
            callback: desktopSentinelCallback,
            userInfo: refcon
        ) else {
            sentinelActive = false
            return
        }
        sentinelTap = tap
        guard let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0) else {
            stopSentinel()
            return
        }
        sentinelSource = source
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        sentinelActive = true
    }

    private func stopSentinel() {
        sentinelActive = false
        if let source = sentinelSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
            sentinelSource = nil
        }
        if let tap = sentinelTap {
            CGEvent.tapEnable(tap: tap, enable: false)
            CFMachPortInvalidate(tap)
            sentinelTap = nil
        }
        lastPointer = nil
    }

    fileprivate func handleSentinelEvent(type: CGEventType, event: CGEvent) -> Unmanaged<CGEvent>? {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if AXIsProcessTrusted(), let tap = sentinelTap {
                CGEvent.tapEnable(tap: tap, enable: true)
            }
            return Unmanaged.passUnretained(event)
        }
        if event.getIntegerValueField(.eventSourceUserData) == sentinelUserData {
            return Unmanaged.passUnretained(event)
        }
        switch type {
        case .leftMouseDown, .rightMouseDown:
            reportTakeover("mouse_down")
            return Unmanaged.passUnretained(event)
        case .keyDown:
            reportTakeover("key_down")
            return Unmanaged.passUnretained(event)
        case .mouseMoved:
            let point = event.location
            if let anchor = lastPointer {
                // Keep the initial physical pointer anchor so smooth <16pt/frame movement still trips takeover.
                if hypot(point.x - anchor.x, point.y - anchor.y) > takeoverThreshold {
                    reportTakeover("mouse_move")
                }
            } else {
                lastPointer = point
            }
            return Unmanaged.passUnretained(event)
        default:
            return Unmanaged.passUnretained(event)
        }
    }

    /// Anything the user physically does stops synthetic input immediately: the tap is torn
    /// down and the host learns about the takeover so it can pause the task.
    private func reportTakeover(_ reason: String) {
        markAborted()
        stopSentinel()
        emitAsync([
            "v": 1,
            "kind": "event",
            "event": "user_takeover",
            "data": ["reason": reason, "ts": Date().timeIntervalSince1970 * 1000],
        ])
    }

    private static let keyCodes: [String: CGKeyCode] = [
        "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
        "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126,
        "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
        "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
        "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38,
        "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
        "`": 50,
    ]
}

private func desktopSentinelCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    refcon: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let refcon else { return Unmanaged.passUnretained(event) }
    let control = Unmanaged<DesktopControl>.fromOpaque(refcon).takeUnretainedValue()
    return control.handleSentinelEvent(type: type, event: event)
}
