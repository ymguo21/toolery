import { connect } from "@toolery/view-bridge";
import { startTranslateView } from "./app.ts";

startTranslateView(document.getElementById("app")!, connect());
