import Foundation

/// An installed voice, in the terms the choice needs.
struct Voice: Equatable {
    var id: String
    /// BCP 47, e.g. "en-US".
    var language: String
    /// Higher is better: `AVSpeechSynthesisVoiceQuality.rawValue`.
    var quality: Int
    /// A joke voice (Bells, Zarvox, …), never chosen.
    var isNovelty = false
}

/// Which language a text is read in, and which voice reads it: plain
/// functions, so they can be tested without the speech synthesizer.
enum VoiceChoice {
    /// Fewer letters than this say too little for language detection: "chat" could be French.
    static let minimumLettersToDetect = 20

    /// The language to read `text` in: the declared tag when there is one,
    /// else what `detect` finds in a text long enough or with letters English
    /// does not have, else the language its script suggests, else English.
    static func language(of text: String, declared: String?, detect: (String) -> String?) -> String {
        if let declared = declared?.trimmingCharacters(in: .whitespacesAndNewlines), LanguageTag(declared) != nil { return declared }
        let letters = text.unicodeScalars.filter(\.properties.isAlphabetic)
        if letters.count >= minimumLettersToDetect, let found = detect(text) { return found }
        if letters.contains(where: { (0x3040...0x30FF).contains($0.value) }) { return "ja" }
        if letters.contains(where: { (0xAC00...0xD7AF).contains($0.value) }) { return "ko" }
        if letters.contains(where: \.properties.isIdeographic) { return "zh" }
        if letters.contains(where: { !$0.isASCII }), let found = detect(text) { return found }
        return "en"
    }

    /// The id of the voice for `tag`: the voices of exactly that language and
    /// region if there are any, else of the same language; among these the
    /// best quality, and among equals the system's own choice (`systemDefault`).
    /// Nil when no voice speaks the language.
    static func pick(_ tag: String, from voices: [Voice], systemDefault: String?) -> String? {
        guard let wanted = LanguageTag(tag) else { return nil }
        let usable = voices.filter { !$0.isNovelty && LanguageTag($0.language)?.language == wanted.language }
        let exact = wanted.regionalTags.lazy
            .map { tag in usable.filter { LanguageTag($0.language)?.regional == tag } }
            .first { !$0.isEmpty }
        let candidates = exact ?? usable
        let best = candidates.map(\.quality).max()
        let top = candidates.filter { $0.quality == best }
        return (top.first { $0.id == systemDefault } ?? top.first)?.id
    }

    /// `tag` with a region, as the system names its voices: "en" → "en-US", "zh-Hant" → "zh-TW".
    static func regionalTag(_ tag: String) -> String {
        guard let parsed = LanguageTag(tag) else { return tag }
        if let first = parsed.regionalTags.first { return first }
        return LanguageTag(Locale.Language(identifier: tag).maximalIdentifier)?.regional ?? tag
    }
}

/// The parts of a BCP 47 tag that matter for a voice, spaces around it aside.
/// Nil for an empty or undetermined ("und") tag.
struct LanguageTag: Equatable {
    var language: String
    var script: String?
    var region: String?

    init?(_ tag: String) {
        let parts = tag.trimmingCharacters(in: .whitespacesAndNewlines).split(whereSeparator: { $0 == "-" || $0 == "_" }).map(String.init)
        guard let first = parts.first?.lowercased(), first != "und" else { return nil }
        language = first
        for part in parts.dropFirst() {
            if part.count == 4, script == nil { script = part.capitalized }
            if part.count == 2 || (part.count == 3 && part.allSatisfy(\.isNumber)), region == nil { region = part.uppercased() }
        }
    }

    /// "en-US"; nil without a region.
    var regional: String? { region.map { "\(language)-\($0)" } }

    /// The voices' tags that count as an exact match, best first. Chinese
    /// without a matching region goes by its script, because the voices of
    /// other regions may speak another language (zh-HK is Cantonese).
    var regionalTags: [String] {
        var tags = regional.map { [$0] } ?? []
        if language == "zh" { tags.append(script == "Hant" ? "zh-TW" : "zh-CN") }
        return tags
    }
}
