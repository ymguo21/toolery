import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Images the host holds for pipelines (screenshots, image files). Pipeline
/// state only carries `ImageRef` handles; bytes are produced on request,
/// resized and re-encoded as `ImageDataOptions` ask (ImageIO, no AppKit).
///
/// Thread-safe. Images stay until `remove` or `removeAll`.
public final class ImageStore {
    private struct Entry {
        var data: Data
        var ref: ImageRef
    }

    private let lock = NSLock()
    private var entries: [String: Entry] = [:]
    private var counter = 0

    public init() {}

    /// Stores encoded image bytes (PNG, JPEG, HEIC, TIFF, …). Throws
    /// "unsupported_input" when ImageIO cannot read them.
    public func put(_ data: Data) throws -> ImageRef {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
            let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
            let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue
        else {
            throw ErrorInfo(code: "unsupported_input", message: "Not an image ImageIO can read")
        }
        let type = CGImageSourceGetType(source).map { $0 as String } ?? UTType.png.identifier
        let mime = UTType(type)?.preferredMIMEType ?? "application/octet-stream"
        // EXIF orientations 5–8 swap width and height on screen.
        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        let swapped = (5...8).contains(orientation)
        lock.lock()
        counter += 1
        let ref = ImageRef(id: "img-\(counter)", mime: mime, width: swapped ? height : width, height: swapped ? width : height)
        entries[ref.id] = Entry(data: data, ref: ref)
        lock.unlock()
        return ref
    }

    /// Stores the image file at `url`.
    public func put(contentsOf url: URL) throws -> ImageRef {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch {
            throw ErrorInfo(code: "unsupported_input", message: "Could not read \(url.path): \(error.localizedDescription)")
        }
        return try put(data)
    }

    public func remove(_ id: String) {
        lock.lock()
        entries[id] = nil
        lock.unlock()
    }

    public func removeAll() {
        lock.lock()
        entries.removeAll()
        lock.unlock()
    }

    /// The image's bytes, resized so the longest edge is at most `maxEdge`
    /// (never enlarged), in `format` ("png" or "jpeg"; default: keep PNG and
    /// JPEG as they are, anything else becomes PNG) with `quality` for JPEG.
    /// Unchanged images are returned as stored, without re-encoding.
    public func data(for ref: ImageRef, options: ImageDataOptions = ImageDataOptions()) throws -> ImageDataResult {
        lock.lock()
        let entry = entries[ref.id]
        lock.unlock()
        guard let entry else {
            throw ErrorInfo(code: "unsupported_input", message: "No image \"\(ref.id)\" (it may have been released)")
        }
        let stored = entry.ref
        let longest = max(stored.width, stored.height)
        let target: UTType
        switch options.format {
        case "png": target = .png
        case "jpeg": target = .jpeg
        case nil: target = stored.mime == "image/jpeg" ? .jpeg : .png
        case let other?: throw ErrorInfo(code: "bad_request", message: "Unknown image format \"\(other)\"")
        }
        let needsResize = options.maxEdge.map { $0 > 0 && longest > $0 } ?? false
        if !needsResize, target.preferredMIMEType == stored.mime {
            return ImageDataResult(base64: entry.data.base64EncodedString(), mime: stored.mime, width: stored.width, height: stored.height)
        }
        guard let source = CGImageSourceCreateWithData(entry.data as CFData, nil) else {
            throw ErrorInfo(code: "unsupported_input", message: "Image \"\(ref.id)\" can no longer be decoded")
        }
        // A thumbnail at the wanted size, with the EXIF orientation applied,
        // decodes only what it needs instead of the full image.
        let edge = needsResize ? options.maxEdge! : longest
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: edge,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard var image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
            throw ErrorInfo(code: "unsupported_input", message: "Could not resize image \"\(ref.id)\"")
        }
        if target == .jpeg, image.alphaInfo != .none, image.alphaInfo != .noneSkipFirst, image.alphaInfo != .noneSkipLast {
            // JPEG has no alpha: flatten onto white so transparent areas do not turn black.
            image = try Self.flattened(image)
        }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, target.identifier as CFString, 1, nil) else {
            throw ErrorInfo(code: "unknown", message: "ImageIO cannot write \(target.identifier)")
        }
        var properties: [CFString: Any] = [:]
        if target == .jpeg { properties[kCGImageDestinationLossyCompressionQuality] = min(max(options.quality ?? 0.85, 0), 1) }
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw ErrorInfo(code: "unknown", message: "Could not encode image \"\(ref.id)\"")
        }
        return ImageDataResult(base64: (output as Data).base64EncodedString(), mime: target.preferredMIMEType ?? "image/png", width: image.width, height: image.height)
    }

    private static func flattened(_ image: CGImage) throws -> CGImage {
        guard let context = CGContext(
            data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else {
            throw ErrorInfo(code: "unknown", message: "Could not create a drawing context")
        }
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(rect)
        context.draw(image, in: rect)
        guard let result = context.makeImage() else { throw ErrorInfo(code: "unknown", message: "Could not flatten the image") }
        return result
    }
}
