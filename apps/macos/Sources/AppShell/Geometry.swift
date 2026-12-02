import CoreGraphics

/// Where the panel goes and how big it is. Free of AppKit so it can be tested.
enum PanelGeometry {
    static let width: CGFloat = 420
    static let toolbarHeight: CGFloat = 44
    /// The follow-up input bar below a result whose tool has `followUp`.
    static let followUpBarHeight: CGFloat = 44
    /// From the mouse pointer to the panel's top-left corner.
    static let cursorOffset = CGSize(width: 12, height: 16)
    static let screenMargin: CGFloat = 8

    /// A tool's result panel before the user resized it.
    static let defaultResultSize = CGSize(width: 500, height: 460)
    static let minResultSize = CGSize(width: 360, height: 220)

    /// The size a tool's result panel opens at: the one the user left it at
    /// (`saved`), or the default, kept between the minimum and the visible
    /// area. It does not follow the content: the page scrolls.
    static func resultSize(saved: CGSize?, visible: CGSize) -> CGSize {
        let size = saved ?? defaultResultSize
        let maxWidth = max(minResultSize.width, visible.width - 2 * screenMargin)
        let maxHeight = max(minResultSize.height, visible.height - 2 * screenMargin)
        return CGSize(width: min(max(size.width, minResultSize.width), maxWidth).rounded(),
                      height: min(max(size.height, minResultSize.height), maxHeight).rounded())
    }

    /// Bottom-left origin for a panel of `size` shown near `mouse` (screen
    /// coordinates, origin bottom-left): to the lower right of the pointer;
    /// against the right edge when there is no room there; above the pointer
    /// when there is no room below; always inside `visible`.
    static func origin(near mouse: CGPoint, size: CGSize, visible: CGRect) -> CGPoint {
        var x = mouse.x + cursorOffset.width
        if x + size.width > visible.maxX - screenMargin { x = visible.maxX - screenMargin - size.width }
        x = max(x, visible.minX + screenMargin)
        var top = mouse.y - cursorOffset.height
        if top - size.height < visible.minY + screenMargin { top = mouse.y + cursorOffset.height + size.height }
        top = min(top, visible.maxY - screenMargin)
        return CGPoint(x: x, y: max(top - size.height, visible.minY + screenMargin))
    }

    /// `frame` at a new size, keeping its top-left corner (AppKit's origin is
    /// bottom-left) and staying inside `visible` on the right and at the bottom.
    static func resized(_ frame: CGRect, to size: CGSize, visible: CGRect) -> CGRect {
        var result = CGRect(x: frame.minX, y: frame.maxY - size.height, width: size.width, height: size.height)
        if result.maxX > visible.maxX - screenMargin { result.origin.x = max(visible.minX + screenMargin, visible.maxX - screenMargin - size.width) }
        if result.minY < visible.minY + screenMargin { result.origin.y = visible.minY + screenMargin }
        return result
    }
}
