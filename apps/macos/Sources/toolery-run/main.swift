// toolery-run: runs a tool headless and prints the final pipeline state as
// JSON. See apps/macos/README.md.

import CaptureKit
import Foundation
import TooleryCore

let usage = """
    Usage: toolery-run <tool-id> [input] [options]
           toolery-run --list [options]

    Input (one of; default: text from standard input):
      --text <text>            the text to process
      --text-file <path>       read the text from a UTF-8 file
      --image <path>           an image file; a tool that takes only text gets its
                               recognised text with the image, as a screenshot in the app

    Options:
      --param <name>=<value>   a tool parameter; the value is JSON or a plain string
      --settings <path>        settings file (default: ~/Library/Application Support/Toolery/settings.json)
      --tools <dir>            a folder of more tools, one installable tool folder each,
                               loaded after the bundled ones (default: none)
      --timeout <seconds>      give up after this long (default 300)
      --verbose                print the core's log to standard error
      --list                   list the loaded tools and problems, then exit

    Keys come from TOOLERY_KEY_<PROVIDER> environment variables first, then
    from keys.json next to the settings file (provider id to key, as the app
    saves it).

    Exit status: 0 when the run is done, 1 when it ended in an error or was
    cancelled, 2 for usage or configuration problems.
    """

struct Options {
    var toolId: String?
    var text: String?
    var textFile: String?
    var image: String?
    var params: [String: JSONValue] = [:]
    var settings: URL = SettingsStore.defaultURL
    var tools: URL?
    var timeout: TimeInterval = 300
    var verbose = false
    var list = false
}

func fail(_ message: String, status: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data("toolery-run: \(message)\n".utf8))
    exit(status)
}

func parse(_ arguments: [String]) -> Options {
    var options = Options()
    var iterator = arguments.makeIterator()
    func value(_ flag: String) -> String {
        guard let next = iterator.next() else { fail("\(flag) needs a value\n\n\(usage)") }
        return next
    }
    while let argument = iterator.next() {
        switch argument {
        case "-h", "--help":
            print(usage)
            exit(0)
        case "--text": options.text = value(argument)
        case "--text-file": options.textFile = value(argument)
        case "--image": options.image = value(argument)
        case "--param":
            let pair = value(argument)
            guard let equals = pair.firstIndex(of: "=") else { fail("--param needs name=value, got \"\(pair)\"") }
            let raw = String(pair[pair.index(after: equals)...])
            options.params[String(pair[..<equals])] = (try? JSONValue.parse(raw)) ?? .string(raw)
        case "--settings": options.settings = URL(fileURLWithPath: value(argument))
        case "--tools": options.tools = URL(fileURLWithPath: value(argument), isDirectory: true)
        case "--timeout":
            guard let seconds = TimeInterval(value(argument)), seconds > 0 else { fail("--timeout needs a positive number of seconds") }
            options.timeout = seconds
        case "--verbose": options.verbose = true
        case "--list": options.list = true
        default:
            if argument.hasPrefix("-") { fail("unknown option \(argument)\n\n\(usage)") }
            if options.toolId != nil { fail("only one tool id, got \"\(argument)\" too") }
            options.toolId = argument
        }
    }
    return options
}

let options = parse(Array(CommandLine.arguments.dropFirst()))

let settingsStore = SettingsStore(url: options.settings)
if let problem = settingsStore.problem { fail(problem) }

let logger = StandardErrorLogger(minimum: options.verbose ? .debug : .warn)
let credentials = ChainedCredentialStore([EnvironmentCredentialStore(), FileCredentialStore(settings: options.settings)])

let library: ToolLibrary
do {
    // The same rules as the app: the chosen interface language and the system's languages.
    let host = try CoreHost.bundled(settings: { CoreSettings.make(settingsStore.current(), theme: .light) }, credentials: credentials, logger: logger)
    library = ToolLibrary(host: host, discovery: ToolDiscovery(bundledDirectory: CoreHost.Bundled.toolsDirectory, userDirectory: options.tools))
} catch {
    fail("could not start the core: \(error)")
}
let host = library.host

if options.list {
    for tool in library.tools {
        print("\(tool.id)\t\(tool.displayName)\t\(library.isInstalled(tool) ? "user" : "bundled")\tinput: \(tool.input.joined(separator: ", "))")
    }
    for problem in library.loaded.problems { print("problem\t\(problem.file)\t\(problem.code)\t\(problem.message)") }
    exit(0)
}

guard let toolId = options.toolId else { fail("no tool id\n\n\(usage)") }
guard let tool = library.tools.first(where: { $0.id == toolId }) else {
    fail("no tool \"\(toolId)\"; loaded: \(library.tools.map(\.id).joined(separator: ", "))")
}

let input: PipelineInput
if let path = options.image {
    do {
        let image = try host.images.put(contentsOf: URL(fileURLWithPath: path))
        if tool.input.contains("image") {
            input = .image(image, source: .file)
        } else {
            // What the app does with a screenshot for a text tool: OCR, with the image kept.
            let result = try TextRecognizer.recognize(try Data(contentsOf: URL(fileURLWithPath: path)))
            let ocr = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(result))
            input = .text(result.text, source: .screenshot, ocr: ocr, image: image)
        }
    } catch {
        fail("\(error)")
    }
} else {
    var text: String
    if let given = options.text {
        text = given
    } else if let path = options.textFile {
        guard let read = try? String(contentsOfFile: path, encoding: .utf8) else { fail("could not read \(path) as UTF-8 text") }
        text = read
    } else {
        text = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    }
    if text.hasSuffix("\n"), options.text == nil { text.removeLast() }
    input = .text(text, source: .typed)
}

let state: JSONValue
do {
    state = try host.runHeadless(toolId: toolId, input: input, params: options.params.isEmpty ? nil : options.params, timeout: options.timeout)
} catch {
    fail("\(error)", status: 1)
}
host.shutdown()

let encoder = JSONEncoder()
encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
print(String(decoding: (try? encoder.encode(state)) ?? Data("null".utf8), as: UTF8.self))

let status = state["status"]?.stringValue ?? "unknown"
if status != "done" {
    if let error = state["error"] {
        let code = error["code"]?.stringValue ?? "unknown"
        let message = error["message"]?.stringValue ?? ""
        let step = error["step"]?.stringValue.map { " (step \($0))" } ?? ""
        FileHandle.standardError.write(Data("toolery-run: \(status): \(code)\(step): \(message)\n".utf8))
        if code == "not_configured" && settingsStore.current().ai.providers.isEmpty {
            FileHandle.standardError.write(Data("""
                toolery-run: \(options.settings.path) sets up no AI provider. Add one in the app's main window, or write the file, for example:
                {
                  "ai": {
                    "providers": [
                      { "id": "ai-1a2b3c4d", "name": "OpenAI", "kind": "openai-compatible", "baseUrl": "https://api.openai.com/v1", "model": "gpt-6-luna" }
                    ]
                  }
                }
                and put the key in TOOLERY_KEY_AI_1A2B3C4D or in keys.json next to the settings file.

                """.utf8))
        }
    }
    exit(1)
}
