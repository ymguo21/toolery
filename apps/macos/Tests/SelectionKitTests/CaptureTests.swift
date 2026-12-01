import Foundation
import Testing
@testable import SelectionKit

/// Capture order with fake AX, menus and keys.
@Suite struct CaptureTests {
    @Test func axSelectionNeedsNoClipboardAndNoMenu() {
        let world = World()
        world.installMenu()
        world.wireKeys()
        let count = world.pasteboard.changeCount
        let selection = SelectionCapturer(env: world.env).capture().selection
        #expect(selection?.text == "brave")
        #expect(selection?.method == .ax)
        #expect(selection?.target?.writable == true)
        #expect(selection?.target?.range == UTF16Range(location: 6, length: 5))
        #expect(selection?.app == SourceApp(pid: 42, bundleID: nil, name: "App42"))
        #expect(world.pasteboard.changeCount == count)
        #expect(world.appNode.readCounts[AXNames.menuBar] == nil)
        #expect(world.keys.posted.isEmpty)
    }

    @Test func unreadableAXFallsBackToTheCopyMenuItem() {
        let world = World()
        world.installMenu()
        world.hideFieldFromAX()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        let selection = SelectionCapturer(env: world.env).capture().selection
        #expect(selection?.text == "brave")
        #expect(selection?.method == .menuCopy)
        #expect(selection?.target == nil)
        #expect(world.userClipboardSnapshot == before)
        #expect(world.keys.posted.isEmpty)
    }

    @Test func whitespaceOnlyAXSelectionIsLeftToTheMenu() {
        let world = World(value: "a   b", selection: UTF16Range(location: 1, length: 3))
        world.installMenu()
        let selection = SelectionCapturer(env: world.env).capture().selection
        #expect(selection?.method == .menuCopy)
        #expect(selection?.text == "   ")
    }

    @Test func disabledCopyItemMeansNoSelection() {
        let world = World(selection: UTF16Range(location: 3, length: 0))
        world.installMenu(copyEnabled: false)
        world.wireKeys()
        let count = world.pasteboard.changeCount
        guard case .noSelection = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected noSelection")
            return
        }
        #expect(world.pasteboard.changeCount == count)
        #expect(world.keys.posted.isEmpty)
    }

    @Test func enabledCopyItemThatCopiesNothingMeansNoSelection() {
        let world = World(selection: UTF16Range(location: 3, length: 0))
        world.installMenu()
        world.seedUserClipboard()
        let before = world.userClipboardSnapshot
        guard case .noSelection = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected noSelection")
            return
        }
        // The fake app cleared the clipboard on an empty copy; it must be restored.
        #expect(world.userClipboardSnapshot == before)
    }

    @Test func missingCopyItemFallsBackToKeystrokeToThatProcess() {
        let world = World()
        world.hideFieldFromAX()
        world.wireKeys()
        let selection = SelectionCapturer(env: world.env).capture().selection
        #expect(selection?.method == .keystrokeCopy)
        #expect(selection?.text == "brave")
        #expect(world.keys.posted.count == 1)
        #expect(world.keys.posted.first?.key == .command("c"))
        #expect(world.keys.posted.first?.pid == world.pid)
    }

    @Test func copyItemMatchedByShortcutAndLocalisedTitle() {
        let world = World()
        world.installMenu(copyIdentifier: nil, copyTitle: "拷贝")
        world.hideFieldFromAX()
        #expect(SelectionCapturer(env: world.env).capture().selection?.method == .menuCopy)
    }

    @Test func shortcutWithAnUnknownTitleIsNotTrusted() {
        let world = World()
        world.installMenu(copyIdentifier: nil, copyTitle: "Compile")
        world.hideFieldFromAX()
        world.wireKeys()
        #expect(SelectionCapturer(env: world.env).capture().selection?.method == .keystrokeCopy)
    }

    @Test func commandShiftCIsNotCopy() {
        let world = World()
        world.installMenu(copyIdentifier: nil)
        world.copyItem?.attrs[AXNames.menuItemCmdModifiers] = .number(1) // ⇧⌘C
        guard case .notFound = MenuFinder(backend: world.ax).findCopy(inApp: AXHandle(world.appNode)) else {
            Issue.record("expected notFound")
            return
        }
    }

    @Test func menuSearchStartsAtEditAndAlternates() {
        #expect(MenuFinder.searchOrder(count: 7, start: 3) == [3, 2, 4, 1, 5, 0, 6])
        #expect(MenuFinder.searchOrder(count: 2, start: 3) == [1, 0])
        #expect(MenuFinder.searchOrder(count: 0, start: 3) == [])
        #expect(normalizeTitle("  Copy… ") == "copy")
    }

    @Test func keystrokeNotAllowedFails() {
        let world = World()
        world.hideFieldFromAX()
        world.keys.allowed = false
        guard case .failed(.keystrokeUnavailable) = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected keystrokeUnavailable")
            return
        }
    }

    @Test func noPermissionTriesNothing() {
        let world = World()
        world.installMenu()
        world.wireKeys()
        world.ax.trusted = false
        guard case .failed(.noPermission) = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected noPermission")
            return
        }
        #expect(world.field.readCounts.isEmpty)
        #expect(world.keys.posted.isEmpty)
    }

    @Test func passwordFieldIsRefused() {
        let world = World()
        world.field.attrs[AXNames.subrole] = .string("AXSecureTextField")
        world.installMenu()
        world.wireKeys()
        guard case .failed(.secureField) = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected secureField")
            return
        }
        #expect(world.field.readCounts[AXNames.selectedText] == nil)
        #expect(world.keys.posted.isEmpty)
    }

    @Test func secureEventInputIsRefused() {
        let world = World()
        world.ax.secureInput = true
        guard case .failed(.secureInputEnabled) = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected secureInputEnabled")
            return
        }
    }

    @Test func ownAppFocusedIsRefused() {
        let world = World()
        world.ax.focusedPID = world.apps.ownPID
        world.wireKeys()
        guard case .failed(.ownApp) = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected ownApp")
            return
        }
        #expect(world.keys.posted.isEmpty)
    }

    @Test func noFocusedAppIsRefused() {
        let world = World()
        world.ax.focusedPID = nil
        guard case .failed(.noFocusedApp) = SelectionCapturer(env: world.env).capture() else {
            Issue.record("expected noFocusedApp")
            return
        }
    }

    @Test func outOfBoundsRangeIsClamped() {
        let world = World(value: "abc def", selection: UTF16Range(location: 4, length: 50))
        world.field.errors[AXNames.selectedText] = .attributeUnsupported
        #expect(SelectionCapturer(env: world.env).capture().selection?.text == "def")
        #expect(sliceUTF16("abc", UTF16Range(location: 10, length: 5)) == "")
        #expect(sliceUTF16("abc", UTF16Range(location: -2, length: 3)) == "a")
    }

    @Test func utf16SlicingOfEmojiAndCombiningMarks() {
        let text = "a👍🏽e\u{301}中"
        // 👍🏽 is 4 UTF-16 units, e + combining acute is 2.
        #expect(sliceUTF16(text, UTF16Range(location: 1, length: 4)) == "👍🏽")
        #expect(sliceUTF16(text, UTF16Range(location: 5, length: 2)) == "e\u{301}")
        #expect(sliceUTF16(text, UTF16Range(location: 7, length: 1)) == "中")
        // Splitting a surrogate pair yields a replacement character, not a crash.
        #expect(sliceUTF16(text, UTF16Range(location: 1, length: 1)) == "\u{FFFD}")
        #expect(replacingUTF16(text, UTF16Range(location: 1, length: 4), with: "✓") == "a✓e\u{301}中")
    }

    @Test func textMarkerOnAnAncestorWebArea() {
        let world = World()
        // Chromium: the focused node is a group with nothing selected; the web area two levels up has it.
        let webArea = FakeNode(role: "AXWebArea")
        let section = FakeNode(role: "AXGroup")
        let focused = FakeNode(role: "AXGroup")
        webArea.add(section)
        section.add(focused)
        let marker = NSObject()
        webArea.attrs[AXNames.selectedTextMarkerRange] = .opaque(marker)
        webArea.parameterized[AXNames.stringForTextMarkerRange] = { parameter in
            guard case let .opaque(object) = parameter, object === marker else { return .failure(.illegalArgument) }
            return .success(.string("row one\nrow two"))
        }
        world.focus(focused)
        let selection = SelectionCapturer(env: world.env).capture().selection
        #expect(selection?.text == "row one\nrow two")
        #expect(selection.map { world.ax.isSameElement($0.target!.element, AXHandle(webArea)) } == true)
    }

    @Test func ancestorWalkStopsAtTheConfiguredDepth() {
        var tuning = SelectionTuning()
        tuning.ancestorDepth = 1
        let world = World(tuning: tuning)
        let webArea = FakeNode(role: "AXWebArea")
        let middle = FakeNode(role: "AXGroup")
        let focused = FakeNode(role: "AXGroup")
        webArea.add(middle)
        middle.add(focused)
        webArea.attrs[AXNames.selectedText] = .string("too far")
        world.focus(focused)
        #expect(AXTextReader(backend: world.ax, ancestorDepth: 1).read(from: AXHandle(focused)).read == nil)
        #expect(AXTextReader(backend: world.ax, ancestorDepth: 2).read(from: AXHandle(focused)).read?.depth == 2)
    }

    @Test func numericSelectionIsText() {
        let world = World()
        let field = FakeNode(role: "AXTextField")
        field.attrs[AXNames.selectedText] = .number(42)
        world.focus(field)
        #expect(SelectionCapturer(env: world.env).capture().selection?.text == "42")
    }

    @Test func failedAXReadEnablesTheTreeForChromium() {
        let world = World()
        world.apps.bundleIDs[world.pid] = "com.google.Chrome"
        world.field.errors[AXNames.selectedText] = .noValue
        world.field.errors[AXNames.value] = .noValue
        world.installMenu()
        _ = SelectionCapturer(env: world.env).capture()
        let names = world.ax.sets.filter { $0.node === world.appNode }.map(\.name)
        #expect(names.contains(AXNames.manualAccessibility))
        #expect(names.contains(AXNames.enhancedUserInterface))
    }

    @Test func treeIsNotTouchedForOtherApps() {
        let world = World()
        world.apps.bundleIDs[world.pid] = "com.apple.TextEdit"
        world.hideFieldFromAX()
        world.installMenu()
        _ = SelectionCapturer(env: world.env).capture()
        #expect(world.ax.sets.isEmpty)
    }

    @Test func focusedElementIsRetriedOnce() {
        let world = World()
        world.appNode.attrs[AXNames.focusedUIElement] = nil
        world.clock.schedule(after: 0.03) { world.focus(world.field) }
        #expect(SelectionCapturer(env: world.env).capture().selection?.text == "brave")
    }

    @Test func slowAppsGetTheLongerCopyTimeout() {
        let world = World()
        world.apps.bundleIDs[world.pid] = "com.apple.Safari"
        world.hideFieldFromAX()
        world.installMenu()
        // Safari's copy shows up after 0.8 s: too slow for 0.5 s, fine for 1.0 s.
        world.copyItem?.onPress = {
            world.clock.schedule(after: 0.8) { world.pasteboard.appCopy("slow") }
            return nil
        }
        #expect(SelectionCapturer(env: world.env).capture().selection?.text == "slow")
    }
}
