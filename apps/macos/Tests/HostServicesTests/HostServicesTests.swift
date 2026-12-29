import AppContracts
import CaptureKit
import Foundation
import SelectionKit
import Testing
import TooleryCore
@testable import HostServices

/// Waits for a completion that must arrive on the main thread, exactly once.
/// The test itself runs off the main thread, so the main queue stays free.
func awaitMain<T>(_ start: (@escaping (T) -> Void) -> Void) -> (value: T?, onMain: Bool, calls: Int) {
    let done = DispatchSemaphore(value: 0)
    let lock = NSLock()
    var value: T?
    var onMain = true
    var calls = 0
    start { result in
        lock.lock()
        value = result
        onMain = onMain && Thread.isMainThread
        calls += 1
        lock.unlock()
        done.signal()
    }
    _ = done.wait(timeout: .now() + 10)
    Thread.sleep(forTimeInterval: 0.05) // a second call would show up here
    lock.lock(); defer { lock.unlock() }
    return (value, onMain, calls)
}

@Suite struct SelectionMappingTests {
    @Test func noSelectionLikeOutcomesAreNil() throws {
        for outcome: CaptureOutcome in [.noSelection, .failed(.noFocusedApp), .failed(.ownApp), .failed(.secureField), .failed(.secureInputEnabled)] {
            #expect(try SystemSelectionService.snapshot(from: outcome).get() == nil)
        }
    }

    @Test func capturedSelectionCarriesItselfAsTheToken() throws {
        let selection = CapturedSelection(text: "hi", method: .menuCopy, app: SourceApp(pid: 7, bundleID: "com.example", name: "Example"))
        let snapshot = try #require(try SystemSelectionService.snapshot(from: .captured(selection)).get())
        #expect(snapshot.text == "hi")
        #expect(snapshot.app == AppInfo(bundleId: "com.example", name: "Example"))
        #expect((snapshot.token as? CapturedSelection)?.app.pid == 7)
    }

    @Test func missingPermissionIsPermissionDenied() {
        for outcome: CaptureOutcome in [.failed(.noPermission), .failed(.keystrokeUnavailable)] {
            guard case let .failure(error) = SystemSelectionService.snapshot(from: outcome) else {
                Issue.record("expected an error")
                continue
            }
            #expect(error.code == "permission_denied")
            #expect(!error.message.isEmpty)
        }
        guard case let .failure(error) = SystemSelectionService.result(of: .failed(.noPermission), app: nil) else {
            Issue.record("expected an error")
            return
        }
        #expect(error.code == "permission_denied")
    }

    @Test func writeFailuresAreErrorsWithAMessage() {
        let failures: [WriteFailure] = [.appNotFrontmost, .secureField, .secureInputEnabled, .clipboardBusy, .clipboardTooLarge, .keystrokeFailed]
        for failure in failures {
            guard case let .failure(error) = SystemSelectionService.result(of: .failed(failure), app: "Notes") else {
                Issue.record("expected an error for \(failure)")
                continue
            }
            #expect(error.code == "unknown")
            #expect(!error.message.isEmpty)
        }
        #expect((try? SystemSelectionService.result(of: .done(.paste), app: nil).get()) != nil)
    }

    @Test func writeWithoutATokenFailsOnTheMainThread() {
        let service = SystemSelectionService()
        let outcome = awaitMain { (done: @escaping (Result<Void, ErrorInfo>) -> Void) in
            service.replace(SelectionSnapshot(text: "x"), with: "y", completion: done)
        }
        #expect(outcome.calls == 1)
        #expect(outcome.onMain)
        guard case .failure = outcome.value else {
            Issue.record("expected an error")
            return
        }
    }
}

@Suite struct CaptureServiceTests {
    @Test func cancelledScreenshotIsNilOnTheMainThread() {
        let service = SystemCaptureService(shooter: RegionScreenshotter { _ in }, permission: { true })
        let outcome = awaitMain { service.captureRegion(completion: $0) }
        #expect(outcome.calls == 1)
        #expect(outcome.onMain)
        guard case let .success(data) = outcome.value else {
            Issue.record("expected success")
            return
        }
        #expect(data == nil)
    }

    @Test func noPermissionIsPermissionDeniedWithoutRunningThePicker() {
        var ran = false
        let service = SystemCaptureService(shooter: RegionScreenshotter { _ in ran = true }, permission: { false })
        let outcome = awaitMain { service.captureRegion(completion: $0) }
        #expect(outcome.calls == 1)
        #expect(outcome.onMain)
        guard case let .failure(error) = outcome.value else {
            Issue.record("expected an error")
            return
        }
        #expect(error.code == "permission_denied")
        #expect(!ran)
    }

    @Test func ocrOfSomethingThatIsNotAnImageFails() {
        let service = SystemCaptureService()
        let outcome = awaitMain { service.recognizeText(in: Data("nope".utf8), completion: $0) }
        #expect(outcome.calls == 1)
        #expect(outcome.onMain)
        guard case let .failure(error) = outcome.value else {
            Issue.record("expected an error")
            return
        }
        #expect(error.code == "unsupported_input")
    }

    @Test func ocrResultBecomesTheProtocolsJSON() throws {
        let result = OcrResult(text: "a\nb", lines: [
            OcrLine(text: "a", box: OcrBox(x: 0.1, y: 0.2, width: 0.5, height: 0.25), confidence: 0.5),
            OcrLine(text: "b", box: OcrBox(x: 0.1, y: 0.5, width: 0.5, height: 0.25), confidence: 1),
        ], languages: ["zh-Hans", "en-US"])
        let json = try SystemCaptureService.json(result)
        guard case let .object(object) = json, case let .array(lines)? = object["lines"] else {
            Issue.record("expected an object with lines")
            return
        }
        #expect(object["text"] == JSONValue.string("a\nb"))
        #expect(object["languages"] == JSONValue.array([.string("zh-Hans"), .string("en-US")]))
        #expect(lines.count == 2)
        #expect(lines.first == JSONValue.object([
            "text": .string("a"), "confidence": .number(0.5),
            "box": .object(["x": .number(0.1), "y": .number(0.2), "width": .number(0.5), "height": .number(0.25)]),
        ]))
    }
}

@Suite struct VoiceChoiceTests {
    private let voices = [
        Voice(id: "bells", language: "en-US", quality: 3, isNovelty: true),
        Voice(id: "fred", language: "en-US", quality: 1),
        Voice(id: "samantha", language: "en-US", quality: 1),
        Voice(id: "daniel", language: "en-GB", quality: 2),
        Voice(id: "sinji", language: "zh-HK", quality: 3),
        Voice(id: "tingting", language: "zh-CN", quality: 1),
        Voice(id: "yue", language: "zh-CN", quality: 3),
        Voice(id: "meijia", language: "zh-TW", quality: 1),
        Voice(id: "thomas", language: "fr-FR", quality: 2),
        Voice(id: "amelie", language: "fr-CA", quality: 3),
    ]

    private func pick(_ tag: String, systemDefault: String? = nil) -> String? {
        VoiceChoice.pick(tag, from: voices, systemDefault: systemDefault)
    }

    @Test func theExactRegionComesBeforeQuality() {
        #expect(pick("fr-FR") == "thomas")
        #expect(pick("fr_ca") == "amelie")
        #expect(pick("en-US", systemDefault: "samantha") == "samantha")
    }

    @Test func theLanguageAloneTakesTheBestVoiceOfAnyRegion() {
        #expect(pick("en") == "daniel")
        #expect(pick("en-AU") == "daniel")
        #expect(pick("fr") == "amelie")
    }

    @Test func equalsGoToTheSystemsChoiceAndJokeVoicesAreNeverPicked() {
        #expect(pick("en-US") == "fred")
        #expect(pick("en-US", systemDefault: "bells") == "fred")
    }

    @Test func chineseGoesByItsScriptNotToTheBestVoiceOfAnotherRegion() {
        #expect(pick("zh-Hans") == "yue")
        #expect(pick("zh") == "yue")
        #expect(pick("zh-Hans-US") == "yue")
        #expect(pick("zh-Hant") == "meijia")
        #expect(pick("zh-Hant-HK") == "sinji")
    }

    @Test func noVoiceForTheLanguageIsNil() {
        #expect(pick("ja") == nil)
        #expect(pick("und") == nil)
        #expect(pick("") == nil)
    }

    @Test func spacesAroundATagDoNotCount() {
        for blank in ["", "   ", "\n\t"] { #expect(LanguageTag(blank) == nil) }
        #expect(LanguageTag(" en-US ") == LanguageTag("en-US"))
        #expect(LanguageTag("\nzh-Hant-HK")?.regional == "zh-HK")
        #expect(pick(" en-GB\n") == "daniel")
        #expect(VoiceChoice.language(of: "你好", declared: "   ", detect: { _ in nil }) == "zh")
        #expect(VoiceChoice.language(of: "chat", declared: " fr ", detect: { _ in nil }) == "fr")
    }

    @Test func tagsGetTheRegionTheSystemNamesItsVoicesWith() {
        #expect(VoiceChoice.regionalTag("en") == "en-US")
        #expect(VoiceChoice.regionalTag("en-GB") == "en-GB")
        #expect(VoiceChoice.regionalTag("zh-Hans") == "zh-CN")
        #expect(VoiceChoice.regionalTag("ja") == "ja-JP")
    }

    @Test func theLanguageIsTheDeclaredOneElseDetectedElseTheScripts() {
        func language(_ text: String, _ declared: String? = nil, detected: String? = nil) -> String {
            VoiceChoice.language(of: text, declared: declared, detect: { _ in detected })
        }
        #expect(language("chat", "fr") == "fr")
        // "und" is what a tool's own detection says when it does not know.
        #expect(language("chat", "und", detected: "fr") == "en")
        #expect(language("La vie est belle et longue", detected: "fr") == "fr")
        #expect(language("La vie est belle et longue") == "en")
        #expect(language("été", detected: "fr") == "fr")
        #expect(language("你好", detected: "ja") == "zh")
        #expect(language("食べる") == "ja")
        #expect(language("안녕") == "ko")
        #expect(language("42") == "en")
    }
}
