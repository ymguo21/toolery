import Foundation
import Testing
@testable import SelectionKit

/// Write-back checks and order with fake AX.
@Suite struct WriteBackTests {
    func captured(_ world: World) throws -> CapturedSelection {
        try #require(SelectionCapturer(env: world.env).capture().selection)
    }

    func write(_ world: World, _ selection: CapturedSelection, _ action: WriteAction = .replaceSelection,
               _ text: String = "bold") -> WriteOutcome {
        SelectionWriter(env: world.env).write(action, text: text, capture: selection)
    }

    @Test func axWriteReplacesWithoutTheClipboard() throws {
        let world = World()
        world.wireKeys()
        let selection = try captured(world)
        let count = world.pasteboard.changeCount
        #expect(write(world, selection) == .done(.ax))
        #expect(world.field.value == "hello bold world")
        #expect(world.pasteboard.changeCount == count)
        #expect(world.keys.posted.isEmpty)
    }

    @Test func fakeAXSuccessFallsBackToPasteOnce() throws {
        let world = World()
        world.wireKeys()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let selection = try captured(world)
        world.field.ignoresAXWrites = true
        #expect(write(world, selection) == .done(.paste))
        #expect(world.field.axWrites == 1)
        #expect(world.keys.posted.map(\.key) == [.command("v")])
        #expect(world.keys.posted.first?.pid == nil)
        #expect(world.field.value == "hello bold world")
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func axWriteErrorFallsBackToPaste() throws {
        let world = World()
        world.wireKeys()
        let selection = try captured(world)
        world.field.axWriteError = .cannotComplete
        #expect(write(world, selection) == .done(.paste))
        #expect(world.field.value == "hello bold world")
    }

    @Test func notWritableSelectionIsPastedNotRefused() throws {
        let world = World()
        world.wireKeys()
        world.field.settable[AXNames.selectedText] = .success(false)
        let selection = try captured(world)
        #expect(selection.target?.writable == false)
        #expect(write(world, selection) == .done(.paste))
        #expect(world.field.axWrites == 0)
        #expect(world.keys.posted.map(\.key) == [.command("v")])
    }

    @Test func unknownSettabilityTriesAX() throws {
        let world = World()
        world.field.settable[AXNames.selectedText] = .failure(.cannotComplete)
        let selection = try captured(world)
        #expect(selection.target?.writable == nil)
        #expect(write(world, selection) == .done(.ax))
    }

    @Test func changedSelectionOrFocusIsNotRefused() throws {
        // VS Code and others move focus or selection around on their own; the
        // write goes to wherever the app now has its selection.
        let world = World()
        world.wireKeys()
        let selection = try captured(world)
        world.field.selection = UTF16Range(location: 0, length: 5)
        world.focus(FakeTextField(value: "other", selection: UTF16Range(location: 0, length: 0)))
        guard case .done = write(world, selection) else {
            Issue.record("expected done")
            return
        }
    }

    @Test func menuCaptureIsPasted() throws {
        let world = World()
        world.wireKeys()
        world.installMenu()
        world.hideFieldFromAX()
        let selection = try captured(world)
        #expect(selection.method == .menuCopy)
        #expect(write(world, selection) == .done(.paste))
        #expect(world.field.value == "hello bold world")
    }

    @Test func anotherFrontAppIsActivatedAndWaitedFor() throws {
        let world = World()
        world.wireKeys()
        let selection = try captured(world)
        world.ax.focusedPID = 77
        world.apps.onActivate = { pid in
            // The switch takes a while and the system reports no focused app in between.
            world.clock.schedule(after: 0.05) { world.ax.focusedPID = nil }
            world.clock.schedule(after: 0.2) { world.ax.focusedPID = pid }
        }
        #expect(write(world, selection) == .done(.ax))
        #expect(world.apps.activations == [world.pid])
    }

    @Test func appThatDoesNotComeBackFails() throws {
        let world = World()
        let selection = try captured(world)
        world.ax.focusedPID = world.apps.ownPID
        let start = world.clock.now()
        #expect(write(world, selection) == .failed(.appNotFrontmost))
        #expect(world.clock.now() - start < 0.7)
        #expect(world.field.value == "hello brave world")
    }

    @Test func passwordFieldAtWriteTimeIsRefused() throws {
        let world = World()
        world.wireKeys()
        let selection = try captured(world)
        let password = FakeTextField(value: "secret", selection: UTF16Range(location: 0, length: 0))
        password.attrs[AXNames.subrole] = .string("AXSecureTextField")
        world.focus(password)
        #expect(write(world, selection) == .failed(.secureField))
        #expect(world.keys.posted.isEmpty)
        #expect(world.field.value == "hello brave world")
    }

    @Test func secureInputAtWriteTimeIsRefused() throws {
        let world = World()
        let selection = try captured(world)
        world.ax.secureInput = true
        #expect(write(world, selection) == .failed(.secureInputEnabled))
    }

    @Test func noPermissionIsRefused() throws {
        let world = World()
        let selection = try captured(world)
        world.ax.trusted = false
        #expect(write(world, selection) == .failed(.noPermission))
    }

    @Test func pasteWithoutEventPermissionFails() throws {
        let world = World()
        world.hideFieldFromAX()
        world.installMenu()
        let selection = try captured(world)
        world.keys.allowed = false
        #expect(write(world, selection) == .failed(.keystrokeUnavailable))
    }

    @Test func edgeWhitespaceIsReattached() throws {
        #expect(reattachEdgeWhitespace("bar", original: "foo\n") == "bar\n")
        #expect(reattachEdgeWhitespace("bar", original: "  foo") == "  bar")
        #expect(reattachEdgeWhitespace("bar", original: "\t foo \n\n") == "\t bar \n\n")
        #expect(reattachEdgeWhitespace("bar\n", original: "foo\r\n") == "bar\n")
        #expect(reattachEdgeWhitespace(" bar", original: "  foo") == " bar")
        #expect(reattachEdgeWhitespace("", original: " foo ") == "")
        #expect(reattachEdgeWhitespace("bar", original: "   ") == "   bar")
        #expect(reattachEdgeWhitespace("bar", original: "foo") == "bar")

        let world = World(value: "one\ntwo\nthree", selection: UTF16Range(location: 4, length: 4))
        let selection = try captured(world)
        #expect(selection.text == "two\n")
        _ = write(world, selection, .replaceSelection, "TWO")
        #expect(world.field.value == "one\nTWO\nthree")
    }

    @Test func insertAfterThroughAX() throws {
        let world = World()
        let selection = try captured(world)
        #expect(write(world, selection, .insertAfterSelection, " new") == .done(.ax))
        // Insert does not reattach whitespace.
        #expect(world.field.value == "hello brave new world")
    }

    @Test func insertAfterThroughPasteCollapsesWithRightArrow() throws {
        let world = World()
        world.wireKeys()
        world.installMenu()
        world.hideFieldFromAX()
        let selection = try captured(world)
        #expect(write(world, selection, .insertAfterSelection, " new") == .done(.paste))
        #expect(world.keys.posted.map(\.key) == [.rightArrow, .command("v")])
        #expect(world.field.value == "hello brave new world")
    }

    @Test func failedAXInsertRestoresTheSelectionBeforePasting() throws {
        let world = World()
        world.wireKeys()
        let selection = try captured(world)
        world.field.ignoresAXWrites = true
        #expect(write(world, selection, .insertAfterSelection, " new") == .done(.paste))
        #expect(world.field.value == "hello brave new world")
    }
}
