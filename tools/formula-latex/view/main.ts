import { connect } from "@toolery/view-bridge";
import { startLatexPreviewView } from "./app.ts";

startLatexPreviewView(document.getElementById("app")!, connect());
