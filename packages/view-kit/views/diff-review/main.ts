import { connect } from "@toolery/view-bridge";
import { renderMarkdown } from "../../src/markdown.ts";
import { mountDiffReview } from "./app.ts";

mountDiffReview(document.getElementById("app") ?? document.body, connect(), { renderMarkdown });
