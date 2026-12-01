import Foundation
import Vision

/// A rectangle in image space, normalised to 0..1 with the origin at the top left
/// (`Box` of packages/protocol/src/core.ts).
public struct OcrBox: Codable, Equatable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

/// `OcrLine` of packages/protocol/src/core.ts.
public struct OcrLine: Codable, Equatable {
    public var text: String
    public var box: OcrBox
    /// 0..1
    public var confidence: Double

    public init(text: String, box: OcrBox, confidence: Double) {
        self.text = text
        self.box = box
        self.confidence = confidence
    }
}

/// `OcrResult` of packages/protocol/src/core.ts.
public struct OcrResult: Codable, Equatable {
    /// Lines joined with "\n", before any paragraph merging.
    public var text: String
    public var lines: [OcrLine]
    /// BCP 47 tags the recogniser was told to look for, most likely first.
    public var languages: [String]

    public init(text: String, lines: [OcrLine], languages: [String]) {
        self.text = text
        self.lines = lines
        self.languages = languages
    }
}

public enum OcrError: Error, Equatable {
    /// The data is not an image Vision can read, or recognition failed.
    case recognitionFailed(String)
}

/// Text recognition with the system's Vision framework: accurate mode, language
/// correction on, automatic language detection on, Simplified Chinese and
/// English preferred in that order. (Turning detection off makes English worse:
/// full-width brackets everywhere. Formulas come out wrong either way; tools
/// that need them read the image itself.)
public enum TextRecognizer {
    public static let languages = ["zh-Hans", "en-US"]

    /// Blocking; call it off the main thread. Lines come in Vision's reading order.
    public static func recognize(_ image: Data) throws -> OcrResult {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.recognitionLanguages = languages
        request.automaticallyDetectsLanguage = true
        do {
            try VNImageRequestHandler(data: image, options: [:]).perform([request])
        } catch {
            throw OcrError.recognitionFailed(error.localizedDescription)
        }
        let lines: [OcrLine] = (request.results ?? []).compactMap { observation in
            guard let candidate = observation.topCandidates(1).first else { return nil }
            let box = observation.boundingBox
            // Vision's box is normalised with the origin at the bottom left; flip it.
            return OcrLine(
                text: candidate.string,
                box: OcrBox(x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height),
                confidence: Double(candidate.confidence)
            )
        }
        return OcrResult(text: lines.map(\.text).joined(separator: "\n"), lines: lines, languages: languages)
    }
}
