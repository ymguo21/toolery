import CoreGraphics
import Foundation
import ImageIO

public enum ScreenshotError: Error, Equatable {
    /// `screencapture` could not be started or exited with an error.
    case toolFailed(String)
    /// A file was written but it is not an image.
    case notAnImage
}

/// Region screenshots through the system's own picker, `screencapture -i`.
///
/// The system draws the crosshair, handles several displays and scaling, and
/// lets the user press Esc. Whether anything was captured is decided only by
/// whether the file exists: `screencapture` exits with 0 on cancel too.
public final class RegionScreenshotter {
    /// Writes a PNG to the given path, or leaves no file when the user cancelled.
    /// Blocking. Tests replace it so they never touch the screen.
    public typealias Writer = (URL) throws -> Void

    let writer: Writer

    public init(writer: @escaping Writer = RegionScreenshotter.systemPicker) {
        self.writer = writer
    }

    /// Whether Screen Recording access is granted. Does not prompt.
    public static var hasPermission: Bool { CGPreflightScreenCaptureAccess() }

    /// Shows the system prompt for Screen Recording access (once per process).
    public static func requestPermission() { _ = CGRequestScreenCaptureAccess() }

    /// PNG data, or nil when the user cancelled. Blocks until the user is done;
    /// never call it on the main thread.
    ///
    /// The file goes into a fresh directory only this user can read (mode 0700),
    /// which is removed afterwards whatever happened.
    public func capture() throws -> Data? {
        let directory = try makePrivateDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("region.png")
        try writer(file)
        guard let data = try? Data(contentsOf: file) else { return nil }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0 else {
            throw ScreenshotError.notAnImage
        }
        return data
    }

    /// `screencapture -i -x -o <file>`: interactive selection, no sound, no window shadow.
    public static func systemPicker(_ file: URL) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-i", "-x", "-o", file.path]
        do {
            try process.run()
        } catch {
            throw ScreenshotError.toolFailed(error.localizedDescription)
        }
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            throw ScreenshotError.toolFailed("screencapture exited with \(process.terminationStatus)")
        }
    }

    /// Runs `screencapture` once on a 1×1-pixel region and throws the image
    /// away. The first `screencapture` after the app starts is slow (it starts
    /// up and the system checks the Screen Recording permission), which the
    /// user would otherwise wait for before the crosshair of their first
    /// screenshot appears. Blocking; never call it on the main thread, and
    /// only with the permission granted (it would ask for it otherwise).
    public static func warmUp() {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("toolery-warmup-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: file) }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        process.arguments = ["-x", "-R", "0,0,1,1", file.path]
        guard (try? process.run()) != nil else { return }
        process.waitUntilExit()
    }

    private func makePrivateDirectory() throws -> URL {
        // mkdtemp creates the directory with mode 0700.
        var template = Array((NSTemporaryDirectory() as NSString).appendingPathComponent("toolery-shot-XXXXXX").utf8CString)
        guard let path = mkdtemp(&template) else {
            throw ScreenshotError.toolFailed("could not create a temporary directory (errno \(errno))")
        }
        return URL(fileURLWithPath: String(cString: path), isDirectory: true)
    }
}
