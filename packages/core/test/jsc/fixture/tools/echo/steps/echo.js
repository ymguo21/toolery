// What esbuild emits for a step file with `format: "cjs"` and the protocol package external.
"use strict";
var protocol = require("@toolery/protocol");
exports.default = protocol.defineStep({
  name: "echo",
  run(input) {
    if (input.text === "") throw new protocol.TooleryError({ code: "unsupported_input", message: "echo needs text" });
    return { text: input.text.toUpperCase() };
  },
});
