import AppKit
import CoreGraphics
import CoreFoundation
import Foundation

private let protocolVersion = 1
private let maxLineBytes = 256 * 1024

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

private final class WallaHelper {
    private let outputQueue = DispatchQueue(label: "walla.helper.output")
    private var dragZones: [DragZone] = []
    private var dragActive = false
    private var lastDragState = ""
    private var eventMonitor: Any?
    private var screenObserver: NSObjectProtocol?
    private var exiting = false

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
        eventMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) {
            [weak self] event in
            DispatchQueue.main.async {
                self?.handleMouse(event)
            }
        }
        emit([
            "v": protocolVersion,
            "kind": "event",
            "event": "ready",
            "capabilities": ["display_geometry", "drag_monitor"],
        ])
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            self?.readRequests()
        }
        RunLoop.main.run()
    }

    private func readRequests() {
        while let line = readLine(strippingNewline: true) {
            DispatchQueue.main.async { [weak self] in
                self?.handleLine(line)
            }
        }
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
        case "shutdown":
            respond(id: id, data: ["ok": true])
            finish(0)
        default:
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

    private func displaysPayload() -> [[String: Any]] {
        let screens = NSScreen.screens
        let primaryHeight = screens.first(where: {
            abs($0.frame.origin.x) < 0.01 && abs($0.frame.origin.y) < 0.01
        })?.frame.height ?? screens.first?.frame.height ?? 0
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
        let primaryHeight = NSScreen.screens.first(where: {
            abs($0.frame.origin.x) < 0.01 && abs($0.frame.origin.y) < 0.01
        })?.frame.height ?? NSScreen.screens.first?.frame.height ?? 0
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

    private func finish(_ code: Int32) {
        guard !exiting else { return }
        exiting = true
        if let eventMonitor {
            NSEvent.removeMonitor(eventMonitor)
            self.eventMonitor = nil
        }
        if let screenObserver {
            NotificationCenter.default.removeObserver(screenObserver)
            self.screenObserver = nil
        }
        exit(code)
    }
}

private let helper = WallaHelper()
helper.run()
