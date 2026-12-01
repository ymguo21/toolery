import { connect } from "@toolery/view-bridge";
import { startMarkdownView } from "./app.ts";

startMarkdownView(document.getElementById("app")!, connect());
