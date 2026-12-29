# Toolery for macOS

The macOS app: a menu bar app that runs Toolery's tools on the selected text or a
screenshot, plus a command-line runner. It is one SwiftPM package. The portable
core (`packages/core`) runs inside it in JavaScriptCore; views run in WKWebView.

## Targets

| Target | What it is |
|---|---|
| `TooleryCore` (library) | Runs `core.js` in JavaScriptCore and implements the native side of the core's boundary: provider transport, credentials, tool folders and discovery, installing tools, images, settings. No AppKit. |
| `toolery-run` (executable) | Runs one tool headless and prints the final pipeline state as JSON. |
| `AppContracts` | The protocols between the shell and the services (`SelectionService`, `CaptureService`, `SpeechService`, `ToolSettings`, `ProviderChecker`, `HotkeyCenter`), `DisplaySettings` (palette, text size, revision marks; kept in `UserDefaults`), `Zones` (the colours of the interface in each palette, and the material of the frame), `KeyCombo` (the follow-up undo shortcut), and `ToolBadge`, the symbol drawn for a tool. |
| `SelectionKit` | Reads the selected text of other apps and writes back (Accessibility, the Copy menu item, ⌘C; AX write or paste). |
| `CaptureKit` | Region screenshots (the system's `screencapture`) and OCR (Vision). |
| `HostServices` | SelectionKit and CaptureKit behind the AppContracts protocols, and reading aloud (`SystemSpeechService`). |
| `SettingsUI` | The main window (Tools, AI Provider, Settings), the setup guide (move to Applications, permissions, provider, hotkey), the tool list, global hotkeys and the follow-up undo shortcut, installing and removing tools, Open at login. |
| `AppShell` | Menu bar item, the panel with the tool list, the result view (native toolbar over a WKWebView, and the follow-up bar below it for tools that have one), the `toolery-view:` scheme, the actions views ask for, and fake services. Knows the other parts only through AppContracts. |
| `TooleryApp` (executable) | Plugs the real services into the shell. |

Tests: `TooleryCoreTests`, `SettingsUITests`, `AppShellTests` (XCTest);
`SelectionKitTests`, `CaptureKitTests`, `HostServicesTests` (Swift Testing);
`UISnapshotTests`, which draws the interface for design reviews and checks nothing
(see [UI snapshots](#ui-snapshots)).

## Build, test, run

Needs Xcode's Swift toolchain, Node 22.18 or later and the repository's `node_modules`.

```sh
cd apps/macos
./scripts/bundle-resources.sh                    # core.js, bundled tools, core views → package resources
swift build
TOOLERY_TEST_TMP=/tmp/toolery-tests swift test
./scripts/build-app.sh                           # build/Toolery.app (debug; pass "release" for a release build)
open build/Toolery.app
./scripts/make-dmg.sh                            # build/Toolery.dmg: drag-to-Applications disk image (needs uv)
```

- `bundle-resources.sh` writes the generated resources, which are not checked in.
  Run it again after changing anything under `packages/` or `tools/`:
  - `Sources/TooleryCore/Resources/Core/`: `core.js`, `core.json` (`packages/core/scripts/build.ts`);
  - `Sources/TooleryCore/Resources/Tools/<id>/`: each folder of `tools/` as `toolery build` writes it
    (`tool.json`, `prompts/`, `steps/*.js`, `view/`);
  - `Sources/AppShell/Resources/Views/<name>/`: the core views `markdown` and `diff-review`
    (`packages/view-kit/scripts/build.ts`).
- Tests never use the network or a real key: provider traffic goes to a `URLProtocol` stub
  (`Tests/TooleryCoreTests/Support.swift`) or to a small HTTP server bound to 127.0.0.1
  (`LoopbackTests.swift`). `TOOLERY_TEST_TMP` names the folder for temporary files (the
  system's temporary folder otherwise). One test runs the built `toolery-run` from
  `.build/debug/` and is skipped when it has not been built.
- `build-app.sh` signs the app with `TOOLERY_CODESIGN_IDENTITY` (a code signing identity
  in your keychain, or in `TOOLERY_CODESIGN_KEYCHAIN` when set). macOS ties the
  Accessibility and Screen Recording permissions to that identity, so they survive
  rebuilds. Without it the app is signed ad hoc and the permissions must be granted
  again after every build. An optional second argument writes the app elsewhere.
- **Working on the interface:** `TOOLERY_FAKE=1 build/Toolery.app/Contents/MacOS/TooleryApp`
  runs the shell with fake services: a fixed selection (`TOOLERY_FAKE_SELECTION`, empty
  for none), a generated test image instead of a screenshot, hotkeys as items of a
  "Toolery Debug" menu bar menu, and provider checks that always pass. No permission is
  needed. The main window is the real one; set `TOOLERY_SETTINGS=/tmp/…/settings.json`
  to keep it away from your own settings (installed tools then go to `Tools` next to that file).
- A debug build prints "Inspection is enabled by default …" from JavaScriptCore to
  standard error; it is the system's notice for debuggable processes.

### UI snapshots

`UISnapshotTests` draws the interface to PNG files: the panel (the tool list for a
selection, typed text and a screenshot; a result panel for each scene in
`Tests/UISnapshotTests/Fixtures.swift`) and the windows (the main window's pages, the
setup guide's steps, the drag helper), in light and dark appearance, in Chinese and
English. The windows are real ones on the screen, in front of a backdrop the test draws,
captured with ScreenCaptureKit, so the material of the frame looks as it does in use. Only the
backdrop and the windows under test are captured.

```sh
TOOLERY_UI_SNAPSHOTS=/tmp/toolery-snapshots caffeinate -du swift test --filter UISnapshotTests
```

- It is skipped without `TOOLERY_UI_SNAPSHOTS`, and when the app that runs it (your
  terminal) may not record the screen: allow it under System Settings → Privacy &
  Security → Screen & System Audio Recording.
- `TOOLERY_UI_SNAPSHOTS_LOCALES=en` draws one language (default: `zh-Hans,en`), and
  `TOOLERY_UI_SNAPSHOTS_PALETTES=neutral,paper,slate` more palettes than the default one.
- Its windows come to the front for a few minutes. `caffeinate -du` keeps the display
  on: once it sleeps or the screen locks, ScreenCaptureKit has nothing to capture. The
  main window and the setup guide are drawn inactive, because macOS does not let a test
  process become the active app. The panel looks as in use.
- The result panels get recorded snapshots instead of running a tool:
  `Fixtures.swift` holds them, and `FixturesEnglish.swift` the same scenes in English.

## `toolery-run`

```sh
.build/debug/toolery-run --list
.build/debug/toolery-run translate --text "Hello, world"
.build/debug/toolery-run grammar-review --text-file draft.txt --param strength=fluency
.build/debug/toolery-run formula-latex --image formula.png
echo "some text" | .build/debug/toolery-run translate --param target='"en"'
.build/debug/toolery-run my-tool --tools ~/my-tools --text "…"
```

- `--settings <file>` (default `~/Library/Application Support/Toolery/settings.json`).
  A missing file means no provider: runs then end with `not_configured`.
- `--tools <dir>` loads every tool folder in `<dir>` after the bundled tools, exactly
  as the app loads installed tools. Without it only the bundled tools are loaded.
- Keys come from `TOOLERY_KEY_<PROVIDER ID>` (upper case, every character other than
  A–Z and 0–9 replaced by `_`), then from `keys.json` next to the settings file.
- A tool that takes only text gets an image's recognised text together with the image,
  as a screenshot in the app does.
- `--verbose` prints the core's log; `--timeout <seconds>` (default 300).
- Exit status: 0 when the run is done; 1 when it ended in an error (including
  `not_configured`) or was cancelled, with the error code and message on standard
  error; 2 for usage problems, an unknown tool or a broken settings file.

## Tools

Bundled tools and the user's tools are found by one `ToolDiscovery` and loaded the same
way (`ToolLibrary`):

```
<TooleryCore resources>/Tools/<id>/tool.json          bundled, folder handle "bundled/<id>"
~/Library/Application Support/Toolery/Tools/<id>/     installed by the user, handle "user/<id>"
```

The bundled tools are listed first. Removing a bundled tool records it under the user's `Tools` folder so it is skipped without modifying the app bundle, freeing its id for an installed tool; removed bundled tools can be restored from the Tools page. A tool's `./` steps and prompts are read through `readText`
from its own folder, whichever folder that is.

**Install Tool…** (the + under the list on the Tools page) asks for a folder that
contains `tool.json`, lets the core validate it (loading it after all current tools,
then loading the current tools again, so nothing is kept) and checks that every `./`
file the manifest names (`ToolSummary.files`: its steps and its view page) is in the
folder. It shows the problem (a broken manifest, an id that is taken, a missing file,
as in a tool's source folder before `toolery build`) or a confirmation with the name,
version, description, input kinds and the actions it may ask for, then copies the
folder to `Tools/<id>` and reloads the tools: the new tool appears in the main window,
the panel and the hotkeys at once. An installed tool can be shown in Finder or removed
(−), which deletes its folder and reloads.

A tool's symbol in the panel, the panel's toolbar and the main window is `ToolBadge`
(`Sources/AppContracts/ToolBadge.swift`), made from the manifest's `icon`:
`wrench.and.screwdriver` when the tool has no `icon` or names a symbol the system does
not have. It also reads the icon's color, which this interface does not draw.

## How it looks

[DESIGN.md](../../DESIGN.md) has the design system. Three things in the code to know:

- Colours come from `Zones`, made from the palette in `DisplaySettings`. The shell passes
  it to the panel, the tool list and the result (`TooleryShell.applyZones`); the main window
  and the setup guide read it from `SettingsModel`; a page gets the palette's name from the
  core. The CSS has the same values, and `packages/view-kit/test/node/palettes.test.ts`
  compares the two.
- Only `FrameMaterial` is translucent: behind the panel's bars, and behind the title bar and
  sidebar of a window. Everything the user reads lies on an opaque colour over it.
- The forms are the system's controls in `WellSection` and `WellRow` (`SettingsUI/Wells.swift`).

## Reading aloud

The `speak` action reads text with `AVSpeechSynthesizer` and the voices installed on the
Mac (`SystemSpeechService` in HostServices); nothing is downloaded and nothing leaves the
Mac. It answers as soon as reading starts, a new request replaces the one being read, and
empty text stops it. The shell also stops it when the panel closes or another session
starts, and ignores a request that arrives after that.

`VoiceChoice` picks the voice. The language is the request's tag, or the one
`NLLanguageRecognizer` finds; a text of fewer than 20 letters says too little for that and
goes by its script (Chinese, Japanese, Korean, else English). Then the voices of exactly
that language and region come before those of the same language, and among them premium
before enhanced before default quality; the system's own voice for the language wins among
equals, and novelty voices are never used. The user installs better voices under
Accessibility in System Settings.

## The follow-up bar

A tool whose manifest has `followUp` (`ToolSummary.followUp`) gets an input bar at the
bottom of its result panel, below the page (`FollowUpBar` in `Sources/AppShell`); other
tools look as before. The user types a question or asks for a change; the tool decides
which, per message. The field is disabled until a run of the panel has ended `done`
(`followUpChanged` reports `available`), and shows the tool's placeholder or the app's
("Ask, or describe a change…"). Return sends the trimmed text with `CoreHost.followUp`;
the field is cleared when the core accepts it and keeps the text (the refusal is logged)
when it does not. Nothing is sent while an input method is composing. The button at the
right end sends, or stops the running message (`CoreHost.cancel`) while one runs. Left of
it, an undo button (`arrow.uturn.backward`) shows while `undoable` is above 0 and calls
`CoreHost.followUpUndo`; it is disabled while a message runs, and has no keyboard
shortcut (⌘Z belongs to the text field and to the review's own undo). Tab moves the
keyboard into the field when it is not in the page or another text field; Escape still
closes the panel, and shortcuts without Command are ignored while typing in the field, as
in any text field. The first follow-up of a panel pins it, as the pin button does, so that
clicking into another app keeps the conversation; closing the panel unpins it as before.
The page shows the result and the conversation: answers below it, and a new version (a
revision, or an earlier one after undo) in place of the old. Every bundled tool has the
bar.

## How the Swift side maps to the boundary

The boundary between Swift and JavaScript is defined in `packages/core/src/native.ts`
and explained in `packages/core/README.md`; the JSON shapes are in
`packages/protocol/src`. `Sources/TooleryCore/Models.swift` mirrors the shapes Swift
reads; everything else stays `JSONValue`.

| Boundary | Swift |
|---|---|
| `NativeHost` | `CoreHost.makeNative`: one block per member, each holding the host weakly |
| `settings()` | `Configuration.settings`: `CoreSettings.make(AppSettings, theme:)` |
| `httpSend` / `httpCancel` | `CoreHost.httpSend` → `OriginChecker` → `ProviderTransport` |
| `readText` | `ToolFolders.readText` on a work queue |
| `imageData` | `ImageStore` (ImageIO) on a work queue |
| `performAction` | `ActionPerformer` (the shell's, on the main thread) |
| `postToView`, `viewResized`, `viewCommandsChanged`, `followUpChanged` | the session's `ViewChannel` (`followUpChanged` as `FollowUpState`) |
| `runEnded`, `reportError` | `CoreEventHandler`; `runHeadless` waits on `runEnded` |
| `providerChecked` | the completion of `CoreHost.checkProvider` |
| `evaluateScript` | `JSContext.current().evaluateScript`, so step errors carry `toolery-step://<folder>/<path>:<line>` |
| `loadTools` | `CoreHost.loadTools`, `CoreHost.tryTools` (validate one more without keeping it); `ToolLibrary` drives both |
| `start`, `cancel`, `close`, `rerun`, `command`, `followUp`, `followUpUndo`, `viewMessage`, `setNativeToolbar`, `setAppearance`, `sessionState` | methods of the same names on `CoreHost` (`state(session:)` for `sessionState`) |
| `checkProvider` | `CoreHost.checkProvider(_:completion:)` |
| `dispose` | `CoreHost.shutdown()` |

## Thread model

- One serial queue, the core queue inside `CoreHost`, owns the `JSContext`. Every call
  into JavaScript runs on it, and the native blocks the core calls run on it too.
- `CoreHost`'s public methods may be called from any thread; they run synchronously on
  the core queue (inline when already on it). `viewMessage` is asynchronous: it comes
  from WKWebView's message handler on the main thread, which must never wait for the core.
- Native blocks return at once and never call back into the core before returning.
  Answers from elsewhere (URLSession's delegate queue, the work queue for files and
  images, actions, timers) hop back to the core queue asynchronously and first check
  that their id is still live (`liveRequests`, `liveCalls`, `timers`, touched only on
  the core queue), so nothing reaches JavaScript after a cancel.
- Timers are cancellable `DispatchWorkItem`s on the core queue; a delay of 0 still fires
  after `startTimer` returned.
- `ViewChannel`, `CoreEventHandler` and `CoreLogger` are called on the core queue and
  must return quickly; the shell's implementations hop to the main thread.
- The shell, the main window and `ToolLibrary` are used on the main thread.
- `ProviderTransport` is URLSession's delegate and is retained by it until
  `CoreHost.shutdown()` invalidates the session.

## Settings and keys

`~/Library/Application Support/Toolery/settings.json` is `AppSettings`, written by the
main window (missing fields take their defaults):

```json
{
  "ai": {
    "providers": [
      { "id": "ai-1a2b3c4d", "name": "OpenAI", "kind": "openai-compatible", "baseUrl": "https://api.openai.com/v1", "model": "gpt-6-luna" },
      { "id": "ai-5e6f7a8b", "name": "Claude", "kind": "anthropic", "baseUrl": "https://api.anthropic.com", "model": "claude-haiku-5-5" }
    ]
  },
  "locale": "auto",
  "toolParams": { "translate": { "primaryLanguage": "zh-Hans" } },
  "toolProviders": { "grammar-review": "ai-5e6f7a8b" }
}
```

- `ai.providers` is exactly the list on the AI Provider page. `kind` is
  `openai-compatible`, `anthropic` or `gemini`; `name` is for display; `headers`,
  `temperature` and `maxTokens` are kept when present but not edited by the window.
  New ids are `ai-` and 8 hex digits.
- `toolProviders[toolId]` is a tool's provider; a tool without one, or naming a provider
  that no longer exists, uses the first provider. Removing a provider drops the choices of it.
- `toolParams[toolId]` holds only the values that differ from the manifest's defaults.
- `locale` is the interface language: `"auto"` (follow the system), `"zh-Hans"` or `"en"`.
- The core gets `HostSettings` from `CoreSettings.make`: the file's providers, tool
  parameters and choices, the interface language as `locale`, `languages` from the
  system's first preferred language (Chinese → `zh-Hans` then `en`, otherwise `en` then
  `zh-Hans`), and `theme` from the system appearance. The file has no languages and no theme.
- The file is read again whenever its modification date changes, so edits apply to the
  next run. A broken file is reported in the main window and replaced on the next save.

Keys live in `keys.json` next to the settings file, a JSON object of provider id to key,
written with permissions 0600 and read on every request. `TOOLERY_KEY_<PROVIDER ID>`
environment variables take precedence. The main window only ever asks whether a key exists.

The tool list (order, enabled) is in `UserDefaults` under `tools`; hotkeys are kept by
KeyboardShortcuts (`KeyboardShortcuts_panel`, `…_tool-<id>`, `…_shot-<id>`); each tool's
result panel size under `panelSize.<id>`.

## Security-relevant behaviour

- **Credentials never enter JavaScript.** The settings the core reads contain no keys; the
  transport attaches the key only when it sends a request.
- **Same-origin check before attaching a key.** The request URL must have the origin of the
  provider's base URL under the gateway's rule. `OriginChecker` asks
  `tooleryCore.sameOrigin` in a separate `JSVirtualMachine` that loads only `core.js` (tool
  code shares the main context and could tamper with built-ins), then checks with
  `URLComponents` that scheme, host and port agree and that there is no user info.
  Credential-like headers from the request are removed, redirects are not followed, a
  missing key fails with `not_configured`.
- **Views have no network.** Every page is served by the `toolery-view:` scheme handler
  with a `Content-Security-Policy` header (`default-src 'none'`, scripts, styles, fonts and
  images only from the page's own origin, `connect-src 'none'`), and a WebKit content rule
  list blocks every http(s), ws(s) and ftp load. Website data is not persisted. Navigation
  is limited to the page's own origin, and links never navigate the panel; `open-url`
  shows the address and asks first.
- **One origin per view.** A core view is `toolery-view://core.<name>/`, a tool's own view
  `toolery-view://tool.<id>/`, served from the folder that contains its page. Names and ids
  contain no dot, so no tool can share an origin with a core view or with another tool.
- **Path confinement.** `readText` and the scheme handler refuse absolute paths, `..`
  segments and anything that leaves the folder once symbolic links are resolved; a tool
  whose view folder resolves outside the tool's folder gets no view.

## Known limitations

- All tools, bundled or installed, run in the core's one `JSContext`. A tool's steps can
  tamper with built-ins, affect other tools or block the core queue with an endless
  loop. Credentials stay safe (they never enter JavaScript, and the origin check runs in
  Swift and a separate context).
- An installed tool is replaced by removing it and installing it again; there is no update.
- The settings file is reloaded by modification date; two edits within the file
  system's timestamp resolution may be read as one.
- Requires macOS 26 on Apple silicon; tested on the current macOS only.
