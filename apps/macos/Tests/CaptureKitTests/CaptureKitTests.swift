import CoreGraphics
import CoreText
import Foundation
import ImageIO
import Testing
@testable import CaptureKit

/// A white PNG with one line of black text per entry, drawn with Core Text.
func renderText(_ lines: [String], fontSize: CGFloat = 40, width: Int = 900) -> Data {
    let lineHeight = Int(fontSize * 2)
    let height = lineHeight * lines.count + Int(fontSize)
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    let font = CTFontCreateUIFontForLanguage(.system, fontSize, nil)!
    for (index, text) in lines.enumerated() {
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 0, green: 0, blue: 0, alpha: 1),
        ]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
        // Core Graphics has its origin at the bottom left: the first line goes highest.
        context.textPosition = CGPoint(x: 30, y: CGFloat(height - lineHeight * (index + 1)))
        CTLineDraw(line, context)
    }
    let image = context.makeImage()!
    let data = NSMutableData()
    let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    return data as Data
}

/// The tests that run Vision's real text recognition do not run on GitHub's
/// macOS runners. Since 2026-12-02 recognising an image without text never
/// returns there: it waits on a semaphore inside the TextRecognition
/// framework while holding Vision's detector queue, every other recognition
/// waits behind it, and `swift test` never ends. They run on real Macs.
enum RealVision {
    static let unavailable = ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true"
    static let reason: Comment = "Vision's text recognition hangs on GitHub's macOS runners"
}

@Suite struct ScreenshotTests {
    @Test func cancelledPickerGivesNilAndLeavesNothingBehind() throws {
        var directory: URL?
        let shooter = RegionScreenshotter { file in directory = file.deletingLastPathComponent() }
        #expect(try shooter.capture() == nil)
        let dir = try #require(directory)
        #expect(!FileManager.default.fileExists(atPath: dir.path))
    }

    @Test func capturedImageIsReturnedAndTheDirectoryRemoved() throws {
        let png = renderText(["x"])
        var directory: URL?
        var mode: Int?
        let shooter = RegionScreenshotter { file in
            directory = file.deletingLastPathComponent()
            mode = (try FileManager.default.attributesOfItem(atPath: directory!.path)[.posixPermissions] as? NSNumber)?.intValue
            try png.write(to: file)
        }
        #expect(try shooter.capture() == png)
        #expect(mode == 0o700)
        #expect(!FileManager.default.fileExists(atPath: try #require(directory).path))
    }

    @Test func aFileThatIsNotAnImageIsAnError() throws {
        var directory: URL?
        let shooter = RegionScreenshotter { file in
            directory = file.deletingLastPathComponent()
            try Data("not a png".utf8).write(to: file)
        }
        #expect(throws: ScreenshotError.notAnImage) { try shooter.capture() }
        #expect(!FileManager.default.fileExists(atPath: try #require(directory).path))
    }

    @Test func writerErrorsPassThroughAndStillClean() throws {
        var directory: URL?
        let shooter = RegionScreenshotter { file in
            directory = file.deletingLastPathComponent()
            try Data([1]).write(to: file)
            throw ScreenshotError.toolFailed("boom")
        }
        #expect(throws: ScreenshotError.toolFailed("boom")) { try shooter.capture() }
        #expect(!FileManager.default.fileExists(atPath: try #require(directory).path))
    }
}

@Suite struct TextRecognizerTests {
    /// Letters and digits only, so the check does not hang on how Vision renders
    /// spaces or full-width punctuation.
    func squeeze(_ text: String) -> String {
        String(text.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(Character.init)).lowercased()
    }

    @Test(.disabled(if: RealVision.unavailable, RealVision.reason))
    func recognisesChineseAndEnglishLinesInOrder() throws {
        let expected = ["Hello World 2026", "今天天气很好", "The quick brown fox"]
        let result = try TextRecognizer.recognize(renderText(expected))
        #expect(result.lines.map { squeeze($0.text) } == expected.map(squeeze))
        #expect(result.text == result.lines.map(\.text).joined(separator: "\n"))
        #expect(result.languages == ["zh-Hans", "en-US"])

        // Top-left origin: lines go down the image, and every box is inside it.
        let tops = result.lines.map(\.box.y)
        #expect(tops == tops.sorted())
        for line in result.lines {
            #expect(line.box.x >= 0 && line.box.y >= 0)
            #expect(line.box.x + line.box.width <= 1.0001 && line.box.y + line.box.height <= 1.0001)
            #expect(line.confidence > 0 && line.confidence <= 1)
        }
        // The first line was drawn in the top third of the image.
        #expect(try #require(tops.first) < 0.34)
    }

    @Test(.disabled(if: RealVision.unavailable, RealVision.reason))
    func blankImageGivesNoLines() throws {
        let result = try TextRecognizer.recognize(renderText([]))
        #expect(result.lines.isEmpty)
        #expect(result.text == "")
    }

    @Test(.disabled(if: RealVision.unavailable, RealVision.reason))
    func dataThatIsNotAnImageFails() {
        #expect(throws: OcrError.self) { try TextRecognizer.recognize(Data("nope".utf8)) }
    }

    @Test func encodesAsTheProtocolsOcrResult() throws {
        let result = OcrResult(text: "a", lines: [OcrLine(text: "a", box: OcrBox(x: 0.5, y: 0.25, width: 0.25, height: 0.125), confidence: 1)],
                               languages: ["en-US"])
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let json = String(decoding: try encoder.encode(result), as: UTF8.self)
        #expect(json == #"{"languages":["en-US"],"lines":[{"box":{"height":0.125,"width":0.25,"x":0.5,"y":0.25},"confidence":1,"text":"a"}],"text":"a"}"#)
    }
}
