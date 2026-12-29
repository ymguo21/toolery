import AppContracts
import AVFoundation
import Foundation
import NaturalLanguage

/// `SpeechService` on the system's speech synthesizer, with the voices
/// installed on this Mac. Nothing is downloaded and nothing leaves the Mac.
public final class SystemSpeechService: SpeechService {
    /// Made the first time something is read.
    private lazy var synthesizer = AVSpeechSynthesizer()
    private var used = false

    public init() {}

    public func speak(_ text: String, language: String?) {
        stop()
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let utterance = AVSpeechUtterance(string: text)
        // Without a voice for the language the system reads with its default voice.
        utterance.voice = Self.voice(for: VoiceChoice.language(of: text, declared: language, detect: Self.detect))
        used = true
        synthesizer.speak(utterance)
    }

    public func stop() {
        guard used else { return }
        synthesizer.stopSpeaking(at: .immediate)
    }

    private static func voice(for tag: String) -> AVSpeechSynthesisVoice? {
        let installed = AVSpeechSynthesisVoice.speechVoices()
        let voices = installed.map {
            Voice(id: $0.identifier, language: $0.language, quality: $0.quality.rawValue, isNovelty: $0.voiceTraits.contains(.isNoveltyVoice))
        }
        let systemDefault = AVSpeechSynthesisVoice(language: VoiceChoice.regionalTag(tag))?.identifier
        let id = VoiceChoice.pick(tag, from: voices, systemDefault: systemDefault)
        return installed.first { $0.identifier == id }
    }

    /// The language of `text` when the system is fairly sure of it.
    private static func detect(_ text: String) -> String? {
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(text)
        guard let (language, confidence) = recognizer.languageHypotheses(withMaximum: 1).first,
              language != .undetermined, confidence >= 0.5
        else { return nil }
        return language.rawValue
    }
}
