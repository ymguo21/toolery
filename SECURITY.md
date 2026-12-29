# Security

## Reporting a vulnerability

Please report vulnerabilities privately to Yaming GUO (<ymguo21@gmail.com>) rather than in a public issue. Include what you found, how to reproduce it, and which version or commit you tested. We will confirm receipt, keep you informed while we work on a fix, and credit you when it is published unless you prefer otherwise.

## Trust model

Toolery runs tools written by other people on text and screenshots from your screen, and sends AI requests with your API keys. This section says what a tool can and cannot do in the macOS app, and how each limit is enforced.

### What a tool can do

- **See the input you give it**: the selected text, the text you type into the panel, or the screenshot you take (for a text tool, also the text recognised in it), and the name of the app the text came from. For a tool that offers follow-ups, also what you type into the field below its result. A tool never reads the screen or the selection on its own; the app reads them when you invoke the tool.
- **Call the AI provider you configured for it**, with any content and as often as its steps ask, at your provider's cost. A tool does not choose the provider or the model; you do, per tool.
- **Read the files in its own folder**, such as its prompts.
- **Show a view**: a web page in the panel.
- **Ask for the actions its manifest declares**, and no others: copy text to the clipboard, replace the selected text or insert text after it in the app you took it from, open a web address (the app shows the address and opens it only if you agree), read text aloud with a voice installed on your Mac, close the panel. The install dialog lists the declared actions.

### What a tool cannot do, and how that is enforced

- **No network.** Step code runs in JavaScriptCore with nothing but the ECMAScript standard library and the step API: there is no `fetch`, `XMLHttpRequest` or socket. Its only way out is `context.host.ai`, whose requests the app sends only to the provider configured for the tool. Views are served by the app under an origin of their own (one per core view and one per tool, never shared), with a Content-Security-Policy that allows loading only the view's own files (`default-src 'none'`, `connect-src 'none'`, no inline script), and a content rule list that blocks `http`, `https`, `ws`, `wss` and `ftp` requests from the web view. Links do not navigate the panel; they go through the `open-url` action. `toolery build` also refuses a view whose files contain a network address.
- **No files outside its folder.** Steps read files only through `readText`, which the runtime limits to relative paths inside the tool folder and the app resolves again with symbolic links followed, refusing anything outside. A view is served from the folder that contains its page, with the same confinement. There is no other file API.
- **No access to your keys.** API keys never enter JavaScript: they are not in the settings the core sees, and the app attaches them to a request only after the request has left JavaScript. Before attaching a key, the app checks that the request URL has the same origin as the base URL of the provider it belongs to. That check runs in a separate JavaScript context that has loaded only the core's own script and never any tool code, so a tool cannot influence the answer. Redirects are not followed, so a key cannot be forwarded elsewhere.
- **No actions it did not declare.** The runtime refuses any action the manifest does not list, with `permission_denied`, before the app sees the request.

Bundled tools are ordinary tools: they are loaded the same way and have the same limits.

### Limits of this model

- **All tools' steps share one JavaScript context in the app.** A malicious tool's step can change JavaScript built-ins and global state that the core and the other tools use. It could then observe or alter what other tools process, including their input, or block the core with an endless loop so that no tool runs until the app restarts. It still cannot reach the network, files or keys. Not yet: a separate context per installed tool.
- **`open-url` can carry data.** A tool allowed to open links could put text it has seen into a web address. The app shows the full address before opening it; read it before agreeing.
- **Write-back writes what the view sends.** A tool allowed to `replace-selection` replaces your selection with the text its view passes, which may differ from what it showed.
- **AI requests carry whatever the tool puts in them**, to your provider, on your account.
- **The development host is not a sandbox.** It evaluates step scripts in Node's `vm` module, which does not isolate code: a step can reach Node's APIs, the file system, the network and the keys the development host stores. Run only tools you trust there.

Installing a tool means trusting its author about as much as installing a browser extension with narrow permissions. Prefer tools whose source you can read, check the actions the install dialog lists, and be wary of a tool that asks for `replace-selection` or `open-url` without needing them.
