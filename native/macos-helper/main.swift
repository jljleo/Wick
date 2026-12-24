import AppKit
import AVFoundation
import CoreGraphics
import ApplicationServices
import CoreFoundation
import Foundation
import Speech

private let protocolVersion = 1
private let maxLineBytes = 256 * 1024
private let pcmSampleRate = 16_000
private let pcmChunkBytes = 3_200

private struct HelperRect {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

private struct DragZone {
    let displayId: Int
    let rect: HelperRect
}

private final class WallaHelper: NSObject {
    private let outputQueue = DispatchQueue(label: "walla.helper.output")
    private var dragZones: [DragZone] = []
    private var dragActive = false
    private var lastDragState = ""
    private var eventMonitor: Any?
    private var hotkeyMonitor: Any?
    private var localHotkeyMonitor: Any?
    private var keyMonitor: Any?
    private var localKeyMonitor: Any?
    private var voiceEventTap: CFMachPort?
    private var voiceEventTapSource: CFRunLoopSource?
    private var outsideClickMonitor: Any?
    private var outsideClickExcludeRect: HelperRect?
    private var screenObserver: NSObjectProtocol?
    private var captureConfigObserver: NSObjectProtocol?
    private var playbackConfigObserver: NSObjectProtocol?
    private var accessibilityObserver: NSObjectProtocol?
    private var lastAccessibilityTrusted: Bool?
    private var lastTapActive: Bool?
    private var accessibilityDebounce: DispatchWorkItem?
    private var exiting = false

    private let dictationGate = DictationGate()
    private let dictationCodes: [String: UInt16] = ["LeftOption": 58, "RightOption": 61, "Fn": 63]
    private var dictationKey: String?
    private var dictation: DictationPress?
    private var voiceKey = "none"
    private var customKeyCode: UInt16 = 0
    private var customModifier = ""
    private var holdMs = 300
    private var holdTimer: Timer?
    private var hotkeyPressed = false
    private var hotkeyCancelled = false
    private var pttStarted = false
    private var hotkeyPressUptime: TimeInterval = 0
    private var hotkeyPressSinceKeyDown: TimeInterval = 0

    private let audioEngine = AVAudioEngine()
    private let playbackEngine = AVAudioEngine()
    private let playerNode = AVAudioPlayerNode()
    private let speechSynthesizer = AVSpeechSynthesizer()
    private let audioLock = NSLock()
    private var pendingPcm = Data()
    private var captureMode = "none"
    private var tapInstalled = false
    private var lastLevelEmit = Date.distantPast
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var activeUtterance: AVSpeechUtterance?
    private var recognizer: SFSpeechRecognizer?
    private var playerAttached = false
    private var playbackSampleRate: Double = 0
    private var pcmPlaying = false
    private var playbackGeneration: UInt64 = 0
    private var pendingPlayBuffers = 0
    private var finalPlaybackScheduled = false
    private var sttSession = 0
    private var captureGeneration: UInt64 = 0

    /// Screen capture, accessibility and synthetic input live in their own file; they share
    /// this helper's NDJSON writing so both halves answer on the same protocol.
    private lazy var desktopControl = DesktopControl(
        emit: { [weak self] in self?.emit($0) },
        emitAsync: { [weak self] in self?.emitAsync($0) },
        respond: { [weak self] id, data in self?.respond(id: id, data: data) },
        respondError: { [weak self] id, code, message in self?.respondError(id: id, code: code, message: message) }
    )

    func run() {
        let application = NSApplication.shared
        application.setActivationPolicy(.prohibited)
        screenObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.emitDisplaysChanged()
        }
        captureConfigObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: audioEngine,
            queue: .main
        ) { [weak self] _ in
            self?.handleCaptureConfigurationChange()
        }
        playbackConfigObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: playbackEngine,
            queue: .main
        ) { [weak self] _ in
            self?.handlePlaybackConfigurationChange()
        }
        accessibilityObserver = DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("com.apple.accessibility.api"), object: nil, queue: .main
        ) { [weak self] _ in self?.scheduleAccessibilityRecheck() }
        eventMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) {
            [weak self] event in
            DispatchQueue.main.async {
                self?.handleMouse(event)
            }
        }
        speechSynthesizer.delegate = self
        emit([
            "v": protocolVersion,
            "kind": "event",
            "event": "ready",
            "capabilities": ["display_geometry", "drag_monitor", "native_speech"] + desktopControl.capabilities(),
        ])
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.readRequests()
        }
        RunLoop.main.run()
    }

    private func readRequests() {
        while let line = readLine(strippingNewline: true) {
            // Set the abort flag before enqueuing; otherwise an emergency stop cannot preempt a busy click/type loop on the main thread.
            desktopControl.preempt(line)
            if dictationGate.current() > 0, line.utf8.count <= maxLineBytes,
               let request = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
               let cmd = request["cmd"] as? String,
               ["cancel_audio_capture", "set_voice_hotkey", "shutdown", "abort_desktop_control", "set_takeover_sentinel"].contains(cmd) {
                dictationGate.revoke()
            }
            DispatchQueue.main.async { [weak self] in
                self?.handleLine(line)
            }
        }
        dictationGate.revoke()
        DispatchQueue.main.async { [weak self] in
            self?.finish(0)
        }
    }

    private func handleLine(_ line: String) {
        if line.utf8.count > maxLineBytes {
            respondError(id: "invalid", code: "line_too_long", message: "request exceeds the line limit")
            return
        }
        guard
            let data = line.data(using: .utf8),
            let object = try? JSONSerialization.jsonObject(with: data),
            let request = object as? [String: Any]
        else {
            respondError(id: "invalid", code: "invalid_json", message: "request is not a JSON object")
            return
        }
        let id = (request["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "invalid"
        guard number(request["v"]) == Double(protocolVersion) else {
            respondError(id: id, code: "unsupported_version", message: "unsupported protocol version")
            return
        }
        guard let command = request["cmd"] as? String else {
            respondError(id: id, code: "missing_command", message: "request has no command")
            return
        }

        switch command {
        case "ping":
            respond(id: id, data: ["pong": true])
        case "get_displays":
            respond(id: id, data: displaysPayload())
        case "set_drag_zones":
            guard let zones = parseDragZones(request["zones"]) else {
                respondError(id: id, code: "invalid_zones", message: "drag zones are invalid")
                return
            }
            dragZones = zones
            respond(id: id, data: ["zones": zones.count])
        case "set_outside_click_guard":
            handleSetOutsideClickGuard(request, id: id)
        case "shutdown":
            respond(id: id, data: ["ok": true])
            finish(0)
        case "set_voice_hotkey":
            handleSetVoiceHotkey(request, id: id)
        case "finish_dictation":
            guard Set(request.keys) == ["v", "id", "cmd", "token", "text"],
                  let token = request["token"] as? String, UUID(uuidString: token) != nil,
                  let text = request["text"] as? String, !text.isEmpty, text.utf16.count <= 20_000 else {
                respondError(id: id, code: "invalid_dictation", message: "invalid dictation payload")
                return
            }
            guard let press = dictation, press.token == token else {
                respond(id: id, data: ["inserted": false])
                return
            }
            dictation = nil
            let plain = text.rangeOfCharacter(from: CharacterSet.controlCharacters.union(.newlines)) == nil
            respond(id: id, data: ["inserted": plain && press.insert(text)])
        case "get_speech_permissions":
            respond(id: id, data: [
                "microphone": microphonePermission(),
                "speechRecognition": speechPermission(),
            ])
        case "start_audio_capture":
            handleStartAudioCapture(request, id: id)
        case "stop_audio_capture":
            stopAudioCapture(finalize: true)
            respond(id: id, data: ["stopped": true])
        case "cancel_audio_capture":
            cancelDictation()
            stopAudioCapture(finalize: false)
            respond(id: id, data: ["cancelled": true])
        case "speak_native":
            handleSpeakNative(request, id: id)
        case "play_pcm":
            handlePlayPcm(request, id: id)
        case "stop_playback":
            stopPlayback()
            respond(id: id, data: ["stopped": true])
        default:
            if desktopControl.handle(command, request, id: id) {
                return
            }
            respondError(id: id, code: "unknown_command", message: "unknown command")
        }
    }

    private func parseDragZones(_ value: Any?) -> [DragZone]? {
        guard let rawZones = value as? [[String: Any]], rawZones.count <= 32 else {
            return nil
        }
        var parsed: [DragZone] = []
        for rawZone in rawZones {
            guard
                let displayId = number(rawZone["displayId"]).map(Int.init),
                let rawRect = rawZone["rect"] as? [String: Any],
                let rect = parseRect(rawRect)
            else {
                return nil
            }
            parsed.append(DragZone(displayId: displayId, rect: rect))
        }
        return parsed
    }

    private func parseRect(_ value: [String: Any]) -> HelperRect? {
        guard
            let x = number(value["x"]),
            let y = number(value["y"]),
            let width = number(value["width"]),
            let height = number(value["height"]),
            width >= 0,
            height >= 0
        else {
            return nil
        }
        return HelperRect(x: x, y: y, width: width, height: height)
    }

    private func number(_ value: Any?) -> Double? {
        guard let number = value as? NSNumber else { return nil }
        guard CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let result = number.doubleValue
        return result.isFinite ? result : nil
    }

    private func bool(_ value: Any?) -> Bool? {
        guard let number = value as? NSNumber else { return nil }
        guard CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
        return number.boolValue
    }

    private func primaryScreenHeight() -> CGFloat {
        let screens = NSScreen.screens
        return screens.first(where: {
            abs($0.frame.origin.x) < 0.01 && abs($0.frame.origin.y) < 0.01
        })?.frame.height ?? screens.first?.frame.height ?? 0
    }

    private func displaysPayload() -> [[String: Any]] {
        let screens = NSScreen.screens
        let primaryHeight = primaryScreenHeight()
        return screens.compactMap { displayPayload($0, primaryHeight: primaryHeight) }
    }

    private func displayPayload(_ screen: NSScreen, primaryHeight: CGFloat) -> [String: Any]? {
        guard let displayId = displayId(for: screen) else { return nil }
        let bounds = electronRect(screen.frame, primaryHeight: primaryHeight)
        var safeAreaTop: CGFloat = 0
        var auxiliaryTopLeft: HelperRect?
        var auxiliaryTopRight: HelperRect?
        if #available(macOS 12.0, *) {
            safeAreaTop = screen.safeAreaInsets.top
            auxiliaryTopLeft = screen.auxiliaryTopLeftArea.map {
                electronRect($0, primaryHeight: primaryHeight)
            }
            auxiliaryTopRight = screen.auxiliaryTopRightArea.map {
                electronRect($0, primaryHeight: primaryHeight)
            }
        }

        var hasNotch = false
        var notchRect: HelperRect?
        if
            safeAreaTop > 0,
            let left = auxiliaryTopLeft,
            let right = auxiliaryTopRight,
            right.x > left.x + left.width
        {
            hasNotch = true
            notchRect = HelperRect(
                x: left.x + left.width,
                y: bounds.y,
                width: right.x - (left.x + left.width),
                height: Double(safeAreaTop)
            )
        }

        return [
            "displayId": displayId,
            "bounds": rectPayload(bounds),
            "safeAreaTop": Double(safeAreaTop),
            "hasNotch": hasNotch,
            "notchRect": notchRect.map(rectPayload) ?? NSNull(),
            "auxiliaryTopLeft": auxiliaryTopLeft.map(rectPayload) ?? NSNull(),
            "auxiliaryTopRight": auxiliaryTopRight.map(rectPayload) ?? NSNull(),
        ]
    }

    private func displayId(for screen: NSScreen) -> Int? {
        let key = NSDeviceDescriptionKey("NSScreenNumber")
        return (screen.deviceDescription[key] as? NSNumber).map { Int($0.uint32Value) }
    }

    private func electronRect(_ cocoaRect: NSRect, primaryHeight: CGFloat) -> HelperRect {
        HelperRect(
            x: Double(cocoaRect.origin.x),
            y: Double(primaryHeight - (cocoaRect.origin.y + cocoaRect.size.height)),
            width: Double(cocoaRect.size.width),
            height: Double(cocoaRect.size.height)
        )
    }

    private func rectPayload(_ rect: HelperRect) -> [String: Double] {
        ["x": rect.x, "y": rect.y, "width": rect.width, "height": rect.height]
    }

    private func emitDisplaysChanged() {
        emit([
            "v": protocolVersion,
            "kind": "event",
            "event": "displays_changed",
            "displays": displaysPayload(),
        ])
    }

    private func handleMouse(_ event: NSEvent) {
        if event.type == .leftMouseUp {
            guard dragActive else { return }
            dragActive = false
            lastDragState = ""
            emitDragState(active: false, hasFiles: false)
            return
        }
        guard event.type == .leftMouseDragged else { return }
        let hasFiles = dragPasteboardHasFiles()
        if !hasFiles && !dragActive { return }
        if hasFiles { dragActive = true }
        emitDragState(active: dragActive, hasFiles: hasFiles || dragActive)
    }

    private func dragPasteboardHasFiles() -> Bool {
        guard let items = NSPasteboard(name: .drag).pasteboardItems else { return false }
        let fileUrl = NSPasteboard.PasteboardType("public.file-url")
        return items.contains { $0.types.contains(fileUrl) }
    }

    private func emitDragState(active: Bool, hasFiles: Bool) {
        let mouse = NSEvent.mouseLocation
        let primaryHeight = primaryScreenHeight()
        let cursor = HelperRect(
            x: Double(mouse.x),
            y: Double(primaryHeight - mouse.y),
            width: 0,
            height: 0
        )
        let screen = NSScreen.screens.first { $0.frame.contains(mouse) }
        let activeDisplayId = screen.flatMap(displayId(for:))
        let inWakeZone = active && screen.map { screen in
            let screenId = displayId(for: screen)
            return dragZones.contains { zone in
                guard zone.displayId == screenId else { return false }
                let cocoaRect = NSRect(
                    x: zone.rect.x,
                    y: Double(primaryHeight) - (zone.rect.y + zone.rect.height),
                    width: zone.rect.width,
                    height: zone.rect.height
                )
                return cocoaRect.contains(mouse)
            }
        } ?? false
        let stateKey = "\(active)|\(hasFiles)|\(activeDisplayId.map(String.init) ?? "null")|\(inWakeZone)"
        guard stateKey != lastDragState else { return }
        lastDragState = stateKey
        emit([
            "v": protocolVersion,
            "kind": "event",
            "event": "drag_state",
            "active": active,
            "hasFiles": hasFiles,
            "displayId": activeDisplayId.map { $0 as Any } ?? NSNull(),
            "cursor": ["x": cursor.x, "y": cursor.y],
            "inWakeZone": inWakeZone,
        ])
    }

    private func handleSetOutsideClickGuard(_ request: [String: Any], id: String) {
        guard let active = bool(request["active"]) else {
            respondError(id: id, code: "invalid_guard", message: "active must be a boolean")
            return
        }
        if !active {
            stopOutsideClickGuard()
            respond(id: id, data: ["active": false])
            return
        }
        var excludeRect: HelperRect?
        if let rawExclude = request["excludeRect"] {
            guard
                let dict = rawExclude as? [String: Any],
                let parsed = parseRect(dict)
            else {
                respondError(id: id, code: "invalid_guard", message: "excludeRect is invalid")
                return
            }
            excludeRect = parsed
        }
        outsideClickExcludeRect = excludeRect
        startOutsideClickGuard()
        respond(id: id, data: ["active": outsideClickMonitor != nil])
    }

    private func startOutsideClickGuard() {
        guard outsideClickMonitor == nil else { return }
        outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        ) { [weak self] _ in
            let mouse = NSEvent.mouseLocation
            DispatchQueue.main.async {
                self?.handleOutsideMouseDown(at: mouse)
            }
        }
    }

    private func stopOutsideClickGuard() {
        outsideClickExcludeRect = nil
        if let outsideClickMonitor {
            NSEvent.removeMonitor(outsideClickMonitor)
            self.outsideClickMonitor = nil
        }
    }

    private func handleOutsideMouseDown(at mouse: NSPoint) {
        guard outsideClickMonitor != nil else { return }
        let primaryHeight = primaryScreenHeight()
        if let exclude = outsideClickExcludeRect {
            let cocoaRect = NSRect(
                x: exclude.x,
                y: Double(primaryHeight) - (exclude.y + exclude.height),
                width: exclude.width,
                height: exclude.height
            )
            if cocoaRect.contains(mouse) {
                return
            }
        }
        stopOutsideClickGuard()
        emit([
            "v": protocolVersion,
            "kind": "event",
            "event": "outside_click",
            "cursor": [
                "x": Double(mouse.x),
                "y": Double(primaryHeight - mouse.y),
            ],
        ])
    }

    private func respond(id: String, data: Any) {
        emit(["v": protocolVersion, "kind": "response", "id": id, "ok": true, "data": data])
    }

    private func respondError(id: String, code: String, message: String) {
        emit([
            "v": protocolVersion,
            "kind": "response",
            "id": id,
            "ok": false,
            "error": ["code": code, "message": message],
        ])
    }

    private func emit(_ object: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(object) else { return }
        do {
            let data = try JSONSerialization.data(withJSONObject: object, options: [])
            outputQueue.sync {
                FileHandle.standardOutput.write(data)
                FileHandle.standardOutput.write(Data([0x0A]))
            }
        } catch {
            FileHandle.standardError.write(Data("encode failed: \(error)\n".utf8))
        }
    }

    /// Realtime audio callbacks must never block on stdout; hop to the output queue instead.
    private func emitAsync(_ object: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(object) else { return }
        do {
            let data = try JSONSerialization.data(withJSONObject: object, options: [])
            outputQueue.async {
                FileHandle.standardOutput.write(data)
                FileHandle.standardOutput.write(Data([0x0A]))
            }
        } catch {
            FileHandle.standardError.write(Data("encode failed: \(error)\n".utf8))
        }
    }

    private func finish(_ code: Int32) {
        guard !exiting else { return }
        exiting = true
        holdTimer?.invalidate()
        holdTimer = nil
        stopAudioCapture(finalize: false)
        stopPlayback(emitEvent: false)
        stopOutsideClickGuard()
        desktopControl.shutdown()
        if let eventMonitor {
            NSEvent.removeMonitor(eventMonitor)
            self.eventMonitor = nil
        }
        if let screenObserver {
            NotificationCenter.default.removeObserver(screenObserver)
            self.screenObserver = nil
        }
        if let captureConfigObserver {
            NotificationCenter.default.removeObserver(captureConfigObserver)
            self.captureConfigObserver = nil
        }
        if let playbackConfigObserver {
            NotificationCenter.default.removeObserver(playbackConfigObserver)
            self.playbackConfigObserver = nil
        }
        if let accessibilityObserver {
            DistributedNotificationCenter.default().removeObserver(accessibilityObserver)
            self.accessibilityObserver = nil
        }
        accessibilityDebounce?.cancel()
        accessibilityDebounce = nil
        removeHotkeyMonitors()
        exit(code)
    }
}

private let helper = WallaHelper()
helper.run()

extension WallaHelper: AVSpeechSynthesizerDelegate {
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        guard utterance === activeUtterance else { return }
        activeUtterance = nil
        emitPlaybackEnded("completed")
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        guard utterance === activeUtterance else { return }
        activeUtterance = nil
        emitPlaybackEnded("interrupted")
    }
}

extension WallaHelper {
    // MARK: - Voice hotkey

    private var configuredKeyCode: UInt16 {
        switch voiceKey {
        case "right_option": return 61
        case "left_option": return 58
        case "fn": return 63
        case "custom": return customKeyCode
        default: return 0
        }
    }

    private func handleSetVoiceHotkey(_ request: [String: Any], id: String) {
        let key = request["key"] as? String ?? ""
        guard ["right_option", "left_option", "fn", "custom", "none"].contains(key) else {
            respondError(id: id, code: "invalid_hotkey", message: "unsupported voice hotkey")
            return
        }
        let requestedKey = request["dictationKey"] as? String
        if request["dictationKey"] != nil {
            let voiceCode = key == "custom" ? number(request["keyCode"]) : ["left_option": 58.0, "right_option": 61.0, "fn": 63.0][key]
            guard let requestedKey, let code = dictationCodes[requestedKey], Double(code) != voiceCode else {
                respondError(id: id, code: "invalid_hotkey", message: "invalid or conflicting dictation key")
                return
            }
        }
        let modifier = request["modifier"] as? String ?? ""
        if key == "custom" {
            guard let rawKeyCode = number(request["keyCode"]), rawKeyCode >= 0, rawKeyCode <= 255, ["option", "control", "shift", "command", "function"].contains(modifier) else {
                respondError(id: id, code: "invalid_hotkey", message: "custom modifier requires keyCode and modifier")
                return
            }
            customKeyCode = UInt16(rawKeyCode)
            customModifier = modifier
        } else {
            customKeyCode = 0
            customModifier = ""
        }
        let requestedHold = number(request["holdMs"]).map(Int.init) ?? 300
        cancelDictation()
        dictationKey = requestedKey
        voiceKey = key
        holdMs = max(50, min(5_000, requestedHold))
        resetHotkeyState()
        if key == "none" && dictationKey == nil {
            removeHotkeyMonitors()
        } else {
            ensureHotkeyMonitors()
        }
        let trusted = AXIsProcessTrusted()
        let tapActive = voiceEventTap != nil
        lastAccessibilityTrusted = trusted
        lastTapActive = tapActive
        respond(id: id, data: ["key": key, "holdMs": holdMs, "tapActive": tapActive, "accessibility": permissionState(trusted)])
    }

    private func permissionState(_ granted: Bool) -> String { granted ? "granted" : "denied" }

    private func scheduleAccessibilityRecheck() {
        accessibilityDebounce?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.recheckAccessibility() }
        accessibilityDebounce = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: work)
    }

    private func recheckAccessibility() {
        let trusted = AXIsProcessTrusted()
        if trusted && (voiceKey != "none" || dictationKey != nil) && voiceEventTap == nil { ensureHotkeyMonitors() }
        if !trusted { removeHotkeyMonitors(); resetHotkeyState() }
        let tapActive = voiceEventTap != nil
        guard lastAccessibilityTrusted != trusted || lastTapActive != tapActive else { return }
        lastAccessibilityTrusted = trusted
        lastTapActive = tapActive
        emit(["v": protocolVersion, "kind": "event", "event": "accessibility_changed", "accessibility": permissionState(trusted), "tapActive": tapActive])
    }

    private func ensureHotkeyMonitors() {
        if voiceEventTap == nil {
            let mask = CGEventMask(1) << CGEventType.flagsChanged.rawValue
            voiceEventTap = CGEvent.tapCreate(
                tap: .cgSessionEventTap,
                place: .headInsertEventTap,
                options: .listenOnly,
                eventsOfInterest: mask,
                callback: { _, type, event, refcon in
                    guard let refcon else { return Unmanaged.passUnretained(event) }
                    let helper = Unmanaged<WallaHelper>.fromOpaque(refcon).takeUnretainedValue()
                    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                        helper.cancelHotkeyIfActive()
                        if AXIsProcessTrusted(), let tap = helper.voiceEventTap { CGEvent.tapEnable(tap: tap, enable: true) }
                        else {
                            DispatchQueue.main.async {
                                helper.resetHotkeyState()
                                helper.removeHotkeyMonitors()
                                helper.lastAccessibilityTrusted = false
                                helper.lastTapActive = false
                                helper.emit(["v": protocolVersion, "kind": "event", "event": "accessibility_changed", "accessibility": "denied", "tapActive": false])
                            }
                        }
                    } else if type == .flagsChanged, let nsEvent = NSEvent(cgEvent: event) {
                        if !helper.handleDictationKey(nsEvent, event) { helper.handleFlagsChanged(nsEvent) }
                    }
                    return Unmanaged.passUnretained(event)
                },
                userInfo: UnsafeMutableRawPointer(Unmanaged.passUnretained(self).toOpaque())
            )
            if let voiceEventTap {
                voiceEventTapSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, voiceEventTap, 0)
                if let voiceEventTapSource {
                    CFRunLoopAddSource(CFRunLoopGetMain(), voiceEventTapSource, .commonModes)
                } else {
                    CFMachPortInvalidate(voiceEventTap)
                    self.voiceEventTap = nil
                }
            }
        }
        // When CGEventTap is active it already sees global + local flagsChanged events.
        // Only install AppKit flagsChanged monitors as fallback when tap creation fails.
        if voiceEventTap == nil {
            if hotkeyMonitor == nil {
                hotkeyMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.flagsChanged]) { [weak self] event in
                    DispatchQueue.main.async {
                        self?.handleFlagsChanged(event)
                    }
                }
            }
            if localHotkeyMonitor == nil {
                localHotkeyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.flagsChanged]) { [weak self] event in
                    self?.handleFlagsChanged(event)
                    return event
                }
            }
        } else {
            if let hotkeyMonitor {
                NSEvent.removeMonitor(hotkeyMonitor)
                self.hotkeyMonitor = nil
            }
            if let localHotkeyMonitor {
                NSEvent.removeMonitor(localHotkeyMonitor)
                self.localHotkeyMonitor = nil
            }
        }
        if keyMonitor == nil {
            keyMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown]) { [weak self] _ in
                DispatchQueue.main.async {
                    self?.cancelHotkeyIfActive()
                }
            }
        }
        if localKeyMonitor == nil {
            localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
                self?.cancelHotkeyIfActive()
                return event
            }
        }
    }

    private func removeHotkeyMonitors() {
        cancelDictation()
        if let voiceEventTapSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), voiceEventTapSource, .commonModes)
            self.voiceEventTapSource = nil
        }
        if let voiceEventTap {
            CGEvent.tapEnable(tap: voiceEventTap, enable: false)
            CFMachPortInvalidate(voiceEventTap)
            self.voiceEventTap = nil
        }
        if let hotkeyMonitor {
            NSEvent.removeMonitor(hotkeyMonitor)
            self.hotkeyMonitor = nil
        }
        if let localHotkeyMonitor {
            NSEvent.removeMonitor(localHotkeyMonitor)
            self.localHotkeyMonitor = nil
        }
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
        if let localKeyMonitor {
            NSEvent.removeMonitor(localKeyMonitor)
            self.localKeyMonitor = nil
        }
    }

    private func resetHotkeyState() {
        cancelHotkey()
        hotkeyCancelled = false
    }

    private func configuredModifierFlag() -> NSEvent.ModifierFlags? {
        switch voiceKey {
        case "fn": return .function
        case "left_option", "right_option": return .option
        case "custom":
            switch customModifier {
            case "option": return .option
            case "control": return .control
            case "shift": return .shift
            case "command": return .command
            case "function": return .function
            default: return nil
            }
        default: return nil
        }
    }

    private func handleFlagsChanged(_ event: NSEvent) {
        guard voiceKey != "none" else { return }
        let flags = event.modifierFlags
        if event.keyCode == configuredKeyCode {
            let isDown: Bool
            switch voiceKey {
            case "fn": isDown = flags.contains(.function)
            // keyCode distinguishes the physical side. `.option` remains stable on JIS layouts.
            case "left_option", "right_option": isDown = flags.contains(.option)
            case "custom":
                switch customModifier {
                case "option": isDown = flags.contains(.option)
                case "control": isDown = flags.contains(.control)
                case "shift": isDown = flags.contains(.shift)
                case "command": isDown = flags.contains(.command)
                case "function": isDown = flags.contains(.function)
                default: isDown = false
                }
            default: isDown = false
            }
            if isDown {
                var extra: NSEvent.ModifierFlags = [.command, .control, .shift, .option, .function]
                if let own = configuredModifierFlag() { extra.remove(own) }
                if !flags.intersection(extra).isEmpty {
                    cancelHotkey()
                    return
                }
                beginHotkeyPress()
            } else {
                endHotkeyPress()
            }
            return
        }
        // A different modifier changed while the configured key was held.
        if hotkeyPressed || pttStarted {
            if let own = configuredModifierFlag(), !flags.contains(own) {
                endHotkeyPress()
                return
            }
            let otherModifiers: NSEvent.ModifierFlags = [.command, .control, .shift, .option, .function]
            if !flags.intersection(otherModifiers).isEmpty {
                cancelHotkey()
            }
        }
    }

    private func cancelDictation() {
        guard let press = dictation else { return }
        dictation = nil
        if press.phase == .recording {
            emit(["v": protocolVersion, "kind": "event", "event": "dictation_hotkey", "action": "cancel", "token": press.token])
        }
    }

    private func handleDictationKey(_ event: NSEvent, _ cg: CGEvent) -> Bool {
        guard let key = dictationKey, let code = dictationCodes[key] else { return false }
        if event.keyCode != code {
            let overlapping = dictation != nil && dictation?.phase != .released
            cancelDictation()
            return overlapping
        }
        let flags = event.modifierFlags.intersection([.command, .control, .shift, .option, .function])
        let modifier: NSEvent.ModifierFlags = key == "Fn" ? .function : .option
        let held = CGEventSource.keyState(.hidSystemState, key: code)
        guard cg.getIntegerValueField(.eventSourceUnixProcessID) == 0,
              AXIsProcessTrusted(), !hotkeyPressed, !pttStarted,
              held ? flags == modifier : flags.isEmpty else {
            cancelHotkeyIfActive()
            return true
        }
        if !held {
            guard let press = dictation, press.phase == .recording else {
                cancelDictation()
                return true
            }
            press.phase = .released
            emit(["v": protocolVersion, "kind": "event", "event": "dictation_hotkey", "action": "end", "token": press.token])
            return true
        }
        cancelDictation()
        guard abs(ProcessInfo.processInfo.systemUptime - event.timestamp) < 0.15 else { return true }
        dictationGate.revoke()
        let token = UUID().uuidString
        emit(["v": protocolVersion, "kind": "event", "event": "dictation_hotkey",
              "action": "prepare", "token": token, "key": key])
        let press = DictationPress(gate: dictationGate, token: token)
        dictation = press
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(holdMs)) { [weak self, weak press] in
            guard let self, let press, self.dictation === press, press.phase == .preparing,
                  CGEventSource.keyState(.hidSystemState, key: code) else { return }
            let ready = press.valid()
            guard CGEventSource.keyState(.hidSystemState, key: code) else { return }
            if ready { press.phase = .recording } else { self.dictation = nil }
            self.emit(["v": protocolVersion, "kind": "event", "event": "dictation_hotkey",
                       "action": ready ? "start" : "unavailable", "token": press.token, "key": key, "appName": press.appName])
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 75) { [weak self, weak press] in
            if let self, let press, self.dictation === press { self.cancelDictation() }
        }
        return true
    }

    private func cancelHotkeyIfActive() {
        cancelDictation()
        guard voiceKey != "none", hotkeyPressed || pttStarted else { return }
        cancelHotkey()
    }

    private func beginHotkeyPress() {
        if hotkeyPressed { return }
        hotkeyPressed = true
        hotkeyCancelled = false
        pttStarted = false
        // Give the UI an immediate preparation signal. Audio capture still waits
        // for the hold threshold so a short tap does not submit speech.
        emitVoiceHotkey("ptt_prepare")
        hotkeyPressUptime = ProcessInfo.processInfo.systemUptime
        hotkeyPressSinceKeyDown = CGEventSource.secondsSinceLastEventType(
            .combinedSessionState,
            eventType: .keyDown
        )
        holdTimer?.invalidate()
        holdTimer = Timer.scheduledTimer(withTimeInterval: Double(holdMs) / 1_000, repeats: false) {
            [weak self] _ in
            guard let self, self.hotkeyPressed, !self.hotkeyCancelled else { return }
            if self.otherKeyPressedSinceHotkeyDown() {
                self.cancelHotkey()
                return
            }
            self.pttStarted = true
            self.emitVoiceHotkey("ptt_start")
        }
    }

    // No Accessibility trust needed: a keyDown newer than the hotkey press means another key was typed.
    private func otherKeyPressedSinceHotkeyDown() -> Bool {
        let elapsed = max(0, ProcessInfo.processInfo.systemUptime - hotkeyPressUptime)
        let sinceKeyDown = CGEventSource.secondsSinceLastEventType(
            .combinedSessionState,
            eventType: .keyDown
        )
        guard sinceKeyDown.isFinite, sinceKeyDown >= 0 else { return false }
        return sinceKeyDown < elapsed
            && (!hotkeyPressSinceKeyDown.isFinite || sinceKeyDown < hotkeyPressSinceKeyDown + elapsed - 0.015)
    }

    private func endHotkeyPress() {
        if !hotkeyPressed {
            hotkeyCancelled = false
            return
        }
        holdTimer?.invalidate()
        holdTimer = nil
        let wasPtt = pttStarted
        hotkeyPressed = false
        hotkeyCancelled = false
        pttStarted = false
        if wasPtt {
            emitVoiceHotkey("ptt_end")
        } else {
            emitVoiceHotkey("cancel")
        }
    }

    private func cancelHotkey() {
        holdTimer?.invalidate()
        holdTimer = nil
        let wasActive = hotkeyPressed || pttStarted
        hotkeyPressed = false
        pttStarted = false
        hotkeyCancelled = true
        if wasActive {
            emitVoiceHotkey("cancel")
        }
    }

    private func emitVoiceHotkey(_ action: String) {
        emit(["v": protocolVersion, "kind": "event", "event": "voice_hotkey", "action": action])
    }

    // MARK: - Permissions

    private func microphonePermission() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .notDetermined: return "not-determined"
        case .authorized: return "granted"
        case .denied: return "denied"
        case .restricted: return "restricted"
        @unknown default: return "unknown"
        }
    }

    private func speechPermission() -> String {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .notDetermined: return "not-determined"
        case .authorized: return "granted"
        case .denied: return "denied"
        case .restricted: return "restricted"
        @unknown default: return "unknown"
        }
    }

    private func requestMicrophoneAccess(_ completion: @escaping (Bool) -> Void) {
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            completion(true)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                DispatchQueue.main.async { completion(granted) }
            }
        default:
            completion(false)
        }
    }

    private func requestSpeechAccess(_ completion: @escaping (Bool) -> Void) {
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized:
            completion(true)
        case .notDetermined:
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async { completion(status == .authorized) }
            }
        default:
            completion(false)
        }
    }

    private func emitCaptureError(_ code: String, _ message: String) {
        emit([
            "v": protocolVersion,
            "kind": "event",
            "event": "native_stt_error",
            "code": code,
            "message": message,
        ])
    }

    // MARK: - Audio capture

    private func handleStartAudioCapture(_ request: [String: Any], id: String) {
        let mode = request["mode"] as? String ?? ""
        let locale = request["locale"] as? String ?? "auto"
        guard mode == "pcm_stream" || mode == "native_stt" else {
            respondError(id: id, code: "invalid_mode", message: "unknown capture mode")
            return
        }
        stopAudioCapture(finalize: false)
        respond(id: id, data: ["started": true])
        captureGeneration &+= 1
        let generation = captureGeneration
        requestMicrophoneAccess { [weak self] granted in
            guard let self else { return }
            guard self.captureGeneration == generation else { return }
            if !granted {
                self.emitCaptureError("microphone_denied", "microphone access was denied")
                return
            }
            if mode == "pcm_stream" {
                self.startPcmCapture()
                return
            }
            self.requestSpeechAccess { speechGranted in
                guard self.captureGeneration == generation else { return }
                if !speechGranted {
                    self.emitCaptureError("speech_recognition_denied", "speech recognition access was denied")
                    return
                }
                self.startNativeStt(locale: locale)
            }
        }
    }

    private func startPcmCapture() {
        stopAudioCapture(finalize: false)
        let input = audioEngine.inputNode
        let inputFormat = input.outputFormat(forBus: 0)
        guard
            inputFormat.sampleRate > 0,
            let targetFormat = AVAudioFormat(
                commonFormat: .pcmFormatInt16,
                sampleRate: Double(pcmSampleRate),
                channels: 1,
                interleaved: true
            ),
            let converter = AVAudioConverter(from: inputFormat, to: targetFormat)
        else {
            emitCaptureError("capture_failed", "microphone format is unavailable")
            return
        }
        pendingPcm.removeAll()
        captureMode = "pcm_stream"
        installCaptureTap(format: inputFormat) { [weak self] buffer in
            self?.appendConvertedPcm(buffer, converter: converter, targetFormat: targetFormat)
        }
        do {
            audioEngine.prepare()
            try audioEngine.start()
        } catch {
            stopAudioCapture(finalize: false)
            emitCaptureError("capture_failed", "audio engine could not start")
        }
    }

    private func installCaptureTap(format: AVAudioFormat, handler: @escaping (AVAudioPCMBuffer) -> Void) {
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        audioEngine.inputNode.installTap(onBus: 0, bufferSize: 2_048, format: format) { buffer, _ in
            handler(buffer)
        }
        tapInstalled = true
    }

    private func appendConvertedPcm(
        _ buffer: AVAudioPCMBuffer,
        converter: AVAudioConverter,
        targetFormat: AVAudioFormat
    ) {
        let ratio = targetFormat.sampleRate / max(buffer.format.sampleRate, 1)
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 64
        guard let output = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: capacity) else { return }
        var supplied = false
        var conversionError: NSError?
        let status = converter.convert(to: output, error: &conversionError) { _, outStatus in
            if supplied {
                outStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            outStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, output.frameLength > 0, let samples = output.int16ChannelData?[0] else {
            return
        }
        let data = Data(bytes: samples, count: Int(output.frameLength) * 2)
        audioLock.lock()
        pendingPcm.append(data)
        audioLock.unlock()
        drainPcm()
    }

    private func drainPcm() {
        while true {
            audioLock.lock()
            guard pendingPcm.count >= pcmChunkBytes else {
                audioLock.unlock()
                return
            }
            let chunk = Data(pendingPcm.prefix(pcmChunkBytes))
            pendingPcm.removeFirst(pcmChunkBytes)
            audioLock.unlock()
            emitAsync([
                "v": protocolVersion,
                "kind": "event",
                "event": "audio_chunk",
                "pcmBase64": chunk.base64EncodedString(),
                "sampleRate": pcmSampleRate,
                "rmsLevel": rmsLevel(of: chunk),
            ])
        }
    }

    private func rmsLevel(of data: Data) -> Double {
        let bytes = [UInt8](data)
        let sampleCount = bytes.count / 2
        guard sampleCount > 0 else { return 0 }
        var sum = 0.0
        for index in 0..<sampleCount {
            let lo = UInt16(bytes[index * 2])
            let hi = UInt16(bytes[index * 2 + 1])
            let value = Double(Int16(bitPattern: lo | (hi << 8))) / 32_768.0
            sum += value * value
        }
        let rms = (sum / Double(sampleCount)).squareRoot()
        return min(1.0, max(0.0, rms * 3.0))
    }

    // MARK: - Native speech recognition (Tier 0)

    private func startNativeStt(locale: String) {
        stopAudioCapture(finalize: false)
        // macOS 26 SpeechTranscriber would be preferred here, but it requires a newer SDK
        // than this helper builds against; SFSpeechRecognizer covers Tier 0 on-device today.
        guard let recognizer = makeRecognizer(locale: locale) else {
            emitCaptureError("native_offline_unavailable", "on-device speech recognition is unavailable")
            return
        }
        guard recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            emitCaptureError("native_offline_unavailable", "on-device dictation pack is not installed")
            return
        }
        let input = audioEngine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else {
            emitCaptureError("capture_failed", "microphone format is unavailable")
            return
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.requiresOnDeviceRecognition = true
        if #available(macOS 13.0, *) {
            request.addsPunctuation = true
        }
        sttSession += 1
        let session = sttSession
        recognitionRequest = request
        self.recognizer = recognizer
        captureMode = "native_stt"
        installCaptureTap(format: format) { [weak self] buffer in
            request.append(buffer)
            self?.emitAudioLevel(from: buffer)
        }
        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.sttSession == session else { return }
                if let result {
                    let text = result.bestTranscription.formattedString
                    if result.isFinal {
                        self.emit([
                            "v": protocolVersion,
                            "kind": "event",
                            "event": "native_stt_final",
                            "text": text,
                        ])
                        self.finishNativeStt()
                        return
                    }
                    self.emit([
                        "v": protocolVersion,
                        "kind": "event",
                        "event": "native_stt_partial",
                        "text": text,
                    ])
                }
                if let error {
                    self.emitCaptureError("capture_failed", error.localizedDescription)
                    self.finishNativeStt()
                }
            }
        }
        do {
            audioEngine.prepare()
            try audioEngine.start()
        } catch {
            // Cancel any pending recognition task even when the engine failed to start so it does not hang on a missing stream.
            recognitionTask?.cancel()
            finishNativeStt()
            emitCaptureError("capture_failed", "audio engine could not start")
        }
    }

    private func makeRecognizer(locale: String) -> SFSpeechRecognizer? {
        let identifier: String
        switch locale {
        case "zh": identifier = "zh-CN"
        case "en": identifier = "en-US"
        default:
            let preferred = Locale.preferredLanguages.first ?? "en-US"
            identifier = preferred.hasPrefix("zh") ? "zh-CN" : "en-US"
        }
        return SFSpeechRecognizer(locale: Locale(identifier: identifier)) ?? SFSpeechRecognizer()
    }

    private func emitAudioLevel(from buffer: AVAudioPCMBuffer) {
        let now = Date()
        // Both the audio tap thread and main thread emit RMS levels; guard the throttle timestamp under the lock.
        audioLock.lock()
        let tooSoon = now.timeIntervalSince(lastLevelEmit) < 0.1
        if !tooSoon { lastLevelEmit = now }
        audioLock.unlock()
        if tooSoon { return }
        guard let channel = buffer.floatChannelData?[0] else { return }
        let count = Int(buffer.frameLength)
        guard count > 0 else { return }
        var sum = 0.0
        for index in 0..<count {
            let value = Double(channel[index])
            sum += value * value
        }
        let level = min(1.0, max(0.0, (sum / Double(count)).squareRoot() * 3.0))
        emitAsync(["v": protocolVersion, "kind": "event", "event": "audio_level", "rmsLevel": level])
    }

    private func finishNativeStt() {
        sttSession += 1
        recognitionRequest = nil
        recognitionTask = nil
        recognizer = nil
        captureMode = "none"
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        if audioEngine.isRunning {
            audioEngine.stop()
        }
    }

    // MARK: - Hardware configuration changes

    private func handleCaptureConfigurationChange() {
        let wasCapturing = captureMode != "none"
        if wasCapturing {
            stopAudioCapture(finalize: false)
        }
        // Reset the engine even while idle so the next mic start does not see a stale inputNode.
        audioEngine.reset()
        if wasCapturing {
            emitCaptureError("capture_failed", "audio input device changed; please retry")
        }
    }

    private func handlePlaybackConfigurationChange() {
        guard pcmPlaying else { return }
        playerNode.stop()
        if playbackEngine.isRunning {
            playbackEngine.stop()
        }
        playbackEngine.reset()
        // `reset()` keeps the player attached; clearing this flag would re-attach and trip AVAudioEngine.
        playbackSampleRate = 0
        pcmPlaying = false
        pendingPlayBuffers = 0
        finalPlaybackScheduled = false
        playbackGeneration &+= 1
        emitPlaybackEnded("error")
    }

    private func stopAudioCapture(finalize: Bool) {
        captureGeneration &+= 1
        let mode = captureMode
        captureMode = "none"
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        if audioEngine.isRunning {
            audioEngine.stop()
        }
        audioLock.lock()
        let tail = finalize && mode == "pcm_stream" ? pendingPcm : Data()
        pendingPcm.removeAll()
        audioLock.unlock()
        if !tail.isEmpty {
            // Flush even a short tail chunk before emitting the stop_capture response:
            // host inference depends on ordering (an async write could reorder after the response and drop the tail).
            emit([
                "v": protocolVersion,
                "kind": "event",
                "event": "audio_chunk",
                "pcmBase64": tail.base64EncodedString(),
                "sampleRate": pcmSampleRate,
                "rmsLevel": rmsLevel(of: tail),
            ])
        }
        if !finalize {
            // cancel_capture must invalidate recognition even when a prior stop_capture set mode to "none".
            sttSession += 1
            recognitionTask?.cancel()
            recognitionRequest = nil
            recognitionTask = nil
        } else if mode == "native_stt" {
            recognitionRequest?.endAudio()
            // Keep the task alive until the final callback lands.
            recognitionRequest = nil
        } else {
            recognitionRequest = nil
            recognitionTask = nil
        }
    }

    // MARK: - Speech synthesis

    private func handleSpeakNative(_ request: [String: Any], id: String) {
        guard let text = request["text"] as? String, !text.isEmpty else {
            respondError(id: id, code: "invalid_text", message: "speech text is empty")
            return
        }
        let rate = number(request["rate"]).map { max(0.5, min(2.0, $0)) } ?? 1.0
        respond(id: id, data: ["speaking": true])
        speak(text: text, rate: rate)
    }

    private func speak(text: String, rate: Double) {
        // Keep both speech engines mutually exclusive: stop PCM playback before starting system TTS.
        if pcmPlaying {
            stopPlayback(emitEvent: false)
        }
        if speechSynthesizer.isSpeaking {
            speechSynthesizer.stopSpeaking(at: .immediate)
        }
        let utterance = AVSpeechUtterance(string: text)
        let chinese = text.range(of: "\\p{Han}", options: .regularExpression) != nil
        utterance.voice = preferredVoice(chinese: chinese)
        let scaled = Double(AVSpeechUtteranceDefaultSpeechRate) * rate
        utterance.rate = Float(min(
            Double(AVSpeechUtteranceMaximumSpeechRate),
            max(Double(AVSpeechUtteranceMinimumSpeechRate), scaled)
        ))
        activeUtterance = utterance
        speechSynthesizer.speak(utterance)
    }

    private func preferredVoice(chinese: Bool) -> AVSpeechSynthesisVoice? {
        let prefix = chinese ? "zh" : "en"
        let candidates = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix(prefix) }
        if let premium = candidates.first(where: { $0.quality == .premium }) { return premium }
        if let enhanced = candidates.first(where: { $0.quality == .enhanced }) { return enhanced }
        return AVSpeechSynthesisVoice(language: chinese ? "zh-CN" : "en-US")
    }

    // MARK: - PCM playback

    private func handlePlayPcm(_ request: [String: Any], id: String) {
        guard let sampleRate = number(request["sampleRate"]), sampleRate > 0 else {
            respondError(id: id, code: "invalid_sample_rate", message: "sample rate is invalid")
            return
        }
        guard let base64 = request["pcmBase64"] as? String, let data = Data(base64Encoded: base64) else {
            respondError(id: id, code: "invalid_pcm", message: "pcm payload is invalid")
            return
        }
        let isFinal = (request["final"] as? Bool) ?? false
        respond(id: id, data: ["queued": data.count])
        playPcm(data: data, sampleRate: sampleRate, final: isFinal)
    }

    private func playPcm(data: Data, sampleRate: Double, final: Bool) {
        if data.isEmpty {
            if final {
                finalPlaybackScheduled = true
                if pendingPlayBuffers == 0 {
                    pcmPlaying = false
                    finalPlaybackScheduled = false
                    emitPlaybackEnded("completed")
                    stopPlaybackEngineIfIdle()
                }
            }
            return
        }
        guard preparePlaybackEngine(sampleRate: sampleRate) else {
            emitPlaybackEnded("error")
            return
        }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1) else {
            emitPlaybackEnded("error")
            return
        }
        let frameCount = data.count / 2
        guard
            frameCount > 0,
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frameCount)),
            let channel = buffer.floatChannelData?[0]
        else {
            emitPlaybackEnded("error")
            return
        }
        buffer.frameLength = AVAudioFrameCount(frameCount)
        let bytes = [UInt8](data)
        for index in 0..<frameCount {
            let lo = UInt16(bytes[index * 2])
            let hi = UInt16(bytes[index * 2 + 1])
            channel[index] = Float(Int16(bitPattern: lo | (hi << 8))) / 32_768.0
        }
        let generation = playbackGeneration
        pendingPlayBuffers += 1
        if final { finalPlaybackScheduled = true }
        pcmPlaying = true
        // `.dataPlayedBack` fires after the buffer leaves the speaker, so the tail is not cut off.
        playerNode.scheduleBuffer(buffer, at: nil, options: [], completionCallbackType: .dataPlayedBack) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, self.playbackGeneration == generation else { return }
                self.pendingPlayBuffers = max(0, self.pendingPlayBuffers - 1)
                guard self.pcmPlaying, self.finalPlaybackScheduled, self.pendingPlayBuffers == 0 else { return }
                self.pcmPlaying = false
                self.finalPlaybackScheduled = false
                self.emitPlaybackEnded("completed")
                self.stopPlaybackEngineIfIdle()
            }
        }
        if !playerNode.isPlaying {
            playerNode.play()
        }
    }

    private func preparePlaybackEngine(sampleRate: Double) -> Bool {
        if !playerAttached {
            playbackEngine.attach(playerNode)
            playerAttached = true
        }
        if playbackSampleRate != sampleRate || !playbackEngine.isRunning {
            playerNode.stop()
            pendingPlayBuffers = 0
            finalPlaybackScheduled = false
            playbackGeneration &+= 1
            if playbackEngine.isRunning {
                playbackEngine.stop()
            }
            playbackEngine.disconnectNodeOutput(playerNode)
            guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1) else {
                return false
            }
            playbackEngine.connect(playerNode, to: playbackEngine.mainMixerNode, format: format)
            playbackSampleRate = sampleRate
            playbackEngine.prepare()
            do {
                try playbackEngine.start()
            } catch {
                return false
            }
        }
        return true
    }

    private func stopPlayback(emitEvent: Bool = true) {
        activeUtterance = nil
        let wasSpeaking = speechSynthesizer.isSpeaking
        let stoppedSpeaking = wasSpeaking && speechSynthesizer.stopSpeaking(at: .immediate)
        let wasPcm = pcmPlaying
        pcmPlaying = false
        pendingPlayBuffers = 0
        finalPlaybackScheduled = false
        playbackGeneration &+= 1
        if wasPcm {
            playerNode.stop()
        }
        stopPlaybackEngineIfIdle()
        if emitEvent, wasSpeaking || wasPcm, !stoppedSpeaking {
            emitPlaybackEnded("interrupted")
        }
    }

    private func stopPlaybackEngineIfIdle() {
        guard !pcmPlaying, playbackEngine.isRunning else { return }
        playbackEngine.stop()
    }

    private func emitPlaybackEnded(_ reason: String) {
        emit(["v": protocolVersion, "kind": "event", "event": "playback_ended", "reason": reason])
    }
}
