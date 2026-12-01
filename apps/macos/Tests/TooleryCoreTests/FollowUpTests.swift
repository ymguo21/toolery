import Foundation
import XCTest

@testable import TooleryCore

/// The follow-up boundary: `ToolSummary.followUp`, the `followUpChanged`
/// state, and `CoreHost.followUp` and `followUpUndo` through the real core.js.
final class FollowUpTests: XCTestCase {
    var t: TestHost!

    override func tearDown() {
        t?.host.shutdown()
        t = nil
    }

    // MARK: - Decoding

    private func summary(followUp: String?) throws -> ToolSummary {
        let field = followUp.map { #","followUp":\#($0)"# } ?? ""
        let json = #"""
        {"id":"ask","name":"Ask","displayName":"Ask","version":"1","folder":"user/ask","panel":"hotkey","input":["text"],
         "params":{},"paramOrder":[],"actions":["copy"],"view":{"use":"core/markdown"},"files":[]\#(field)}
        """#
        return try JSONDecoder().decode(ToolSummary.self, from: Data(json.utf8))
    }

    func testToolSummaryDecodesItsFollowUpWhenThereIsOne() throws {
        let declared = try summary(followUp: #"{"step":"translate","placeholder":"Ask, or ask for a change"}"#)
        XCTAssertEqual(declared.followUp, ToolSummary.FollowUp(step: "translate", placeholder: "Ask, or ask for a change"))
        let bare = try summary(followUp: #"{"step":"answer","placeholder":null}"#)
        XCTAssertEqual(bare.followUp?.step, "answer")
        XCTAssertNil(bare.followUp?.placeholder)
        XCTAssertNil(try summary(followUp: "null").followUp)
        XCTAssertNil(try summary(followUp: nil).followUp, "a core without follow-ups leaves the key out")
    }

    func testFollowUpStateDecodesWhatTheBarNeeds() throws {
        let running = try XCTUnwrap(FollowUpState.parse(#"""
        {"placeholder":"Ask about it","available":true,
         "turns":[{"kind":"answer","instruction":"Why?","text":"Because."},{"kind":"revision","instruction":"shorter","note":null,"undone":true}],
         "pending":{"instruction":"Sure?","status":"running","kind":"answer","text":"Ye"},"undoable":1}
        """#))
        XCTAssertEqual(running, FollowUpState(placeholder: "Ask about it", available: true, turnCount: 2,
                                              pending: FollowUpState.Pending(instruction: "Sure?", status: "running", kind: "answer"), undoable: 1))
        XCTAssertTrue(running.pending?.isRunning == true)

        let unknownKind = try XCTUnwrap(FollowUpState.parse(#"{"placeholder":null,"available":true,"turns":[],"pending":{"instruction":"x","status":"running","kind":null},"undoable":0}"#))
        XCTAssertNil(unknownKind.pending?.kind)

        let failed = try XCTUnwrap(FollowUpState.parse(#"""
        {"placeholder":null,"available":true,"turns":[],
         "pending":{"instruction":"shorter","status":"error","kind":"revision","error":{"code":"cancelled","message":"Cancelled"}},"undoable":2}
        """#))
        XCTAssertNil(failed.placeholder)
        XCTAssertEqual(failed.turnCount, 0)
        XCTAssertEqual(failed.undoable, 2)
        XCTAssertEqual(failed.pending?.kind, "revision")
        XCTAssertEqual(failed.pending?.errorCode, "cancelled")
        XCTAssertFalse(failed.pending?.isRunning == true)

        let idle = try XCTUnwrap(FollowUpState.parse(#"{"placeholder":null,"available":false,"turns":[],"pending":null,"undoable":0}"#))
        XCTAssertEqual(idle, FollowUpState(available: false))
        XCTAssertNil(FollowUpState.parse("{}"), "a state says whether a follow-up is possible")
        XCTAssertNil(FollowUpState.parse("not json"))
    }

    // MARK: - Through the core

    /// The bundled translate tool: a change is a new run; undo makes the first result the session's run again.
    func testChangeATranslationAndUndoIt() throws {
        var requests = 0
        StubURLProtocol.reset { _ in
            requests += 1
            return requests == 1 ? sseReply(["大家好。"]) : sseReply(["<revised_result>\n各位", "好。\n</revised_result>\n更正式了。"])
        }
        t = try makeTestHost()
        let translate = try XCTUnwrap(t.tools.tools.first { $0.id == "translate" })
        XCTAssertEqual(translate.followUp?.step, "translate")
        XCTAssertNotNil(translate.followUp?.placeholder)
        XCTAssertEqual(t.tools.tools.first { $0.id == "grammar-review" }?.followUp?.step, "fix")
        XCTAssertEqual(t.tools.tools.first { $0.id == "formula-latex" }?.followUp?.step, "recognize")

        let view = RecordingViewChannel()
        let session = "panel-revise"
        let firstRun = try t.host.start(
            StartRequest(sessionId: session, toolId: "translate", input: .text("Hello everyone.", source: .selection), view: .init(nativeToolbar: true)),
            view: view)
        t.host.viewMessage(session: session, json: #"{"type":"ready"}"#)
        let first = try XCTUnwrap(t.events.waitForEnd(session))
        XCTAssertEqual(first["status"], "done", "\(first)")

        XCTAssertThrowsError(try t.host.followUp(session: session, instruction: "   ")) {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request")
        }
        XCTAssertThrowsError(try t.host.followUp(session: "nope", instruction: "more formal")) {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request")
        }
        XCTAssertThrowsError(try t.host.followUpUndo(session: session), "nothing to undo yet") {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request")
        }
        try t.host.followUp(session: session, instruction: "  more formal ")
        let revision = try XCTUnwrap(t.events.waitForEnd(session) { $0["runId"]?.stringValue != firstRun })
        XCTAssertEqual(revision["status"], "done", "\(revision)")
        XCTAssertEqual(revision["steps"]?["translate"]?["output"]?["text"], "各位好。")
        XCTAssertEqual(revision["steps"]?["detect"], first["steps"]?["detect"], "the steps before the follow-up step are carried over")

        let body = jsonBody(StubURLProtocol.seen[1])
        let messages = try XCTUnwrap(body["messages"]?.arrayValue)
        XCTAssertEqual(messages.compactMap { $0["role"]?.stringValue }, ["system", "user", "assistant", "user"])
        XCTAssertEqual(messages[2]["content"], "大家好。")
        XCTAssertEqual(messages[3]["content"], "more formal")
        XCTAssertTrue(messages[0]["content"]?.stringValue?.contains("<revised_result>") == true, "the follow-up note explains the tags")

        _ = t.host.state(session: session) // everything the core did so far has reached the channel
        let states = view.followUpStates
        XCTAssertEqual(states.first, FollowUpState(placeholder: translate.followUp?.placeholder, available: false))
        XCTAssertTrue(states.contains { $0.pending?.isRunning == true && $0.pending?.kind == "revision" })
        XCTAssertEqual(states.last, FollowUpState(placeholder: translate.followUp?.placeholder, available: true, turnCount: 1, undoable: 1))

        try t.host.followUpUndo(session: session)
        XCTAssertEqual(t.host.state(session: session)?["runId"]?.stringValue, firstRun)
        XCTAssertEqual(view.followUpStates.last?.undoable, 0)
        XCTAssertEqual(view.followUpStates.last?.turnCount, 1, "the conversation keeps the undone revision")
        XCTAssertThrowsError(try t.host.followUpUndo(session: session)) {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request")
        }
        t.host.close(session: session)
    }

    /// A tool of the user's: an answer goes to the follow-up state, not into a new run.
    func testAskAboutTheResult() throws {
        let user = try makeTemporaryDirectory().appendingPathComponent("Tools")
        try write(
            #"{"api":0,"id":"ask","name":"Ask","version":"1","input":["text"],"steps":[{"id":"answer","use":"core/llm","with":{"prompt":"$input.text","maxTokens":64}}],"view":{"use":"core/markdown","with":{"text":"$steps.answer.text"}},"followUp":{"step":"answer","placeholder":"Ask about it"}}"#,
            to: user.appendingPathComponent("ask/tool.json"))
        // A tool without follow-up, to be refused.
        try write(manifest("plain"), to: user.appendingPathComponent("plain/tool.json"))
        var requests = 0
        StubURLProtocol.reset { _ in
            requests += 1
            return requests == 1 ? sseReply(["Forty-two."]) : sseReply(["Because ", "you asked."], gap: 0.01)
        }
        t = try makeTestHost(userTools: user)
        let ask = try XCTUnwrap(t.tools.tools.first { $0.id == "ask" })
        XCTAssertEqual(ask.followUp, ToolSummary.FollowUp(step: "answer", placeholder: "Ask about it"))

        let view = RecordingViewChannel()
        let session = "panel-thread"
        _ = try t.host.start(StartRequest(sessionId: session, toolId: "ask", input: .text("The answer?", source: .selection), view: .init(nativeToolbar: true)), view: view)
        t.host.viewMessage(session: session, json: #"{"type":"ready"}"#)
        let done = try XCTUnwrap(t.events.waitForEnd(session))
        XCTAssertEqual(done["status"], "done", "\(done)")

        try t.host.followUp(session: session, instruction: "Why?")
        XCTAssertTrue(view.wait { $0.contains { $0["snapshot"]?["followUp"]?["turns"]?.arrayValue?.count == 1 } })
        _ = t.host.state(session: session)
        XCTAssertEqual(t.events.ends(session).count, 1, "a question starts no run")
        XCTAssertEqual(t.host.state(session: session)?["runId"], done["runId"])
        XCTAssertEqual(view.followUpStates.last, FollowUpState(placeholder: "Ask about it", available: true, turnCount: 1))
        XCTAssertTrue(view.followUpStates.contains { $0.pending?.isRunning == true && $0.pending?.kind == "answer" })

        let body = jsonBody(StubURLProtocol.seen[1])
        XCTAssertEqual(body["messages"]?.arrayValue?.compactMap { $0["role"]?.stringValue }, ["system", "user", "assistant", "user"])
        XCTAssertNil(body["max_tokens"], "maxTokens is for the result, not for follow-ups")
        t.host.close(session: session)

        // A tool without follow-up refuses one, also after its run ended.
        XCTAssertNil(t.tools.tools.first { $0.id == "plain" }?.followUp)
        let plain = "panel-plain"
        _ = try t.host.start(StartRequest(sessionId: plain, toolId: "plain", input: .text("x", source: .selection), view: .init(nativeToolbar: true)), view: RecordingViewChannel())
        XCTAssertEqual(t.events.waitForEnd(plain)?["status"], "done")
        XCTAssertThrowsError(try t.host.followUp(session: plain, instruction: "Why?")) {
            XCTAssertEqual(($0 as? ErrorInfo)?.code, "bad_request")
        }
        t.host.close(session: plain)
    }
}
