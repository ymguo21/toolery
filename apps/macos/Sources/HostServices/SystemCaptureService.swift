import AppContracts
import CaptureKit
import Foundation
import TooleryCore

/// `CaptureService` on top of CaptureKit: `screencapture -i` and Vision.
/// Work runs on a background queue; every completion is called once, on the main thread.
public final class SystemCaptureService: CaptureService {
    let shooter: RegionScreenshotter
    let permission: () -> Bool
    private let queue = DispatchQueue(label: "dev.toolery.capture")

    public convenience init() {
        self.init(shooter: RegionScreenshotter(), permission: { RegionScreenshotter.hasPermission })
    }

    init(shooter: RegionScreenshotter, permission: @escaping () -> Bool) {
        self.shooter = shooter
        self.permission = permission
    }

    public var hasPermission: Bool { permission() }

    public func requestPermission() { RegionScreenshotter.requestPermission() }

    public func prepare() {
        guard permission() else { return }
        queue.async { RegionScreenshotter.warmUp() }
    }

    public func captureRegion(completion: @escaping (Result<Data?, ErrorInfo>) -> Void) {
        // Without the permission the picker still runs but the image shows only
        // the desktop, so say so up front.
        guard permission() else {
            let denied = userError("permission_denied", "Toolery needs Screen Recording access to take screenshots.",
                                   "Toolery 需要屏幕录制权限才能截图。")
            DispatchQueue.main.async { completion(.failure(denied)) }
            return
        }
        queue.async { [shooter] in
            let result: Result<Data?, ErrorInfo>
            do {
                result = .success(try shooter.capture())
            } catch {
                result = .failure(userError("unknown", "The screenshot could not be taken.", "截图失败。"))
            }
            DispatchQueue.main.async { completion(result) }
        }
    }

    public func recognizeText(in image: Data, completion: @escaping (Result<JSONValue, ErrorInfo>) -> Void) {
        queue.async {
            let result: Result<JSONValue, ErrorInfo>
            do {
                result = .success(try Self.json(TextRecognizer.recognize(image)))
            } catch {
                result = .failure(userError("unsupported_input", "The text in the image could not be recognised.",
                                            "无法识别图片中的文字。"))
            }
            DispatchQueue.main.async { completion(result) }
        }
    }

    /// The protocol's `OcrResult` as JSON.
    static func json(_ result: OcrResult) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(result))
    }
}
