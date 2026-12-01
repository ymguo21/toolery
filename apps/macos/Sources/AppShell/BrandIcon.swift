import AppKit

/// Resolution-independent vector template icon for Toolery's macOS menu bar item.
/// Matches `apps/macos/Assets/MenuBarIcon.svg` (Input → AI Star → Output).
enum BrandIcon {
    static func menuBarImage() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: true) { _ in
            // Left converging input blades (subtle secondary alpha for flow hierarchy)
            NSColor.black.withAlphaComponent(0.76).setFill()

            let upperWing = NSBezierPath()
            upperWing.move(to: NSPoint(x: 1.4, y: 4.2))
            upperWing.curve(to: NSPoint(x: 2.7, y: 3.4),
                            controlPoint1: NSPoint(x: 1.4, y: 3.5),
                            controlPoint2: NSPoint(x: 2.1, y: 3.1))
            upperWing.line(to: NSPoint(x: 6.6, y: 5.9))
            upperWing.curve(to: NSPoint(x: 6.4, y: 7.2),
                            controlPoint1: NSPoint(x: 7.1, y: 6.2),
                            controlPoint2: NSPoint(x: 7.0, y: 7.0))
            upperWing.line(to: NSPoint(x: 2.2, y: 6.5))
            upperWing.curve(to: NSPoint(x: 1.4, y: 5.4),
                            controlPoint1: NSPoint(x: 1.7, y: 6.4),
                            controlPoint2: NSPoint(x: 1.4, y: 5.9))
            upperWing.close()
            upperWing.fill()

            let lowerWing = NSBezierPath()
            lowerWing.move(to: NSPoint(x: 1.4, y: 13.8))
            lowerWing.curve(to: NSPoint(x: 2.7, y: 14.6),
                            controlPoint1: NSPoint(x: 1.4, y: 14.5),
                            controlPoint2: NSPoint(x: 2.1, y: 14.9))
            lowerWing.line(to: NSPoint(x: 6.6, y: 12.1))
            lowerWing.curve(to: NSPoint(x: 6.4, y: 10.8),
                            controlPoint1: NSPoint(x: 7.1, y: 11.8),
                            controlPoint2: NSPoint(x: 7.0, y: 11.0))
            lowerWing.line(to: NSPoint(x: 2.2, y: 11.5))
            lowerWing.curve(to: NSPoint(x: 1.4, y: 12.6),
                            controlPoint1: NSPoint(x: 1.7, y: 11.6),
                            controlPoint2: NSPoint(x: 1.4, y: 12.1))
            lowerWing.close()
            lowerWing.fill()

            // Central 4-point AI star core + right output spear (full ink weight)
            NSColor.black.setFill()

            let star = NSBezierPath()
            star.move(to: NSPoint(x: 9.0, y: 3.1))
            star.curve(to: NSPoint(x: 14.9, y: 9.0),
                       controlPoint1: NSPoint(x: 9.4, y: 7.0),
                       controlPoint2: NSPoint(x: 11.0, y: 8.6))
            star.curve(to: NSPoint(x: 9.0, y: 14.9),
                       controlPoint1: NSPoint(x: 11.0, y: 9.4),
                       controlPoint2: NSPoint(x: 9.4, y: 11.0))
            star.curve(to: NSPoint(x: 3.1, y: 9.0),
                       controlPoint1: NSPoint(x: 8.6, y: 11.0),
                       controlPoint2: NSPoint(x: 7.0, y: 9.4))
            star.curve(to: NSPoint(x: 9.0, y: 3.1),
                       controlPoint1: NSPoint(x: 7.0, y: 8.6),
                       controlPoint2: NSPoint(x: 8.6, y: 7.0))
            star.close()
            star.fill()

            let spear = NSBezierPath()
            spear.move(to: NSPoint(x: 11.7, y: 5.2))
            spear.line(to: NSPoint(x: 16.9, y: 8.4))
            spear.curve(to: NSPoint(x: 16.9, y: 9.6),
                        controlPoint1: NSPoint(x: 17.4, y: 8.7),
                        controlPoint2: NSPoint(x: 17.4, y: 9.3))
            spear.line(to: NSPoint(x: 11.7, y: 12.8))
            spear.curve(to: NSPoint(x: 11.5, y: 11.7),
                        controlPoint1: NSPoint(x: 11.2, y: 12.6),
                        controlPoint2: NSPoint(x: 11.1, y: 12.0))
            spear.line(to: NSPoint(x: 14.3, y: 9.3))
            spear.curve(to: NSPoint(x: 14.3, y: 8.7),
                        controlPoint1: NSPoint(x: 14.6, y: 9.1),
                        controlPoint2: NSPoint(x: 14.6, y: 8.9))
            spear.line(to: NSPoint(x: 11.5, y: 6.3))
            spear.curve(to: NSPoint(x: 11.7, y: 5.2),
                        controlPoint1: NSPoint(x: 11.1, y: 6.0),
                        controlPoint2: NSPoint(x: 11.2, y: 5.4))
            spear.close()
            spear.fill()

            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Toolery"
        return image
    }
}
