import AVFoundation
import CoreGraphics
import ImageIO

@main
struct Clip {
    static func main() async throws {
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let destination = URL(fileURLWithPath: CommandLine.arguments[2])
        let files = try FileManager.default.contentsOfDirectory(atPath: root.path)
            .filter { $0.hasSuffix(".png") }.sorted()
        let width = 1440, height = 810
        let movie = root.appendingPathComponent("window.mov")
        let writer = try AVAssetWriter(outputURL: movie, fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
        ])
        writer.add(input)
        guard writer.startWriting() else { throw writer.error! }
        writer.startSession(atSourceTime: .zero)
        for name in files {
            while !input.isReadyForMoreMediaData {
                if let error = writer.error { throw error }
                try await Task.sleep(nanoseconds: 5_000_000)
            }
            try autoreleasepool {
                let file = root.appendingPathComponent(name)
                guard let src = CGImageSourceCreateWithURL(file as CFURL, nil),
                      let image = CGImageSourceCreateImageAtIndex(src, 0, nil),
                      let ms = Int64(file.deletingPathExtension().lastPathComponent) else { throw Failure.frame }
                var result: CVPixelBuffer?
                guard let pool = adaptor.pixelBufferPool,
                      CVPixelBufferPoolCreatePixelBuffer(nil, pool, &result) == kCVReturnSuccess,
                      let buffer = result else { throw Failure.buffer }
                CVPixelBufferLockBaseAddress(buffer, [])
                guard let context = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height,
                    bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue |
                        CGImageAlphaInfo.premultipliedFirst.rawValue) else { throw Failure.buffer }
                context.setFillColor(red: 0.91, green: 0.92, blue: 0.94, alpha: 1)
                context.fill(CGRect(x: 0, y: 0, width: width, height: height))
                let h = CGFloat(width) * CGFloat(image.height) / CGFloat(image.width)
                context.interpolationQuality = .high
                context.draw(image, in: CGRect(x: 0, y: CGFloat(height) - h, width: CGFloat(width), height: h))
                CVPixelBufferUnlockBaseAddress(buffer, [])
                if !adaptor.append(buffer, withPresentationTime: CMTime(value: ms, timescale: 1000)) {
                    throw writer.error ?? Failure.buffer
                }
            }
        }
        input.markAsFinished()
        await writer.finishWriting()
        if let error = writer.error { throw error }
        let combined = AVMutableComposition()
        for (asset, type) in [(AVURLAsset(url: movie), AVMediaType.video),
                              (AVURLAsset(url: root.appendingPathComponent("answer.wav")), AVMediaType.audio)] {
            guard let src = try await asset.loadTracks(withMediaType: type).first,
                  let track = combined.addMutableTrack(withMediaType: type, preferredTrackID: kCMPersistentTrackID_Invalid)
            else { throw Failure.track }
            let time = try await src.load(.timeRange)
            try track.insertTimeRange(time, of: src, at: .zero)
        }
        guard let exporter = AVAssetExportSession(asset: combined, presetName: AVAssetExportPresetHighestQuality)
            else { throw Failure.track }
        try await exporter.export(to: destination, as: .mp4)
        let final = AVURLAsset(url: destination)
        for type in [AVMediaType.video, .audio] {
            guard let track = try await final.loadTracks(withMediaType: type).first,
                  try await track.load(.timeRange).duration.seconds > 2 else { throw Failure.track }
        }
        print("Verified H.264 + audio, \(files.count) frames, \(try await final.load(.duration).seconds) seconds")
    }
    enum Failure: Error { case frame, buffer, track }
}
