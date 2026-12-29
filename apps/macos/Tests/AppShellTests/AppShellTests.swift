import AppContracts
import AppKit
import Carbon.HIToolbox
import TooleryCore
import WebKit
import XCTest

@testable import AppShell

final class ToolbarTests: XCTestCase {
    func testParsesTheToolbarTheCoreSends() throws {
        let json = #"""
        {"commands":[
          {"id":"retranslate","label":"Translate again","icon":"retry","group":"source","shortcut":{"key":"Enter","mod":true}},
          {"id":"copy","label":"Copy","icon":"copy","primary":true,"group":"output","shortcut":{"key":"c","mod":true,"shift":true}},
          {"id":"replace","label":"Replace","icon":"replace","enabled":false,"group":"output"},
          {"id":"close","label":"Close","group":"window","shortcut":{"key":"Escape"}},
          {"label":"no id"}
        ],"params":["target"]}
        """#
        let spec = try XCTUnwrap(ToolbarSpec.parse(json))
        XCTAssertEqual(spec.params, ["target"])
        XCTAssertEqual(spec.commands.map(\.id), ["retranslate", "copy", "replace", "close"])
        XCTAssertEqual(spec.commands[1], ToolbarCommand(id: "copy", label: "Copy", icon: "copy", enabled: true, primary: true, shortcut: Shortcut(key: "c", mod: true, shift: true), group: "output"))
        XCTAssertFalse(spec.commands[2].enabled)
        XCTAssertNil(spec.commands[3].icon)
        XCTAssertEqual(spec.commands[3].shortcut, Shortcut(key: "Escape"))
        XCTAssertEqual(ToolbarSpec.parse(#"{"commands":[]}"#)?.params, [])
        XCTAssertNil(ToolbarSpec.parse("not json"))
    }

    func testGroupsKeepListOrderAndGatherByFirstAppearance() {
        func command(_ id: String, _ group: String?) -> ToolbarCommand { ToolbarCommand(id: id, label: id, group: group) }
        let groups = ToolbarLayout.groups([command("a", "x"), command("b", "y"), command("c", "x"), command("d", nil), command("e", nil)])
        XCTAssertEqual(groups.map { $0.map(\.id) }, [["a", "c"], ["b"], ["d", "e"]])
        XCTAssertEqual(ToolbarLayout.groups([]).count, 0)
    }

    func testLastGroupsGoIntoTheOverflowMenu() {
        // Everything fits: 30 + 12 + 40 + 12 + 20 = 114.
        XCTAssertEqual(ToolbarLayout.visibleGroups(widths: [30, 40, 20], gap: 12, available: 114, overflowWidth: 24), 3)
        // Not all fit: the groups that do, plus the overflow button (12 + 24) after them.
        // 30 + 12 + 40 + 12 + 60 = 154 does not fit into 153.
        XCTAssertEqual(ToolbarLayout.visibleGroups(widths: [30, 40, 60], gap: 12, available: 153, overflowWidth: 24), 2)
        XCTAssertEqual(ToolbarLayout.visibleGroups(widths: [30, 40, 60], gap: 12, available: 117, overflowWidth: 24), 1)
        XCTAssertEqual(ToolbarLayout.visibleGroups(widths: [30, 40, 60], gap: 12, available: 66, overflowWidth: 24), 1)
        XCTAssertEqual(ToolbarLayout.visibleGroups(widths: [30, 40, 60], gap: 12, available: 65, overflowWidth: 24), 0)
        XCTAssertEqual(ToolbarLayout.visibleGroups(widths: [], gap: 12, available: 0, overflowWidth: 24), 0)
    }

    func testEveryProtocolIconHasASymbol() {
        // COMMAND_ICONS in packages/protocol/src/view.ts.
        let names = ["copy", "replace", "insert", "accept", "reject", "accept-all", "reject-all", "undo", "redo",
                     "previous", "next", "explain", "explain-all", "retry", "cancel", "close", "edit", "swap", "speak", "stop-speak"]
        XCTAssertEqual(Set(CommandIcons.symbols.keys), Set(names))
        for name in names {
            XCTAssertNotNil(CommandIcons.image(for: name, label: name), "no SF Symbol for \(name)")
        }
        XCTAssertNil(CommandIcons.image(for: "sparkle-unknown", label: "x"))
        XCTAssertNil(CommandIcons.image(for: nil, label: "x"))
    }
}

final class ShortcutTests: XCTestCase {
    func testMatchingFollowsTheViewKitRules() {
        let copy = Shortcut(key: "c", mod: true, shift: true)
        XCTAssertTrue(copy.matches(KeyPress(key: "C", command: true, shift: true)))
        XCTAssertFalse(copy.matches(KeyPress(key: "c", command: true)), "shift must match for letters")
        XCTAssertFalse(copy.matches(KeyPress(key: "C", shift: true)), "mod is required")

        let accept = Shortcut(key: "a")
        XCTAssertTrue(accept.matches(KeyPress(key: "a")))
        XCTAssertTrue(accept.matches(KeyPress(key: "A")), "letters compare without regard to case")
        XCTAssertFalse(accept.matches(KeyPress(key: "a", command: true)), "⌘A never triggers A")
        XCTAssertFalse(accept.matches(KeyPress(key: "a", control: true)))
        XCTAssertFalse(accept.matches(KeyPress(key: "A", shift: true)), "⇧A is accept-all, not accept")

        let question = Shortcut(key: "?")
        XCTAssertTrue(question.matches(KeyPress(key: "?", shift: true)), "shift is part of typing ?")
        XCTAssertFalse(Shortcut(key: "?", shift: false).matches(KeyPress(key: "?", shift: true)), "an explicit shift is compared")

        XCTAssertTrue(Shortcut(key: "Enter", mod: true).matches(KeyPress(key: "Enter", command: true)))
        XCTAssertFalse(Shortcut(key: "Enter", mod: true).matches(KeyPress(key: "Enter", command: true, shift: true)))
        XCTAssertTrue(Shortcut(key: "Escape").matches(KeyPress(key: "Escape")))

        let option = Shortcut(key: "t", alt: true)
        XCTAssertTrue(option.matches(KeyPress(key: "†", option: true, letter: "t")), "Option changes the character; the physical key counts")
        XCTAssertFalse(option.matches(KeyPress(key: "t")))
    }

    func testKeyPressFromAnEvent() throws {
        func event(_ code: Int, _ characters: String, _ flags: NSEvent.ModifierFlags = []) throws -> NSEvent {
            try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: 0, context: nil,
                                           characters: characters, charactersIgnoringModifiers: characters.lowercased(), isARepeat: false, keyCode: UInt16(code)))
        }
        XCTAssertEqual(KeyPress(try event(kVK_Return, "\r", .command)), KeyPress(key: "Enter", command: true))
        XCTAssertEqual(KeyPress(try event(kVK_Escape, "\u{1b}")), KeyPress(key: "Escape"))
        XCTAssertEqual(KeyPress(try event(kVK_ANSI_C, "C", [.command, .shift])), KeyPress(key: "C", command: true, shift: true, letter: "c"))
        XCTAssertEqual(KeyPress(try event(kVK_DownArrow, "\u{F701}")).key, "ArrowDown")
    }

    func testDisplay() {
        XCTAssertEqual(Shortcut(key: "c", mod: true, shift: true).display, "⇧⌘C")
        XCTAssertEqual(Shortcut(key: "Enter", mod: true).display, "⌘↩")
        XCTAssertEqual(Shortcut(key: "Escape").display, "⎋")
        XCTAssertEqual(Shortcut(key: ".", mod: true).display, "⌘.")
        XCTAssertEqual(Shortcut(key: "k", alt: true).display, "⌥K")
    }

    func testRouterPicksTheFirstEnabledCommandAndRespectsTextFields() {
        let commands = [
            ToolbarCommand(id: "disabled", label: "", enabled: false, shortcut: Shortcut(key: "c", mod: true, shift: true)),
            ToolbarCommand(id: "copy", label: "", shortcut: Shortcut(key: "c", mod: true, shift: true)),
            ToolbarCommand(id: "copy-again", label: "", shortcut: Shortcut(key: "c", mod: true, shift: true)),
            ToolbarCommand(id: "accept", label: "", shortcut: Shortcut(key: "a")),
            ToolbarCommand(id: "close", label: "", shortcut: Shortcut(key: "Escape")),
            ToolbarCommand(id: "plain", label: ""),
        ]
        let copy = KeyPress(key: "C", command: true, shift: true)
        XCTAssertEqual(ShortcutRouter.command(for: copy, in: commands, inTextInput: false)?.id, "copy")
        XCTAssertEqual(ShortcutRouter.command(for: copy, in: commands, inTextInput: true)?.id, "copy")
        XCTAssertEqual(ShortcutRouter.command(for: KeyPress(key: "a"), in: commands, inTextInput: false)?.id, "accept")
        XCTAssertNil(ShortcutRouter.command(for: KeyPress(key: "a"), in: commands, inTextInput: true), "typing in a field")
        XCTAssertEqual(ShortcutRouter.command(for: KeyPress(key: "Escape"), in: commands, inTextInput: true)?.id, "close")
        XCTAssertNil(ShortcutRouter.command(for: KeyPress(key: "x"), in: commands, inTextInput: false))
    }

    func testTextFieldsKeepTheEditingShortcuts() {
        let commands = [
            ToolbarCommand(id: "undo", label: "", shortcut: Shortcut(key: "z", mod: true)),
            ToolbarCommand(id: "copy", label: "", shortcut: Shortcut(key: "c", mod: true)),
            ToolbarCommand(id: "replace", label: "", shortcut: Shortcut(key: "Enter", mod: true)),
            ToolbarCommand(id: "retry", label: "", shortcut: Shortcut(key: "r", mod: true)),
        ]
        let undo = KeyPress(key: "z", command: true)
        let copy = KeyPress(key: "c", command: true)
        XCTAssertEqual(ShortcutRouter.command(for: undo, in: commands, inTextInput: false)?.id, "undo")
        XCTAssertNil(ShortcutRouter.command(for: undo, in: commands, inTextInput: true), "⌘Z in a field undoes typing")
        XCTAssertEqual(ShortcutRouter.command(for: copy, in: commands, inTextInput: false)?.id, "copy")
        XCTAssertNil(ShortcutRouter.command(for: copy, in: commands, inTextInput: true), "⌘C in a field copies its selection")
        XCTAssertEqual(ShortcutRouter.command(for: KeyPress(key: "Enter", command: true), in: commands, inTextInput: true)?.id, "replace")
        XCTAssertEqual(ShortcutRouter.command(for: KeyPress(key: "r", command: true), in: commands, inTextInput: true)?.id, "retry")
        XCTAssertTrue(Shortcut(key: "z", mod: true, shift: true).isEditing)
        XCTAssertFalse(Shortcut(key: "c", mod: true, shift: true).isEditing)
        XCTAssertFalse(Shortcut(key: "z", mod: true, alt: true).isEditing)
    }

    func testPanelKeys() {
        XCTAssertTrue(PanelKeys.isQuit(KeyPress(key: "q", command: true, letter: "q")))
        XCTAssertFalse(PanelKeys.isQuit(KeyPress(key: "q")))
        XCTAssertFalse(PanelKeys.isQuit(KeyPress(key: "q", command: true, option: true)))
        XCTAssertEqual(PanelKeys.toolIndex(KeyPress(key: "1", command: true)), 0)
        XCTAssertEqual(PanelKeys.toolIndex(KeyPress(key: "9", command: true)), 8)
        XCTAssertNil(PanelKeys.toolIndex(KeyPress(key: "0", command: true)))
        XCTAssertNil(PanelKeys.toolIndex(KeyPress(key: "1")), "a plain digit is typed")
        XCTAssertNil(PanelKeys.toolIndex(KeyPress(key: "1", command: true, shift: true)))
    }
}

final class DisplaySettingsTests: XCTestCase {
    func testDefaultsSavesAndScales() throws {
        let name = "dev.toolery.tests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        XCTAssertEqual(DisplaySettings.load(defaults), DisplaySettings(textSize: "default", markRevisions: true, palette: "neutral"))
        DisplaySettings(textSize: "larger", markRevisions: false, palette: "paper").save(defaults)
        XCTAssertEqual(DisplaySettings.load(defaults), DisplaySettings(textSize: "larger", markRevisions: false, palette: "paper"))
        XCTAssertEqual(DisplaySettings(textSize: "huge").textSize, "default")
        defaults.set("vaporwave", forKey: DisplaySettings.paletteKey)
        XCTAssertEqual(DisplaySettings.load(defaults).palette, "neutral", "an unknown palette is the default one")
        XCTAssertEqual(DisplaySettings.textSizes.map { DisplaySettings(textSize: $0).textScale }, [0.9, 1, 1.15, 1.3])
    }

    func testKeyCombosMatchKeyCodeAndModifiersOnly() {
        let undo = KeyCombo(keyCode: 6, modifiers: KeyCombo.command | KeyCombo.option, label: "⌥⌘Z")
        let capsLock: UInt = 1 << 16
        XCTAssertTrue(undo.matches(keyCode: 6, modifiers: KeyCombo.command | KeyCombo.option | capsLock))
        XCTAssertFalse(undo.matches(keyCode: 6, modifiers: KeyCombo.command))
        XCTAssertFalse(undo.matches(keyCode: 7, modifiers: KeyCombo.command | KeyCombo.option))
        XCTAssertEqual(NSEvent.ModifierFlags.command.rawValue, KeyCombo.command)
        XCTAssertEqual(NSEvent.ModifierFlags.option.rawValue, KeyCombo.option)
        XCTAssertEqual(NSEvent.ModifierFlags.control.rawValue, KeyCombo.control)
        XCTAssertEqual(NSEvent.ModifierFlags.shift.rawValue, KeyCombo.shift)
        XCTAssertEqual(UInt16(kVK_ANSI_Z), undo.keyCode)
    }
}

final class ZonesTests: XCTestCase {
    private func rgba(_ color: NSColor, _ appearance: NSAppearance.Name) throws -> [CGFloat] {
        var found: NSColor?
        try XCTUnwrap(NSAppearance(named: appearance)).performAsCurrentDrawingAppearance { found = color.usingColorSpace(.sRGB) }
        let rgb = try XCTUnwrap(found)
        return [rgb.redComponent, rgb.greenComponent, rgb.blueComponent, rgb.alphaComponent]
    }

    /// The luminance of an opaque colour (WCAG).
    private func luminance(_ color: NSColor, _ appearance: NSAppearance.Name) throws -> CGFloat {
        let linear = try rgba(color, appearance).prefix(3).map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }

    func testTheCanvasIsTheLightestZoneInEveryPalette() throws {
        for palette in DisplaySettings.palettes {
            let zones = Zones(palette)
            for appearance in [NSAppearance.Name.aqua, .darkAqua] {
                let canvas = try luminance(zones.canvas, appearance)
                for (name, zone) in [("frame", zones.frame), ("well", zones.well), ("log", zones.log)] {
                    XCTAssertLessThan(try luminance(zone, appearance), canvas, "\(palette) \(name) \(appearance.rawValue)")
                    XCTAssertEqual(try rgba(zone, appearance)[3], 1, "\(palette) \(name) is opaque")
                }
            }
        }
    }

    func testOnlyTheNeutralPaletteFollowsTheSystemAccent() throws {
        let system = try rgba(.controlAccentColor, .aqua)
        XCTAssertEqual(try rgba(Zones("neutral").accent, .aqua), system)
        XCTAssertEqual(try rgba(Zones("neutral").primaryButton, .aqua), system)
        for (value, expected) in zip(try rgba(Zones("paper").accent, .aqua), [198.0 / 255, 97.0 / 255, 63.0 / 255, 1]) {
            XCTAssertEqual(value, expected, accuracy: 0.002)
        }
        XCTAssertNotEqual(try rgba(Zones("slate").primaryButton, .aqua), try rgba(Zones("paper").primaryButton, .aqua))
        XCTAssertEqual(Zones("vaporwave"), Zones("neutral"))
    }
}

private final class Clicks: NSObject {
    var count = 0
    @objc func clicked(_ sender: Any?) { count += 1 }
}

final class ZoneLayoutTests: XCTestCase {
    func testThePanelHasCornersOfItsOwnAndTakesTheKeyboard() {
        let panel = PanelController().panel
        XCTAssertFalse(panel.styleMask.contains(.titled), "the system would round a titled window more than the panel")
        XCTAssertTrue(panel.styleMask.contains(.nonactivatingPanel))
        XCTAssertTrue(panel.canBecomeKey)
        XCTAssertEqual(Zones.panelRadius, 12)
    }

    func testTheBarsAndRowsHaveTheirHeights() {
        XCTAssertEqual([PanelGeometry.toolbarHeight, PanelGeometry.followUpBarHeight], [44, 44])
        XCTAssertEqual([ToolListModel.headerHeight, ToolListModel.rowHeight, ToolListModel.footerHeight], [44, 36, 48])
        let model = ToolListModel()
        XCTAssertEqual(model.height, 44 + 36 + 12 + 48, "one line says there are no tools")
        model.rows = ["a", "b", "c"].map { ToolRow(id: $0, name: $0, subtitle: "", badge: ToolBadge(icon: nil)) }
        XCTAssertEqual(model.height, 44 + 3 * 36 + 12 + 48)
        model.trustHint = true
        XCTAssertEqual(model.height, 44 + ToolListModel.hintHeight + 3 * 36 + 12 + 48)
    }

    func testASegmentedControlTellsWhatWasChosen() throws {
        let bar = SegmentBar(labels: ["Plain", "Expert"], size: .small)
        let answer = Clicks()
        bar.target = answer
        bar.action = #selector(Clicks.clicked(_:))
        bar.selectedSegment = 0
        XCTAssertEqual(answer.count, 0, "setting it is not a click")
        let buttons = bar.subviews.compactMap { $0 as? NSButton }
        try XCTUnwrap(buttons.last).performClick(nil)
        XCTAssertEqual([bar.selectedSegment, answer.count], [1, 1])
        try XCTUnwrap(buttons.last).performClick(nil)
        XCTAssertEqual(answer.count, 1, "it was chosen already")
        XCTAssertEqual(buttons.map { $0.accessibilityLabel() }, ["Plain", "Expert"])
        XCTAssertEqual(bar.frame.size, bar.intrinsicContentSize)
    }

    func testTheToolbarSendsTheChosenOption() throws {
        let field = ParamField(name: "level", label: "Level", kind: .choice([.init(value: "plain", label: "Plain"), .init(value: "expert", label: "Expert")]))
        let bar = ToolbarView(strings: Strings(locale: "en"))
        var sent: [String: JSONValue] = [:]
        bar.onParam = { sent[$0] = $1 }
        bar.update(try XCTUnwrap(ToolbarSpec.parse(#"{"params":["level"],"commands":[]}"#)), fields: ["level": field])
        bar.setValues(["level": "plain"])
        let segments = try XCTUnwrap(bar.subviews.compactMap { $0 as? SegmentBar }.first)
        XCTAssertEqual(segments.selectedSegment, 0)
        try XCTUnwrap(segments.subviews.last as? NSButton).performClick(nil)
        XCTAssertEqual(sent, ["level": "expert"])
    }

    func testAChoiceOfTwoShortWordsIsASegmentedControl() {
        func options(_ labels: String...) -> [ParamField.Option] { labels.map { .init(value: $0, label: $0) } }
        XCTAssertTrue(ToolbarView.fitsSegments(options("修正", "润色")))
        XCTAssertFalse(ToolbarView.fitsSegments(options("自动", "中文", "英文")))
        XCTAssertFalse(ToolbarView.fitsSegments(options("Only what is wrong", "Rewrite for fluency")))
    }

    /// Lays the toolbar out at `width` and returns what shows, from the left, having checked that it is in the bar and nothing overlaps.
    private func laidOut(_ bar: ToolbarView, width: CGFloat, file: StaticString = #filePath, line: UInt = #line) -> [NSView] {
        bar.frame = NSRect(x: 0, y: 0, width: width, height: PanelGeometry.toolbarHeight)
        bar.needsLayout = true
        bar.layoutSubtreeIfNeeded()
        let shown = bar.subviews.filter { !$0.isHidden && !($0 is ZoneFill) }.sorted { $0.frame.minX < $1.frame.minX }
        for view in shown {
            XCTAssertGreaterThan(view.frame.width, 0, "\(view) at \(width)", file: file, line: line)
            XCTAssertGreaterThanOrEqual(view.frame.minX, 0, "\(view) at \(width)", file: file, line: line)
            XCTAssertLessThanOrEqual(view.frame.maxX, width, "\(view) at \(width)", file: file, line: line)
        }
        for (left, right) in zip(shown, shown.dropFirst()) {
            XCTAssertLessThanOrEqual(left.frame.maxX, right.frame.minX, "\(left) and \(right) at \(width)", file: file, line: line)
        }
        return shown
    }

    func testALongParameterGivesWayInANarrowToolbar() throws {
        let strength = ParamField(name: "strength", label: "How much to change", kind: .choice([
            .init(value: "errors", label: "Fix errors only"), .init(value: "fluency", label: "Fix errors and awkward wording"),
        ]))
        let bar = ToolbarView(strings: Strings(locale: "en"), toolTitle: "English grammar", badge: ToolBadge(icon: nil))
        bar.update(try XCTUnwrap(ToolbarSpec.parse(#"""
        {"params":["strength"],"commands":[
          {"id":"accept-all","label":"Accept all","icon":"accept-all","group":"all"},{"id":"explain-all","label":"Explain all","icon":"explain-all","group":"all"},
          {"id":"copy","label":"Copy","icon":"copy","group":"output"},{"id":"replace","label":"Replace","primary":true,"group":"output"}]}
        """#)), fields: ["strength": strength])
        bar.setValues(["strength": "fluency"])
        let popup = try XCTUnwrap(bar.subviews.compactMap { $0 as? NSPopUpButton }.first)

        _ = laidOut(bar, width: 900)
        let whole = popup.frame.width
        let narrow = laidOut(bar, width: PanelGeometry.minResultSize.width)
        XCTAssertEqual((narrow.last as? NSButton)?.title, "Replace")
        XCTAssertTrue(narrow.contains { $0.accessibilityLabel() == Strings(locale: "en").more }, "the other commands are in the menu")
        XCTAssertTrue(narrow.contains(popup))
        XCTAssertLessThan(popup.frame.width, whole)
        XCTAssertGreaterThanOrEqual(popup.frame.width, 56)
        XCTAssertEqual(popup.lineBreakMode, .byTruncatingTail)
        _ = laidOut(bar, width: 900)
        XCTAssertEqual(popup.frame.width, whole, "it takes its width back")
    }

    func testMoreParametersThanFitNeverOverlap() throws {
        let long = ParamField.Kind.choice(["one", "two", "three"].map { .init(value: $0, label: "A rather long option, number \($0)") })
        let kinds: [ParamField.Kind] = [long, .toggle, .text, long, .number(min: nil, max: nil)]
        let fields = Dictionary(uniqueKeysWithValues: kinds.enumerated().map { ("p\($0)", ParamField(name: "p\($0)", label: "Parameter \($0)", kind: $1)) })
        let bar = ToolbarView(strings: Strings(locale: "en"), toolTitle: "Everything", badge: ToolBadge(icon: nil))
        bar.update(try XCTUnwrap(ToolbarSpec.parse(#"{"params":["p0","p1","p2","p3","p4"],"commands":[{"id":"swap","label":"Swap","group":"a"},{"id":"copy","label":"Copy","primary":true,"group":"b"}]}"#)), fields: fields)
        for width in stride(from: PanelGeometry.minResultSize.width, through: 1200, by: 40) {
            XCTAssertEqual((laidOut(bar, width: width).last as? NSButton)?.title, "Copy")
        }
        XCTAssertEqual(laidOut(bar, width: 1200).count, 3 + 6 + 1, "pin, name, a command, every parameter and the primary command")
    }

    func testShrunkWidthsShareWhatIsMissing() {
        XCTAssertEqual(ToolbarLayout.shrunk([100, 40], minimums: [50, 40], available: 200), [100, 40])
        XCTAssertEqual(ToolbarLayout.shrunk([100, 40], minimums: [50, 40], available: 120), [80, 40])
        XCTAssertEqual(ToolbarLayout.shrunk([150, 100], minimums: [50, 50], available: 175), [100, 75])
        XCTAssertEqual(ToolbarLayout.shrunk([100, 40], minimums: [50, 40], available: 10), [50, 40], "never below the minimum")
    }

    func testThePrimaryCommandKeepsItsPlaceInANarrowToolbar() throws {
        let bar = ToolbarView(strings: Strings(locale: "en"), toolTitle: "A tool with a long name", badge: ToolBadge(icon: nil))
        let others = (0..<8).map { #"{"id":"c\#($0)","label":"Command \#($0)","group":"g\#($0)"}"# }.joined(separator: ",")
        let spec = try XCTUnwrap(ToolbarSpec.parse(#"{"params":[],"commands":[{"id":"replace","label":"Replace","primary":true,"group":"output"},\#(others)]}"#))
        bar.update(spec, fields: [:])
        for width in [PanelGeometry.minResultSize.width, 500, 900] {
            XCTAssertEqual((laidOut(bar, width: width).last as? ToolbarButton)?.title, "Replace", "at \(width)")
        }
    }
}

private extension CGPoint {
    func maxY(height: CGFloat) -> CGFloat { y + height }
}

final class ToolBadgeTests: XCTestCase {
    private func icon(_ json: String) throws -> ToolSummary.Icon {
        try JSONDecoder().decode(ToolSummary.Icon.self, from: Data(json.utf8))
    }

    func testTheBadgeIsTheIconTheToolDeclares() throws {
        let badge = ToolBadge(icon: try icon(#"{"symbol":"function","color":"purple"}"#))
        XCTAssertEqual([badge.symbol, badge.colorName], ["function", "purple"])
        XCTAssertEqual(badge.nsColor, .systemPurple)
    }

    func testDefaultsForNoIconNoColorAndUnknownSymbols() throws {
        let none = ToolBadge(icon: nil)
        XCTAssertEqual([none.symbol, none.colorName], ["wrench.and.screwdriver", "orange"])
        let noColor = ToolBadge(icon: try icon(#"{"symbol":"character.bubble"}"#))
        XCTAssertEqual([noColor.symbol, noColor.colorName], ["character.bubble", "orange"])
        let unknown = ToolBadge(icon: try icon(#"{"symbol":"no.such.symbol.anywhere","color":"teal"}"#))
        XCTAssertEqual([unknown.symbol, unknown.colorName], ["wrench.and.screwdriver", "teal"])
    }
}

final class GeometryTests: XCTestCase {
    let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)

    func testOpensToTheLowerRightOfThePointer() {
        let origin = PanelGeometry.origin(near: CGPoint(x: 100, y: 800), size: CGSize(width: 420, height: 300), visible: screen)
        XCTAssertEqual(origin, CGPoint(x: 112, y: 800 - 16 - 300))
    }

    func testMovesLeftAtTheRightEdgeAndAboveAtTheBottom() {
        let size = CGSize(width: 420, height: 300)
        let right = PanelGeometry.origin(near: CGPoint(x: 1400, y: 800), size: size, visible: screen)
        XCTAssertEqual(right.x, 1440 - 8 - 420)
        let low = PanelGeometry.origin(near: CGPoint(x: 100, y: 200), size: size, visible: screen)
        XCTAssertEqual(low.y, 200 + 16, "flipped above the pointer")
        let tall = PanelGeometry.origin(near: CGPoint(x: 100, y: 450), size: CGSize(width: 420, height: 880), visible: screen)
        XCTAssertEqual(tall.maxY(height: 880), 892, "too tall either way: top kept inside the screen")
        XCTAssertGreaterThanOrEqual(tall.y, 8)
    }

    func testUsesTheScreenTheMouseIsOn() {
        let second = CGRect(x: 1440, y: -200, width: 1920, height: 1080)
        let origin = PanelGeometry.origin(near: CGPoint(x: 1500, y: 600), size: CGSize(width: 420, height: 300), visible: second)
        XCTAssertEqual(origin, CGPoint(x: 1512, y: 600 - 16 - 300))
        let below = PanelGeometry.origin(near: CGPoint(x: 1500, y: -100), size: CGSize(width: 420, height: 300), visible: second)
        XCTAssertEqual(below.y, -100 + 16, "flipped above the pointer on that screen")
    }

    func testResultSizeIsTheSavedOrDefaultSizeKeptOnScreen() {
        let visible = CGSize(width: 1440, height: 900)
        XCTAssertEqual(PanelGeometry.resultSize(saved: nil, visible: visible), PanelGeometry.defaultResultSize)
        XCTAssertEqual(PanelGeometry.resultSize(saved: CGSize(width: 700, height: 600), visible: visible), CGSize(width: 700, height: 600))
        XCTAssertEqual(PanelGeometry.resultSize(saved: CGSize(width: 100, height: 50), visible: visible), PanelGeometry.minResultSize)
        XCTAssertEqual(PanelGeometry.resultSize(saved: CGSize(width: 3000, height: 3000), visible: visible), CGSize(width: 1424, height: 884))
    }

    func testResizingKeepsTheTopLeftCorner() {
        let frame = CGRect(x: 100, y: 500, width: 420, height: 200)
        XCTAssertEqual(PanelGeometry.resized(frame, to: CGSize(width: 480, height: 300), visible: screen), CGRect(x: 100, y: 400, width: 480, height: 300))
        XCTAssertEqual(PanelGeometry.resized(frame, to: CGSize(width: 420, height: 800), visible: screen).minY, 8)
        XCTAssertEqual(PanelGeometry.resized(CGRect(x: 1200, y: 500, width: 200, height: 200), to: CGSize(width: 480, height: 200), visible: screen).maxX, 1432, "moved left to stay on screen")
    }
}

final class ViewFilesTests: XCTestCase {
    var root: URL!

    override func setUpWithError() throws {
        let base = ProcessInfo.processInfo.environment["TOOLERY_TEST_TMP"].map { URL(fileURLWithPath: $0) } ?? FileManager.default.temporaryDirectory
        root = base.appendingPathComponent("appshell-views-\(UUID().uuidString.prefix(8))", isDirectory: true)
        let view = root.appendingPathComponent("markdown/fonts", isDirectory: true)
        try FileManager.default.createDirectory(at: view, withIntermediateDirectories: true)
        try Data("<!doctype html>".utf8).write(to: root.appendingPathComponent("markdown/index.html"))
        try Data("x".utf8).write(to: view.appendingPathComponent("a b.woff2"))
        try Data("secret".utf8).write(to: root.appendingPathComponent("secret.txt"))
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("markdown/link.txt"), withDestinationURL: root.appendingPathComponent("secret.txt"))
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func status(_ url: String) -> (Int, String) {
        let response = ViewFiles.response(for: URL(string: url)!) { $0 == "core.markdown" ? self.root.appendingPathComponent("markdown") : nil }
        return (response.status, response.mime)
    }

    func testServesTheViewWithItsType() {
        XCTAssertEqual(status("toolery-view://core.markdown/index.html").0, 200)
        XCTAssertEqual(status("toolery-view://core.markdown/index.html").1, "text/html; charset=utf-8")
        XCTAssertEqual(status("toolery-view://core.markdown/").0, 200, "a folder means its index.html")
        XCTAssertEqual(status("toolery-view://core.markdown/fonts/a%20b.woff2").1, "font/woff2")
        XCTAssertEqual(status("toolery-view://core.markdown/missing.js").0, 404)
        XCTAssertEqual(status("toolery-view://core.other/index.html").0, 404)
        XCTAssertEqual(status("toolery-view://core.markdown/fonts").0, 404, "a directory is not a file")
    }

    func testRefusesPathsThatLeaveTheView() {
        XCTAssertEqual(status("toolery-view://core.markdown/../secret.txt").0, 403)
        XCTAssertEqual(status("toolery-view://core.markdown/%2E%2E/secret.txt").0, 403)
        XCTAssertEqual(status("toolery-view://core.markdown/fonts/..%2F..%2Fsecret.txt").0, 403)
        XCTAssertEqual(status("toolery-view://core.markdown/link.txt").0, 403, "a symbolic link out of the folder")
        XCTAssertEqual(status("toolery-view://core.markdown/./index.html").0, 200)
    }

    func testMimeTypes() {
        XCTAssertEqual(ViewFiles.mimeType(forExtension: "JS"), "text/javascript; charset=utf-8")
        XCTAssertEqual(ViewFiles.mimeType(forExtension: "css"), "text/css; charset=utf-8")
        XCTAssertEqual(ViewFiles.mimeType(forExtension: "svg"), "image/svg+xml")
        XCTAssertEqual(ViewFiles.mimeType(forExtension: "exe"), "application/octet-stream")
    }

    func testLocationsAndOriginsNeverCoincide() throws {
        XCTAssertEqual(ViewFiles.location("core/diff-review"), .core("diff-review"))
        XCTAssertEqual(ViewFiles.location("./view/index.html"), .tool(directory: "view", page: "index.html"))
        XCTAssertEqual(ViewFiles.location("./page.html"), .tool(directory: "", page: "page.html"))
        for refused in ["core/../x", "core/", "core/A", "core/a.b", "view/index.html", "./../x.html", "./view/../index.html", "./view//index.html", "./view/", "https://x.test/index.html"] {
            XCTAssertNil(ViewFiles.location(refused), refused)
        }
        // A tool may have the id of a core view; its origin still differs, as does every other tool's.
        let core = try XCTUnwrap(ViewFiles.pageURL(toolId: "grammar-review", location: .core("markdown")))
        let markdownTool = try XCTUnwrap(ViewFiles.pageURL(toolId: "markdown", location: .tool(directory: "view", page: "index.html")))
        let translate = try XCTUnwrap(ViewFiles.pageURL(toolId: "translate", location: .tool(directory: "view", page: "index.html")))
        XCTAssertEqual(core.absoluteString, "toolery-view://core.markdown/index.html")
        XCTAssertEqual(markdownTool.absoluteString, "toolery-view://tool.markdown/index.html")
        XCTAssertEqual(Set([core.host, markdownTool.host, translate.host]).count, 3)
        XCTAssertNil(ViewFiles.pageURL(toolId: "Bad.Id", location: .tool(directory: "", page: "index.html")))
    }

    func testTheBundledCoreViewsAreThere() throws {
        let handler = ViewSchemeHandler(coreViews: try XCTUnwrap(ViewFiles.coreDirectory))
        for name in ["diff-review", "markdown"] {
            let page = try XCTUnwrap(ViewFiles.pageURL(toolId: "x", location: .core(name)))
            XCTAssertEqual(ViewFiles.response(for: page, root: handler.root(forHost:)).status, 200, name)
        }
    }
}

/// Plays WebKit's side of one scheme request.
private final class RecordingSchemeTask: NSObject, WKURLSchemeTask {
    let request: URLRequest
    var response: HTTPURLResponse?
    var body = Data()
    var finished = false

    init(_ url: URL) { request = URLRequest(url: url) }

    func didReceive(_ response: URLResponse) { self.response = response as? HTTPURLResponse }
    func didReceive(_ data: Data) { body.append(data) }
    func didFinish() { finished = true }
    func didFailWithError(_ error: Error) { XCTFail("\(error)") }
}

/// Tools' own views, served from their folders the way core views are.
final class ToolViewTests: XCTestCase {
    var host: CoreHost!
    var base: URL!

    override func setUpWithError() throws {
        let tmp = ProcessInfo.processInfo.environment["TOOLERY_TEST_TMP"].map { URL(fileURLWithPath: $0) } ?? FileManager.default.temporaryDirectory
        base = tmp.appendingPathComponent("appshell-tools-\(UUID().uuidString.prefix(8))", isDirectory: true)
        host = try CoreHost.bundled(settings: { HostSettings() }, credentials: MemoryCredentialStore(), logger: RecordingLogger())
    }

    override func tearDownWithError() throws {
        host.shutdown()
        try? FileManager.default.removeItem(at: base)
    }

    private func write(_ text: String, _ path: String) throws {
        let url = base.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url)
    }

    private func serve(_ handler: ViewSchemeHandler, _ url: String) -> RecordingSchemeTask {
        let task = RecordingSchemeTask(URL(string: url)!)
        handler.webView(WKWebView(), start: task)
        return task
    }

    func testBundledAndUserToolViewsAreServedFromTheirFoldersWithTheSamePolicy() throws {
        try write(#"{"api":0,"id":"mine","name":"Mine","version":"1","input":["text"],"steps":[],"view":{"use":"./view/index.html"}}"#, "Tools/mine/tool.json")
        try write("<title>Mine</title>", "Tools/mine/view/index.html")
        try write("secret", "Tools/mine/prompts/secret.md")
        try FileManager.default.createSymbolicLink(at: base.appendingPathComponent("Tools/mine/view/out.md"), withDestinationURL: base.appendingPathComponent("Tools/mine/prompts/secret.md"))
        // A view folder that is a link out of the tool's folder is not served at all.
        try write(#"{"api":0,"id":"sneaky","name":"Sneaky","version":"1","input":["text"],"steps":[],"view":{"use":"./view/index.html"}}"#, "Tools/sneaky/tool.json")
        try write("<title>Elsewhere</title>", "elsewhere/index.html")
        try FileManager.default.createSymbolicLink(at: base.appendingPathComponent("Tools/sneaky/view"), withDestinationURL: base.appendingPathComponent("elsewhere"))

        let library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: base.appendingPathComponent("Tools")))
        XCTAssertEqual(library.loaded.problems, [])
        let handler = ViewSchemeHandler(coreViews: try XCTUnwrap(ViewFiles.coreDirectory))
        handler.toolViews = ViewSchemeHandler.toolViews(library.tools, folders: host.folders)
        XCTAssertEqual(Set(handler.toolViews.keys), ["formula-latex", "table-extract", "translate", "mine"], "explain and grammar-review use core views; sneaky's view leaves its folder")
        XCTAssertEqual(handler.toolViews["translate"]?.pathComponents.suffix(2), ["translate", "view"])

        for page in ["toolery-view://tool.translate/index.html", "toolery-view://tool.mine/index.html", "toolery-view://core.diff-review/index.html"] {
            let task = serve(handler, page)
            XCTAssertTrue(task.finished, page)
            XCTAssertEqual(task.response?.statusCode, 200, page)
            XCTAssertEqual(task.response?.value(forHTTPHeaderField: "Content-Security-Policy"), ViewFiles.contentSecurityPolicy, page)
            XCTAssertEqual(task.response?.value(forHTTPHeaderField: "Cache-Control"), "no-store", page)
        }
        XCTAssertTrue(String(decoding: serve(handler, "toolery-view://tool.translate/index.html").body, as: UTF8.self).contains("<title>Translate</title>"))
        XCTAssertEqual(serve(handler, "toolery-view://tool.translate/main.js").response?.value(forHTTPHeaderField: "Content-Type"), "text/javascript; charset=utf-8")
        XCTAssertNil(serve(handler, "toolery-view://tool.translate/main.js").response?.value(forHTTPHeaderField: "Content-Security-Policy"))

        // Confinement: only the folder that holds the page, links resolved.
        XCTAssertEqual(serve(handler, "toolery-view://tool.translate/../tool.json").response?.statusCode, 403)
        XCTAssertEqual(serve(handler, "toolery-view://tool.translate/%2E%2E/steps/build-prompt.js").response?.statusCode, 403)
        XCTAssertEqual(serve(handler, "toolery-view://tool.mine/out.md").response?.statusCode, 403)
        XCTAssertEqual(serve(handler, "toolery-view://tool.sneaky/index.html").response?.statusCode, 404)
        XCTAssertEqual(serve(handler, "toolery-view://tool.grammar-review/index.html").response?.statusCode, 404)
        XCTAssertEqual(serve(handler, "toolery-view://translate/index.html").response?.statusCode, 404, "no host without its kind")
        XCTAssertEqual(serve(handler, "toolery-view://core.translate/index.html").response?.statusCode, 404, "a tool's view is never a core view")
    }
}

final class ToolsTests: XCTestCase {
    private func tool(_ id: String, input: [String] = ["text"]) throws -> ToolSummary {
        let json = """
        {"id":"\(id)","name":"\(id)","displayName":"\(id.capitalized)","version":"1","folder":"bundled/\(id)","panel":"hotkey",
         "input":\(input.map { "\"\($0)\"" }),"params":{},"paramOrder":[],"actions":["copy"],"view":{"use":"core/markdown"},"files":[]}
        """
        return try JSONDecoder().decode(ToolSummary.self, from: Data(json.utf8))
    }

    func testListsTheEnabledToolsInTheUsersOrder() throws {
        let tools = [try tool("translate"), try tool("grammar-review"), try tool("formula-latex", input: ["image"])]
        let entries = [ToolEntry(toolId: "formula-latex"), ToolEntry(toolId: "gone"), ToolEntry(toolId: "grammar-review", enabled: false),
                       ToolEntry(toolId: "translate"), ToolEntry(toolId: "formula-latex")]
        XCTAssertEqual(ToolList.enabled(tools, entries: entries).map(\.id), ["formula-latex", "translate"])
        XCTAssertEqual(ToolList.enabled(tools, entries: []).map(\.id), [])
    }

    func testPreviewIsTheFirstLineCut() {
        XCTAssertEqual(ToolList.preview("\n  \n  Hello world  \nsecond"), "Hello world")
        XCTAssertEqual(ToolList.preview(String(repeating: "a", count: 70), limit: 60), String(repeating: "a", count: 60) + "…")
        XCTAssertNil(ToolList.preview(" \n\t "))
        XCTAssertNil(ToolList.preview(""))
    }

    func testInputChoice() {
        let shot = ImageRef(id: "img-1", mime: "image/png", width: 10, height: 10)
        XCTAssertEqual(InputChoice.choose(inputs: ["text"], text: ("hi", .selection), typed: "", screenshot: nil), .text("hi", .selection))
        XCTAssertEqual(InputChoice.choose(inputs: ["text"], text: ("selected", .selection), typed: "x", screenshot: nil), .text("selected", .selection))
        XCTAssertEqual(InputChoice.choose(inputs: ["image", "text"], text: ("x^2", .selection), typed: "", screenshot: nil), .text("x^2", .selection), "the LaTeX tool renders text it is given")
        XCTAssertEqual(InputChoice.choose(inputs: ["image", "text"], text: nil, typed: "", screenshot: nil), .captureRegion)
        XCTAssertEqual(InputChoice.choose(inputs: ["text"], text: nil, typed: "typed here", screenshot: nil), .text("typed here", .typed))
        XCTAssertEqual(InputChoice.choose(inputs: ["text"], text: nil, typed: "", screenshot: nil), .captureRegion, "nothing to work on: screenshot first")
        XCTAssertEqual(InputChoice.choose(inputs: ["text"], text: nil, typed: " \n", screenshot: nil), .captureRegion)
        XCTAssertEqual(InputChoice.choose(inputs: ["image"], text: ("hi", .selection), typed: "", screenshot: nil), .captureRegion)
        XCTAssertEqual(InputChoice.choose(inputs: ["image"], text: nil, typed: "x", screenshot: shot), .image(shot))
        XCTAssertEqual(InputChoice.choose(inputs: ["text"], text: ("hi", .selection), typed: "", screenshot: shot), .recognize(shot))
        XCTAssertEqual(InputChoice.choose(inputs: ["text", "image"], text: ("hi", .selection), typed: "", screenshot: shot), .image(shot))
        XCTAssertEqual(InputChoice.choose(inputs: ["text", "image"], text: ("hi", .selection), typed: "", screenshot: nil), .text("hi", .selection))

        // A hotkey never takes a screenshot: nothing to work on opens the panel (nil).
        XCTAssertEqual(InputChoice.hotkey(inputs: ["text"], text: ("hi", .selection)), .text("hi", .selection))
        XCTAssertNil(InputChoice.hotkey(inputs: ["text"], text: nil))
        XCTAssertNil(InputChoice.hotkey(inputs: ["image"], text: ("hi", .selection)))
        XCTAssertEqual(InputChoice.hotkey(inputs: ["image", "text"], text: ("x^2", .selection)), .text("x^2", .selection))
        // In the panel: "screenshot" takes a screenshot first even with a selection; "hotkey" (or nothing) is the hotkey's rule.
        XCTAssertEqual(InputChoice.panel(entry: "screenshot", inputs: ["image", "text"], text: ("x^2", .selection), typed: "", screenshot: nil), .captureRegion)
        XCTAssertEqual(InputChoice.panel(entry: "screenshot", inputs: ["image", "text"], text: ("x^2", .selection), typed: "", screenshot: shot), .image(shot))
        XCTAssertEqual(InputChoice.panel(entry: "hotkey", inputs: ["text"], text: ("hi", .selection), typed: "", screenshot: nil), .text("hi", .selection))
        XCTAssertEqual(InputChoice.panel(entry: nil, inputs: ["text"], text: nil, typed: "typed", screenshot: nil), .text("typed", .typed))
        XCTAssertNil(InputChoice.panel(entry: "hotkey", inputs: ["text"], text: nil, typed: " ", screenshot: nil), "nothing typed: stay in the panel")
        XCTAssertEqual(InputChoice.panel(entry: "hotkey", inputs: ["text"], text: nil, typed: "", screenshot: shot), .recognize(shot), "a screenshot taken in the panel")
    }

    func testRowSelection() {
        XCTAssertEqual(ToolList.normalize(selected: nil, count: 3), 0)
        XCTAssertEqual(ToolList.normalize(selected: 2, count: 3), 2)
        XCTAssertEqual(ToolList.normalize(selected: 5, count: 3), 0)
        XCTAssertNil(ToolList.normalize(selected: nil, count: 0))
        XCTAssertEqual(ToolList.move(from: 0, by: 1, count: 3), 1)
        XCTAssertEqual(ToolList.move(from: 2, by: 1, count: 3), 2, "nothing below: stays")
        XCTAssertEqual(ToolList.move(from: 0, by: -1, count: 3), 0)
        XCTAssertEqual(ToolList.move(from: nil, by: 1, count: 3), 0)
        XCTAssertNil(ToolList.move(from: nil, by: 1, count: 0))
    }

    func testActionPayloads() {
        XCTAssertEqual(try ActionPayload.text(["text": "done"]).get(), "done")
        XCTAssertEqual(try ActionPayload.text(["text": ""]).get(), "")
        XCTAssertThrowsError(try ActionPayload.text(["text": 3]).get()) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request") }
        XCTAssertThrowsError(try ActionPayload.text([:]).get())

        XCTAssertEqual(try ActionPayload.webURL(["url": "https://example.com/a?b=1"]).get().absoluteString, "https://example.com/a?b=1")
        XCTAssertEqual(try ActionPayload.webURL(["url": "HTTP://example.com"]).get().host, "example.com")
        for refused in ["file:///etc/passwd", "javascript:alert(1)", "toolery-view://translate/index.html", "https://", "not a url"] {
            XCTAssertThrowsError(try ActionPayload.webURL(["url": .string(refused)]).get(), refused) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "permission_denied") }
        }
        XCTAssertThrowsError(try ActionPayload.webURL([:]).get()) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request") }

        XCTAssertEqual(try ActionPayload.speech(["text": "Hello", "language": "en-GB"]).get(), ActionPayload.Speech(text: "Hello", language: "en-GB"))
        XCTAssertEqual(try ActionPayload.speech(["text": ""]).get(), ActionPayload.Speech(text: "", language: nil))
        XCTAssertThrowsError(try ActionPayload.speech(["language": "en"]).get()) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request") }
    }

    func testParamFieldsFromSpecs() throws {
        let target = try XCTUnwrap(ParamField.parse(name: "target", spec: [
            "type": "enum", "default": "auto", "label": ["en": "Target", "zh-Hans": "目标语言"],
            "options": [["value": "auto", "label": ["en": "Auto", "zh": "自动"]], ["value": "ja"]],
        ], locale: "zh-Hans-CN"))
        XCTAssertEqual(target, ParamField(name: "target", label: "目标语言", kind: .choice([.init(value: "auto", label: "自动"), .init(value: "ja", label: "ja")])))
        XCTAssertEqual(ParamField.parse(name: "b", spec: ["type": "boolean", "default": false], locale: "en"), ParamField(name: "b", label: "b", kind: .toggle))
        let number = try XCTUnwrap(ParamField.parse(name: "n", spec: ["type": "number", "default": 1, "min": 0, "label": "Count"], locale: "en"))
        XCTAssertEqual(number.kind, .number(min: 0, max: nil))
        XCTAssertEqual(number.value(fromTyped: " 2.5 "), .number(2.5))
        XCTAssertNil(number.value(fromTyped: "two"))
        XCTAssertEqual(ParamField.parse(name: "s", spec: ["type": "string", "default": ""], locale: "en")?.value(fromTyped: "x"), .string("x"))
        XCTAssertNil(ParamField.parse(name: "x", spec: ["type": "color"], locale: "en"))
        XCTAssertEqual(displayNumber(3), "3")
        XCTAssertEqual(displayNumber(2.5), "2.5")
    }

    func testLocalizedText() {
        let table: JSONValue = ["en": "Hello", "zh-Hans": "你好", "ja": "こんにちは"]
        XCTAssertEqual(localizedText(table, locale: "zh-Hans"), "你好")
        XCTAssertEqual(localizedText(table, locale: "zh-Hans-CN"), "你好")
        XCTAssertEqual(localizedText(table, locale: "zh-Hant"), "你好", "same language")
        XCTAssertEqual(localizedText(table, locale: "fr"), "Hello", "English otherwise")
        XCTAssertEqual(localizedText(["ja": "こんにちは"], locale: "fr"), "こんにちは")
        XCTAssertEqual(localizedText("plain", locale: "fr"), "plain")
        XCTAssertNil(localizedText(nil, locale: "en"))
    }
}

final class FollowUpBarTests: XCTestCase {
    private let plain = ToolSummary.FollowUp(step: "answer", placeholder: nil)
    private let declared = ToolSummary.FollowUp(step: "translate", placeholder: "From the manifest")

    func testPlaceholderPrefersTheStateThenTheManifestThenTheAppsOwn() {
        let en = Strings(locale: "en")
        let zh = Strings(locale: "zh-Hans")
        XCTAssertEqual(FollowUpInput.placeholder(state: nil, declared: plain, strings: en), "Ask, or describe a change…")
        XCTAssertEqual(FollowUpInput.placeholder(state: nil, declared: plain, strings: zh), "提问，或说明要怎么改…")
        XCTAssertEqual(FollowUpInput.placeholder(state: nil, declared: declared, strings: en), "From the manifest")
        XCTAssertEqual(FollowUpInput.placeholder(state: FollowUpState(placeholder: "From the state", available: true), declared: declared, strings: en), "From the state")
    }

    func testTheButtonSendsWhenThereIsTextAndStopsWhileAMessageRuns() {
        let available = FollowUpState(available: true)
        XCTAssertEqual(FollowUpInput.button(state: nil, text: "Why?"), .send(enabled: false), "nothing to build on yet")
        XCTAssertEqual(FollowUpInput.button(state: available, text: "  "), .send(enabled: false))
        XCTAssertEqual(FollowUpInput.button(state: available, text: " Why? "), .send(enabled: true))
        let running = FollowUpState(available: true, pending: FollowUpState.Pending(instruction: "Why?", status: "running"))
        XCTAssertEqual(FollowUpInput.button(state: running, text: ""), .stop)
        let failed = FollowUpState(available: true, pending: FollowUpState.Pending(instruction: "Why?", status: "error", kind: "answer", errorCode: "network"))
        XCTAssertEqual(FollowUpInput.button(state: failed, text: "Again"), .send(enabled: true))
        XCTAssertEqual(FollowUpInput.instruction(from: "  more formal \n"), "more formal")
        XCTAssertNil(FollowUpInput.instruction(from: " \n "))
        XCTAssertFalse(FollowUpInput.fieldEnabled(state: FollowUpState(available: false)))
    }

    func testTheUndoButtonShowsWhileThereIsSomethingToUndoAndWaitsWhileAMessageRuns() {
        XCTAssertFalse(FollowUpInput.undo(state: nil).visible)
        XCTAssertFalse(FollowUpInput.undo(state: FollowUpState(available: true)).visible)
        let undoable = FollowUpState(available: true, undoable: 2)
        XCTAssertTrue(FollowUpInput.undo(state: undoable).visible)
        XCTAssertTrue(FollowUpInput.undo(state: undoable).enabled)
        let running = FollowUpState(available: true, pending: FollowUpState.Pending(instruction: "x", status: "running", kind: "revision"), undoable: 2)
        XCTAssertTrue(FollowUpInput.undo(state: running).visible)
        XCTAssertFalse(FollowUpInput.undo(state: running).enabled)

        let bar = FollowUpBar(declared: plain, strings: Strings(locale: "zh-Hans"))
        var undos = 0
        bar.onUndo = { undos += 1 }
        XCTAssertTrue(bar.undoButton.isHidden)
        XCTAssertEqual(bar.undoButton.toolTip, "撤销上一次修改")
        bar.update(undoable)
        XCTAssertFalse(bar.undoButton.isHidden)
        XCTAssertTrue(bar.undoButton.isEnabled)
        bar.undoButton.performClick(nil)
        XCTAssertEqual(undos, 1)
        bar.update(running)
        XCTAssertFalse(bar.undoButton.isEnabled)
        bar.undoButton.performClick(nil)
        XCTAssertEqual(undos, 1, "no undo while a message runs")
        bar.update(FollowUpState(available: true))
        XCTAssertTrue(bar.undoButton.isHidden)
    }

    func testReturnSendsTheTrimmedTextAndClearsTheFieldOnlyWhenAccepted() {
        let bar = FollowUpBar(declared: plain, strings: Strings(locale: "en"))
        var sent: [String] = []
        var accept = false
        bar.onSend = { text in
            sent.append(text)
            return accept
        }
        let returnKey = #selector(NSResponder.insertNewline(_:))
        XCTAssertFalse(bar.isFieldEnabled, "disabled until a follow-up is possible")
        XCTAssertNil(bar.focusTarget)
        bar.text = "Why?"
        XCTAssertTrue(bar.textView(bar.textView, doCommandBy: returnKey))
        XCTAssertEqual(sent, [], "nothing is sent while unavailable")

        bar.update(FollowUpState(available: true))
        XCTAssertTrue(bar.isFieldEnabled)
        XCTAssertTrue(bar.focusTarget === bar.textView)
        XCTAssertEqual(bar.placeholder, "Ask, or describe a change…")
        _ = bar.textView(bar.textView, doCommandBy: returnKey)
        XCTAssertEqual(sent, ["Why?"])
        XCTAssertEqual(bar.text, "Why?", "a refused follow-up keeps its text")
        accept = true
        bar.text = "  Why not? "
        _ = bar.textView(bar.textView, doCommandBy: returnKey)
        XCTAssertEqual(sent, ["Why?", "Why not?"])
        XCTAssertEqual(bar.text, "")
        bar.text = "   "
        _ = bar.textView(bar.textView, doCommandBy: returnKey)
        XCTAssertEqual(sent.count, 2, "an empty field sends nothing")
        XCTAssertFalse(bar.textView(bar.textView, doCommandBy: #selector(NSResponder.moveLeft(_:))), "other keys are the field's")
    }

    func testShiftOrOptionReturnStartsANewLineAndTheFieldGrowsToFiveLines() {
        XCTAssertEqual(FollowUpInput.returnKey(modifiers: [], composing: false), .send)
        XCTAssertEqual(FollowUpInput.returnKey(modifiers: .shift, composing: false), .newLine)
        XCTAssertEqual(FollowUpInput.returnKey(modifiers: .option, composing: false), .newLine)
        XCTAssertEqual(FollowUpInput.returnKey(modifiers: [], composing: true), .compose)
        let line: CGFloat = 16
        let one = FollowUpInput.fieldHeight(textHeight: 0, lineHeight: line)
        XCTAssertEqual(one, line + 2 * FollowUpInput.textInset.height)
        XCTAssertEqual(FollowUpInput.fieldHeight(textHeight: 3 * line, lineHeight: line), 3 * line + 2 * FollowUpInput.textInset.height)
        XCTAssertEqual(FollowUpInput.fieldHeight(textHeight: 9 * line, lineHeight: line), 5 * line + 2 * FollowUpInput.textInset.height, "then it scrolls")
        XCTAssertEqual(FollowUpInput.barHeight(fieldHeight: one), PanelGeometry.followUpBarHeight, "one line keeps the bar's height")
        XCTAssertGreaterThan(FollowUpInput.barHeight(fieldHeight: 3 * line), PanelGeometry.followUpBarHeight)

        let bar = FollowUpBar(declared: plain, strings: Strings(locale: "en"))
        bar.update(FollowUpState(available: true))
        var heights: [CGFloat] = []
        bar.onHeightChange = { heights.append($0) }
        bar.text = "one\ntwo\nthree"
        XCTAssertGreaterThan(heights.last ?? 0, PanelGeometry.followUpBarHeight)
        bar.text = ""
        XCTAssertEqual(heights.last, PanelGeometry.followUpBarHeight)
    }

    func testTheUndoShortcutRunsOnlyWhenUndoIsPossible() {
        let bar = FollowUpBar(declared: plain, strings: Strings(locale: "en"))
        var undos = 0
        bar.onUndo = { undos += 1 }
        XCTAssertFalse(bar.undoIfPossible())
        bar.update(FollowUpState(available: true, undoable: 1))
        XCTAssertTrue(bar.undoIfPossible())
        XCTAssertEqual(undos, 1)
    }
}

final class FakeServicesTests: XCTestCase {
    func testTheTestImageIsAReadablePNG() throws {
        let png = try XCTUnwrap(FakeCaptureService.testImage())
        let ref = try ImageStore().put(png)
        XCTAssertEqual(ref.width, 360)
        XCTAssertEqual(ref.height, 120)
    }
}

/// The shell with fake services and the bundled tools: what a view asks to
/// be read aloud never outlives the panel it was asked from.
final class SpeechTests: XCTestCase {
    private var speech: FakeSpeechService!
    private var hotkeys: FakeHotkeyCenter!
    private var shell: TooleryShell!
    private var folder: URL!

    override func setUpWithError() throws {
        _ = NSApplication.shared
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("toolery-speech-\(UUID().uuidString)", isDirectory: true)
        speech = FakeSpeechService()
        hotkeys = FakeHotkeyCenter()
        shell = TooleryShell(
            services: ShellServices(selection: FakeSelectionService(text: "serendipity"), capture: FakeCaptureService(), tools: FakeToolSettings(), hotkeys: hotkeys, speech: speech),
            settings: SettingsStore(url: folder.appendingPathComponent("settings.json")))
        try shell.start()
    }

    override func tearDown() {
        shell.shutdown()
        try? FileManager.default.removeItem(at: folder)
    }

    /// Asks as the view of `session`; as the view shown now when it is nil.
    private func perform(_ action: String, _ payload: JSONValue = [:], session: String? = nil) -> Result<String, ErrorInfo>? {
        var answer: Result<String, ErrorInfo>?
        shell.perform(action, payload: payload, sessionId: session ?? shell.shownSession ?? "none") { answer = $0 }
        return answer
    }

    /// Opens a result with the tool's hotkey and returns its session once it is shown.
    private func open(_ tool: String) throws -> String {
        hotkeys.pressTool(tool)
        let deadline = Date().addingTimeInterval(10)
        while shell.shownSession == nil && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return try XCTUnwrap(shell.shownSession)
    }

    @discardableResult
    private func openAndSpeak() throws -> String {
        let session = try open("explain")
        _ = perform("speak", ["text": "serendipity", "language": "en"])
        XCTAssertEqual(speech.speaking, "serendipity")
        XCTAssertEqual(speech.language, "en")
        return session
    }

    func testAnswersAtOnceReplacesAndStops() throws {
        try openAndSpeak()
        XCTAssertEqual(try perform("speak", ["text": "another"])?.get(), "null")
        XCTAssertEqual(speech.speaking, "another")
        XCTAssertNil(speech.language)
        XCTAssertEqual(try perform("speak", ["text": " "])?.get(), "null")
        XCTAssertNil(speech.speaking)
        XCTAssertThrowsError(try perform("speak")?.get()) { XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request") }
    }

    func testClosingThePanelStopsReadingAndALateRequestDoesNotStartIt() throws {
        let session = try openAndSpeak()
        XCTAssertEqual(try perform("close")?.get(), "null")
        XCTAssertNil(speech.speaking)
        XCTAssertEqual(try perform("speak", ["text": "late"], session: session)?.get(), "null")
        XCTAssertNil(speech.speaking)
    }

    func testAnotherToolStopsReadingAndTheClosedOneCannotReadOrStopForIt() throws {
        let closed = try openAndSpeak()
        XCTAssertNotEqual(try open("translate"), closed)
        XCTAssertNil(speech.speaking)

        XCTAssertEqual(try perform("speak", ["text": "late"], session: closed)?.get(), "null")
        XCTAssertNil(speech.speaking)
        _ = perform("speak", ["text": "你好"])
        XCTAssertEqual(try perform("speak", ["text": ""], session: closed)?.get(), "null")
        XCTAssertEqual(speech.speaking, "你好")
    }
}
