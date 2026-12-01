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
