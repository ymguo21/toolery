# @toolery/view-bridge

The view side of the view protocol: what a view page calls to receive snapshots and send requests. Every view, core or tool, uses it.

```ts
import { connect } from "@toolery/view-bridge";

const view = connect();
view.subscribe((snapshot) => render(snapshot));
```

## Public API

- `connect(transport?) → TooleryView`: attaches the page to its host and sends `ready`. Call it once per page. The returned object (`TooleryView` in `@toolery/protocol`) has `snapshot`, `subscribe`, `emit`, `act`, `rerun`, `cancel`, `followUp`, `setCommands`, `onCommand`, `imageUrl`, `resize` and `autoResize`; [docs/views.md](../../docs/views.md#the-bridge-tooleryview-bridge) describes each.
- `detectTransport() → ViewTransport`: the transport `connect` uses by default.
- `ViewTransport`: `{ send(message), listen(receiver) }`, for tests and other hosts.
- `FRAME_CHANNEL`: the marker of messages in the iframe transport.

## Transports

`detectTransport` picks one:

- **WKWebView** (the app): messages go to `window.webkit.messageHandlers.toolery.postMessage(message)`; the host delivers messages by calling `window.__tooleryReceive(message)` with an object or JSON text.
- **iframe** (the development host): messages go to the parent with `postMessage({ channel: "toolery-view", message }, "*")`; messages from the parent arrive as `message` events with the same shape. Events from any other window are ignored.

Without either it throws. Tests pass their own transport; `@toolery/view-kit/testing` has a ready-made harness.

## Design notes

- Each request (`emit`, `act`, `imageUrl`) gets an id and a promise; the runtime answers every request exactly once, also when it is malformed, so promises always settle.
- `setCommands` sends only when the declared list changed, and sends a copy, so later changes to the caller's objects cannot leak into it.
- `autoResize` measures the element it is given, by default `document.body` with its margins, and reports only changes.
