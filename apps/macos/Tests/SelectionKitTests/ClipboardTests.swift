import AppKit
import Foundation
import Testing
@testable import SelectionKit

/// Clipboard snapshot, copy transaction and controlled paste.
@Suite struct ClipboardTests {
    @Test func restoresEveryItemAndTypeByteForByte() {
        let world = World()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            world.pasteboard.appCopy("brave")
            return true
        }
        #expect(result == .text("brave"))
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func emptyClipboardStaysEmpty() {
        let world = World()
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            world.pasteboard.appCopy("brave")
            return true
        }
        #expect(result == .text("brave"))
        #expect(world.pasteboard.items.isEmpty)
    }

    @Test func waitsWhenTheAppClearsFirstAndWritesLater() {
        let world = World()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            world.pasteboard.appClear()
            world.clock.schedule(after: 0.080) { world.pasteboard.appCopy("late text") }
            return true
        }
        #expect(result == .text("late text"))
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func restoresWhenTheAppClearsAndNeverWrites() {
        let world = World()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            world.pasteboard.appClear()
            return true
        }
        #expect(result == .noText)
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func unchangedClipboardMeansNoTextAndNoRestore() {
        let world = World()
        world.seedUserClipboard()
        let countBefore = world.pasteboard.changeCount
        let start = world.clock.now()
        let result = runCopyTransaction(env: world.env, timeout: 0.5) { true }
        #expect(result == .noText)
        #expect(world.pasteboard.changeCount == countBefore)
        #expect(world.pasteboard.replaceCalls == 0)
        // Initial wait plus the timeout, within one poll interval.
        #expect(world.clock.now() - start >= 0.53 - 1e-9)
        #expect(world.clock.now() - start <= 0.55)
    }

    @Test func abortsWhenTheClipboardChangesDuringTheSnapshot() {
        let world = World()
        world.seedUserClipboard()
        var reads = 0
        world.pasteboard.onRead = {
            reads += 1
            if reads == 2 { world.pasteboard.appCopy("intruder") }
        }
        var acted = false
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            acted = true
            return true
        }
        #expect(result == .aborted(.clipboardBusy))
        #expect(!acted)
        #expect(world.pasteboard.plainString() == "intruder")
    }

    @Test func abortsOverTheByteBudget() {
        var tuning = SelectionTuning()
        tuning.snapshotByteBudget = 5
        let world = World(tuning: tuning)
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        var acted = false
        let result = runCopyTransaction(env: world.env, timeout: 0.5) { acted = true; return true }
        #expect(result == .aborted(.clipboardTooLarge))
        #expect(!acted)
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func abortsOverTheTimeBudget() {
        var tuning = SelectionTuning()
        tuning.snapshotTimeBudget = 1.0
        let world = World(tuning: tuning)
        world.seedUserClipboard()
        world.pasteboard.readCost = 0.4 // six types: 2.4 s
        #expect(runCopyTransaction(env: world.env, timeout: 0.5) { true } == .aborted(.clipboardTooLarge))
    }

    @Test func concurrentCapturesRestoreTheUsersContent() {
        let pasteboard = FakePasteboard()
        pasteboard.set([[(PasteboardTypes.plainText, Data("original".utf8))]])
        var tuning = SelectionTuning()
        tuning.postActionInitialWait = 0.005
        tuning.pollInterval = 0.002
        let mutex = PasteboardMutex()
        let group = DispatchGroup()
        for index in 0..<2 {
            group.enter()
            DispatchQueue.global().async {
                let env = SelectionEnvironment(accessibility: FakeAX(), pasteboard: pasteboard, keys: FakeKeys(),
                                               clock: SystemClock(), apps: FakeApps(), tuning: tuning, mutex: mutex)
                _ = runCopyTransaction(env: env, timeout: 0.3) {
                    // The app clears now and writes a little later, which is
                    // the window in which an unlocked second snapshot would see
                    // an empty clipboard.
                    pasteboard.appClear()
                    DispatchQueue.global().asyncAfter(deadline: .now() + 0.02) { pasteboard.appCopy("selection \(index)") }
                    return true
                }
                group.leave()
            }
        }
        group.wait()
        #expect(pasteboard.plainString() == "original")
    }

    @Test func doesNotRestoreOverAThirdPartyWrite() {
        let world = World()
        world.seedUserClipboard()
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            // The app clears, then the user copies something before the app writes.
            world.pasteboard.appClear()
            world.clock.schedule(after: 0.040) { world.pasteboard.set([[("public.png", Data([1]))]]) }
            return true
        }
        #expect(result == .noText)
        #expect(world.pasteboard.items.first?.first?.type == "public.png")
    }

    @Test func skipsTypesWhoseProviderGivesNothing() {
        let world = World()
        world.pasteboard.set([[(PasteboardTypes.plainText, Data("keep".utf8)), ("com.example.lazy", nil), ("public.rtf", Data([5]))]])
        _ = runCopyTransaction(env: world.env, timeout: 0.5) {
            world.pasteboard.appCopy("x")
            return true
        }
        #expect(world.pasteboard.items.first?.map(\.type) == [PasteboardTypes.plainText, "public.rtf"])
        #expect(world.pasteboard.plainString() == "keep")
    }

    @Test func restoresASingleNonTextWriteFromTheAction() {
        let world = World()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let result = runCopyTransaction(env: world.env, timeout: 0.5) {
            world.pasteboard.set([[("public.png", Data([1]))]])
            return true
        }
        #expect(result == .noText)
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func failedActionWithoutChangeAborts() {
        let world = World()
        #expect(runCopyTransaction(env: world.env, timeout: 0.5) { false } == .aborted(.actionFailed))
    }

    @Test func controlledPasteWritesMarkedTextWaitsAndRestores() {
        let world = World()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let start = world.clock.now()
        var seenTypes: [String] = []
        var seenText: String?
        let failure = runControlledPaste(env: world.env, text: "new") {
            seenTypes = world.pasteboard.items.first?.map(\.type) ?? []
            seenText = world.pasteboard.plainString()
            return nil
        }
        #expect(failure == nil)
        #expect(seenText == "new")
        #expect(seenTypes.contains(PasteboardTypes.transient))
        #expect(seenTypes.contains(PasteboardTypes.autoGenerated))
        #expect(seenTypes.contains(PasteboardTypes.source))
        #expect(world.clock.now() - start >= 1.0)
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func controlledPasteKeepsACopyMadeDuringTheWait() {
        let world = World()
        world.seedUserClipboard()
        _ = runControlledPaste(env: world.env, text: "new") {
            world.clock.schedule(after: 0.5) { world.pasteboard.appCopy("copied meanwhile") }
            return nil
        }
        #expect(world.pasteboard.plainString() == "copied meanwhile")
    }

    @Test func failedTriggerRestoresTheClipboard() {
        let world = World()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        #expect(runControlledPaste(env: world.env, text: "new") { .keystrokeFailed } == .keystrokeFailed)
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func controlledPasteRefusesAnOversizedClipboard() {
        var tuning = SelectionTuning()
        tuning.snapshotByteBudget = 3
        let world = World(tuning: tuning)
        world.seedUserClipboard()
        var triggered = false
        #expect(runControlledPaste(env: world.env, text: "new") { triggered = true; return nil } == .clipboardTooLarge)
        #expect(!triggered)
    }

    @Test func effectivelyEmpty() {
        let pasteboard = FakePasteboard()
        #expect(isEffectivelyEmpty(pasteboard))
        pasteboard.set([[(PasteboardTypes.plainText, Data())]])
        #expect(isEffectivelyEmpty(pasteboard))
        pasteboard.set([[(PasteboardTypes.plainText, Data("a".utf8))]])
        #expect(!isEffectivelyEmpty(pasteboard))
        pasteboard.set([[("public.png", Data())]])
        #expect(!isEffectivelyEmpty(pasteboard))
    }
}

/// The real NSPasteboard, on a private named pasteboard so the user's clipboard is never touched.
@Suite struct SystemPasteboardTests {
    @Test func snapshotAndRestoreRoundTripOnANamedPasteboard() throws {
        let board = NSPasteboard(name: NSPasteboard.Name("dev.toolery.tests.\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        let access = SystemPasteboard(board)
        #expect(board.name != NSPasteboard.general.name)

        let first = NSPasteboardItem()
        first.setString("héllo 👍🏽", forType: .string)
        first.setData(Data([1, 2, 3]), forType: NSPasteboard.PasteboardType("com.example.binary"))
        let second = NSPasteboardItem()
        second.setString("<b>two</b>", forType: .html)
        board.clearContents()
        board.writeObjects([first, second])

        let snapshot = try takeSnapshot(of: access, byteBudget: 1 << 20, timeBudget: 2, clock: SystemClock()).get()
        #expect(snapshot.items.count == 2)

        access.replaceContents(with: [.ownText("temporary", source: "dev.test")])
        #expect(board.string(forType: .string) == "temporary")
        #expect(board.types?.contains(NSPasteboard.PasteboardType(PasteboardTypes.transient)) == true)

        access.replaceContents(with: snapshot.items)
        let items = board.pasteboardItems ?? []
        #expect(items.count == 2)
        #expect(items.first?.string(forType: .string) == "héllo 👍🏽")
        #expect(items.first?.data(forType: NSPasteboard.PasteboardType("com.example.binary")) == Data([1, 2, 3]))
        #expect(items.last?.string(forType: .html) == "<b>two</b>")
    }

    @Test func restoringAnEmptySnapshotClears() throws {
        let board = NSPasteboard(name: NSPasteboard.Name("dev.toolery.tests.\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        let access = SystemPasteboard(board)
        board.clearContents()
        let snapshot = try takeSnapshot(of: access, byteBudget: 100, timeBudget: 1, clock: SystemClock()).get()
        access.replaceContents(with: [.ownText("x", source: nil)])
        access.replaceContents(with: snapshot.items)
        #expect((board.pasteboardItems ?? []).isEmpty)
    }
}
