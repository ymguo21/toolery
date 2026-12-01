import Foundation
import XCTest

@testable import TooleryCore

/// The follow-up boundary: `ToolSummary.followUp`, the `followUpChanged`
/// state, and `CoreHost.followUp` through the real core.js.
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
        let revise = try summary(followUp: #"{"step":"translate","mode":"revise","placeholder":"Ask for a change"}"#)
        XCTAssertEqual(revise.followUp?.step, "translate")
        XCTAssertEqual(revise.followUp?.mode, "revise")
        XCTAssertEqual(revise.followUp?.placeholder, "Ask for a change")
        let thread = try summary(followUp: #"{"step":"answer","mode":"thread","placeholder":null}"#)
        XCTAssertEqual(thread.followUp?.mode, "thread")
        XCTAssertNil(thread.followUp?.placeholder)
        XCTAssertNil(try summary(followUp: "null").followUp)
        XCTAssertNil(try summary(followUp: nil).followUp, "a core without follow-ups leaves the key out")
    }

    func testFollowUpStateDecodesWhatTheBarNeeds() throws {
        let running = try XCTUnwrap(FollowUpState.parse(#"""
        {"mode":"thread","placeholder":"Ask about it","available":true,
         "turns":[{"instruction":"Why?","output":{"text":"Because."}},{"instruction":"And?","output":{"text":"So."}}],
         "pending":{"instruction":"Sure?","status":"running","output":{"text":"Ye"}}}
        """#))
        XCTAssertEqual(running, FollowUpState(mode: "thread", placeholder: "Ask about it", available: true, turnCount: 2,
                                              pending: FollowUpState.Pending(instruction: "Sure?", status: "running")))
        XCTAssertTrue(running.pending?.isRunning == true)

        let failed = try XCTUnwrap(FollowUpState.parse(#"""
        {"mode":"revise","placeholder":null,"available":true,"turns":[],
         "pending":{"instruction":"shorter","status":"error","error":{"code":"cancelled","message":"Cancelled"}}}
        """#))
        XCTAssertNil(failed.placeholder)
        XCTAssertEqual(failed.turnCount, 0)
        XCTAssertEqual(failed.pending?.errorCode, "cancelled")
        XCTAssertFalse(failed.pending?.isRunning == true)

        let idle = try XCTUnwrap(FollowUpState.parse(#"{"mode":"revise","placeholder":null,"available":false,"turns":[],"pending":null}"#))
        XCTAssertEqual(idle, FollowUpState(mode: "revise", available: false))
        XCTAssertNil(FollowUpState.parse(#"{"available":true}"#), "a state needs its mode")
        XCTAssertNil(FollowUpState.parse("not json"))
    }

    // MARK: - Through the core

    /// The bundled translate tool revises: a follow-up is a new run whose request asks for a revision.
    func testReviseATranslationWithAFollowUp() throws {
        var requests = 0
        StubURLProtocol.reset { _ in
            requests += 1
            return requests == 1 ? sseReply(["大家好。"]) : sseReply(["各位好。"])
        }
        t = try makeTestHost()
        let translate = try XCTUnwrap(t.tools.tools.first { $0.id == "translate" })
        XCTAssertEqual(translate.followUp?.step, "translate")
        XCTAssertEqual(translate.followUp?.mode, "revise")
        XCTAssertNotNil(translate.followUp?.placeholder)
        let grammar = try XCTUnwrap(t.tools.tools.first { $0.id == "grammar-review" }?.followUp)
        XCTAssertEqual([grammar.step, grammar.mode], ["fix", "thread"])
        let formula = try XCTUnwrap(t.tools.tools.first { $0.id == "formula-latex" }?.followUp)
        XCTAssertEqual([formula.step, formula.mode], ["recognize", "revise"])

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
        try t.host.followUp(session: session, instruction: "  more formal ")
        let turn = try XCTUnwrap(t.events.waitForEnd(session) { $0["runId"]?.stringValue != firstRun })
        XCTAssertEqual(turn["status"], "done", "\(turn)")
        XCTAssertEqual(turn["steps"]?["translate"]?["output"]?["text"], "各位好。")
        XCTAssertEqual(turn["steps"]?["detect"], first["steps"]?["detect"], "the steps before the follow-up step are carried over")

        let messages = try XCTUnwrap(jsonBody(StubURLProtocol.seen[1])["messages"]?.arrayValue)
        XCTAssertEqual(messages.compactMap { $0["role"]?.stringValue }, ["system", "user", "assistant", "user"])
        XCTAssertEqual(messages[2]["content"], "大家好。")
        let request = try XCTUnwrap(messages[3]["content"]?.stringValue)
        XCTAssertTrue(request.hasPrefix("Revise your previous reply"), request)
        XCTAssertTrue(request.hasSuffix("Request: more formal"), request)

        _ = t.host.state(session: session) // everything the core did so far has reached the channel
        let states = view.followUpStates
        XCTAssertEqual(states.first, FollowUpState(mode: "revise", placeholder: translate.followUp?.placeholder, available: false))
        XCTAssertTrue(states.contains { $0.pending?.isRunning == true && $0.pending?.instruction == "more formal" })
        XCTAssertEqual(states.last, FollowUpState(mode: "revise", placeholder: translate.followUp?.placeholder, available: true, turnCount: 1))

        t.host.close(session: session)
    }

    /// A thread tool of the user's: the answer goes to the follow-up state, not into a new run.
    func testAskAboutTheResultWithAThreadFollowUp() throws {
        let user = try makeTemporaryDirectory().appendingPathComponent("Tools")
        try write(
            #"{"api":0,"id":"ask","name":"Ask","version":"1","input":["text"],"steps":[{"id":"answer","use":"core/llm","with":{"prompt":"$input.text","maxTokens":64}}],"view":{"use":"core/markdown","with":{"text":"$steps.answer.text"}},"followUp":{"step":"answer","mode":"thread","placeholder":"Ask about it"}}"#,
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
        XCTAssertEqual(ask.followUp?.mode, "thread")
        XCTAssertEqual(ask.followUp?.placeholder, "Ask about it")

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
        XCTAssertEqual(view.followUpStates.last, FollowUpState(mode: "thread", placeholder: "Ask about it", available: true, turnCount: 1))
        XCTAssertTrue(view.followUpStates.contains { $0.pending?.isRunning == true })

        let body = jsonBody(StubURLProtocol.seen[1])
        XCTAssertEqual(body["messages"]?.arrayValue?.compactMap { $0["role"]?.stringValue }, ["system", "user", "assistant", "user"])
        XCTAssertNil(body["max_tokens"], "maxTokens is for the result, not for answers")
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
