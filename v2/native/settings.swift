import AppKit
import CoreGraphics

// Only return geometry for the Settings app. Never request accessibility or screen access.
func settingsBounds() -> CGRect? {
    guard let pid = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.systempreferences").first?.processIdentifier,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
    for item in windows {
        guard item[kCGWindowOwnerPID as String] as? pid_t == pid,
              item[kCGWindowLayer as String] as? Int == 0,
              let bounds = item[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary),
              rect.width >= 480, rect.height >= 320 else { continue }
        return rect
    }
    return nil
}

if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--preview" {
    let file = CommandLine.arguments[2]
    let name = URL(fileURLWithPath: file).deletingPathExtension().lastPathComponent as NSString
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingTail
    let attributes: [NSAttributedString.Key: Any] = [
        .font: NSFont.systemFont(ofSize: 13, weight: .medium),
        .foregroundColor: NSColor.labelColor, .paragraphStyle: paragraph
    ]
    let width = min(176, max(80, Int(ceil(name.size(withAttributes: attributes).width)) + 48))
    // A fixed bitmap avoids treating Retina backing pixels as drag-image points.
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: 36,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
        let context = NSGraphicsContext(bitmapImageRep: bitmap) else { exit(1) }
    NSGraphicsContext.current = context
    let shape = NSBezierPath(roundedRect: CGRect(x: 0.5, y: 0.5, width: CGFloat(width) - 1, height: 35), xRadius: 11, yRadius: 11)
    NSColor.windowBackgroundColor.setFill()
    shape.fill()
    NSColor.separatorColor.setStroke()
    shape.stroke()
    NSWorkspace.shared.icon(forFile: file).draw(in: CGRect(x: 6, y: 6, width: 24, height: 24))
    name.draw(in: CGRect(x: 36, y: 9, width: width - 46, height: 18), withAttributes: attributes)
    guard let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
    FileHandle.standardOutput.write(png)
    exit(0)
}

if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--icon" {
    let icon = NSWorkspace.shared.icon(forFile: CommandLine.arguments[2])
    var rect = CGRect(x: 0, y: 0, width: 192, height: 192)
    guard let image = icon.cgImage(forProposedRect: &rect, context: nil, hints: nil),
          let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { exit(1) }
    FileHandle.standardOutput.write(png)
    exit(0)
}

var previous: CGRect?
var missing = 0
while getppid() != 1 {
    let rect = autoreleasepool { settingsBounds() }
    if let rect {
        missing = 0
        if rect != previous {
            print(Int(rect.minX), Int(rect.minY), Int(rect.width), Int(rect.height))
            fflush(stdout)
            previous = rect
        }
    } else {
        missing += 1
        if missing >= 8 && previous != nil { break }
        if missing >= 40 { exit(0) }
    }
    Thread.sleep(forTimeInterval: 0.125)
}
