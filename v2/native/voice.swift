import AVFoundation
import Foundation
import CoreGraphics

let arguments = CommandLine.arguments
if arguments.count == 2 && arguments[1] == "--check-screen" {
    exit(CGPreflightScreenCaptureAccess() ? 0 : 1)
}

let modifiers: [CGKeyCode] = [54, 55, 56, 60, 58, 61, 59, 62, 63]
func down(_ code: CGKeyCode) -> Bool {
    CGEventSource.keyState(.hidSystemState, key: code)
}

if arguments.count > 1 && ["--watch-voice-modifier", "--watch-voice-modifiers"].contains(arguments[1]) {
    let single = arguments[1] == "--watch-voice-modifier"
    var selected = Set<CGKeyCode>()
    for argument in arguments.dropFirst(2) {
        guard let code = CGKeyCode(argument), String(code) == argument,
              modifiers.contains(code), single || code != 63, selected.insert(code).inserted else { exit(2) }
    }
    guard single ? selected.count == 1 : (2...4).contains(selected.count) else { exit(2) }
    FileHandle.standardOutput.write(Data("ready\n".utf8))
    guard readLine() == "arm" else { exit(1) }
    let excluded = modifiers.filter { !selected.contains($0) } + [53]
    enum Phase {
        case waitingForRelease, idle, preparing(UInt64), held(UInt64)
    }
    var phase = Phase.waitingForRelease
    func transition(_ next: Phase, _ event: String) {
        phase = next
        FileHandle.standardOutput.write(Data((event + "\n").utf8))
    }

    let parent = getppid()
    var keyDowns = CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown)
    while parent > 1 && getppid() == parent {
        var pressed = 0
        for code in selected where down(code) { pressed += 1 }
        // Modifiers generate flagsChanged. Count keyDown even while idle to catch a
        // letter pressed between polls with the chord, without reading what was typed.
        let current = CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown)
        let typed = current != keyDowns
        keyDowns = current
        if case .idle = phase, pressed == 0 {
            usleep(40_000)
            continue
        }
        let interrupted = typed || excluded.contains(where: down)
        let complete = pressed == selected.count
        let now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
        switch phase {
        case .waitingForRelease: break
        case .idle:
            if interrupted { phase = .waitingForRelease }
            else if complete { transition(.preparing(now), "prepare") }
        case .preparing(let start), .held(let start):
            if interrupted || now - start >= 62_000_000_000 {
                transition(.waitingForRelease, "cancel")
            } else if !complete {
                if case .held = phase { transition(.waitingForRelease, "released") }
                else { transition(.waitingForRelease, "cancel") }
            } else if case .preparing = phase, now - start >= 300_000_000 {
                transition(.held(start), "held")
            }
        }
        if pressed == 0 { phase = .idle }
        usleep(12_000)
    }
    exit(0)
}

if arguments.count > 1 && arguments[1] == "--watch-voice-key" {
    guard arguments.count == 5, let key = CGKeyCode(arguments[2]), key < 128,
          let mask = Int(arguments[3]), (1...15).contains(mask),
          let pressed = Double(arguments[4]), pressed.isFinite else { exit(2) }
    let groups: [[CGKeyCode]] = [[59, 62], [58, 61], [56, 60], [55, 54]]
    let elapsed = max(0, min(300, Date().timeIntervalSince1970 * 1000 - pressed))
    let start = ProcessInfo.processInfo.systemUptime
    var listening = false
    var cancelled = false
    while ProcessInfo.processInfo.systemUptime - start < 62 {
        if cancelled || down(53) {
            if !cancelled { FileHandle.standardOutput.write(Data("cancel\n".utf8)) }
            cancelled = true
            if !down(key) { exit(0) }
            usleep(12_000)
            continue
        }
        var flags = 0
        for (index, codes) in groups.enumerated() where codes.contains(where: down) {
            flags |= 1 << index
        }
        if flags & ~mask != 0 { exit(1) }
        if flags != mask || !down(key) {
            if listening { FileHandle.standardOutput.write(Data("released\n".utf8)) }
            exit(0)
        }
        if !listening && (ProcessInfo.processInfo.systemUptime - start) * 1000 + elapsed >= 300 {
            listening = true
            FileHandle.standardOutput.write(Data("held\n".utf8))
        }
        usleep(12_000)
    }
    exit(1)
}
if arguments.count > 1 {
    // Check both sides separately. Aggregate flags cannot distinguish left from right.
    guard arguments.count == 3, arguments[1] == "--check-voice-key",
          let selected = CGKeyCode(arguments[2]), String(selected) == arguments[2],
          modifiers.contains(selected) else { exit(2) }
    for code in modifiers where code != selected {
        if down(code) { exit(1) }
    }
    exit(down(selected) ? 0 : 1)
}

// Keep framework diagnostics off the binary response channel.
let response = FileHandle(fileDescriptor: dup(STDOUT_FILENO), closeOnDealloc: true)
guard dup2(STDERR_FILENO, STDOUT_FILENO) >= 0 else { exit(1) }

struct Request: Decodable {
    let id: String
    let text: String
}

final class Sentence {
    private let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
    private var converter: AVAudioConverter?
    private var samples = Data()
    private var finished = false
    private let lock = NSLock()

    func receive(_ buffer: AVAudioBuffer, id: String) {
        lock.lock()
        defer { lock.unlock() }
        guard !finished else { return }
        guard let pcm = buffer as? AVAudioPCMBuffer else { exit(1) }
        let end = pcm.frameLength == 0
        if converter == nil { converter = AVAudioConverter(from: pcm.format, to: format) }
        guard let converter,
              let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192) else { exit(1) }
        var supplied = false
        while true {
            let status = converter.convert(to: output, error: nil) { _, status in
                if end { status.pointee = .endOfStream; return nil }
                if supplied { status.pointee = .noDataNow; return nil }
                supplied = true
                status.pointee = .haveData
                return pcm
            }
            guard status != .error, let channel = output.floatChannelData?[0] else { exit(1) }
            samples.append(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
            guard samples.count <= 44100 * 120 * 4 else { exit(1) }
            if status != .haveData { break }
        }
        if end {
            finished = true
            var header = Data(id.utf8)
            var frames = UInt32(samples.count / 4).littleEndian
            withUnsafeBytes(of: &frames) { header.append(contentsOf: $0) }
            response.write(header)
            response.write(samples)
        }
    }
}

let synthesizer = AVSpeechSynthesizer()
guard let voice = AVSpeechSynthesisVoice.speechVoices().first(where: {
    $0.language == "zh-CN" && $0.identifier.hasPrefix("com.apple.")
}) else { exit(1) }

DispatchQueue.global().async {
    while let line = readLine() {
        guard let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)),
              UUID(uuidString: request.id) != nil, !request.text.isEmpty,
              request.text.utf16.count <= 480 else { exit(1) }
        DispatchQueue.main.async {
            let utterance = AVSpeechUtterance(string: request.text)
            utterance.voice = voice
            let sentence = Sentence()
            synthesizer.write(utterance) { sentence.receive($0, id: request.id) }
        }
    }
    exit(0)
}
RunLoop.main.run()
