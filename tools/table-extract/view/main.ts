import { connect } from "@toolery/view-bridge";
import { startTableView } from "./app.ts";

startTableView(document.getElementById("app")!, connect());
