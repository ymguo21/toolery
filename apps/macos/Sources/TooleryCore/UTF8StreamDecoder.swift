import Foundation

/// Decodes a byte stream as UTF-8 piece by piece without ever splitting a
/// character: the bytes of a multi-byte sequence that is cut off at the end
/// of a chunk are held back until the next chunk completes it.
///
/// Bytes that are not valid UTF-8 become U+FFFD, as a one-shot decode would.
/// Not thread-safe; one decoder per response.
public struct UTF8StreamDecoder {
    private var pending: [UInt8] = []

    public init() {}

    /// Text for `bytes` plus anything held back, minus a trailing incomplete sequence.
    public mutating func decode(_ bytes: Data) -> String {
        pending.append(contentsOf: bytes)
        let cut = Self.completePrefixLength(pending)
        if cut == 0 { return "" }
        let text = String(decoding: pending[0..<cut], as: UTF8.self)
        pending.removeFirst(cut)
        return text
    }

    /// Whatever is held back, decoded (an incomplete sequence becomes U+FFFD). Call once at the end.
    public mutating func finish() -> String {
        defer { pending.removeAll() }
        return pending.isEmpty ? "" : String(decoding: pending, as: UTF8.self)
    }

    /// Bytes currently held back; at most 3.
    public var heldBack: Int { pending.count }

    /// Length of the longest prefix that does not end inside a multi-byte sequence.
    static func completePrefixLength(_ bytes: [UInt8]) -> Int {
        let count = bytes.count
        // A sequence is at most 4 bytes, so only the last 3 can start an unfinished one.
        var index = count - 1
        let lowest = max(0, count - 3)
        while index >= lowest {
            let byte = bytes[index]
            if byte & 0b1100_0000 == 0b1000_0000 {
                // Continuation byte: keep looking for its lead byte.
                index -= 1
                continue
            }
            let needed: Int
            if byte & 0b1000_0000 == 0 {
                needed = 1
            } else if byte & 0b1110_0000 == 0b1100_0000 {
                needed = 2
            } else if byte & 0b1111_0000 == 0b1110_0000 {
                needed = 3
            } else if byte & 0b1111_1000 == 0b1111_0000 {
                needed = 4
            } else {
                // Not a valid lead byte; let the decoder replace it now.
                return count
            }
            return count - index >= needed ? count : index
        }
        // Only continuation bytes at the end (or nothing): invalid or complete either way.
        return count
    }
}
