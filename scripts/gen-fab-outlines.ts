import { writeFileSync } from "node:fs";
import { fabOutlinesModule, OUTLINES_FILE } from "./fab-outlines.js";

writeFileSync(OUTLINES_FILE, fabOutlinesModule());
