/**
 * @toolery/steps-diff — word-level review diff, decisions and rewrite
 * cleanup. Pure ECMAScript 2022: used by steps in JavaScriptCore and by the
 * review view in the browser.
 */
export { steps, diffStep, cleanRewriteStep } from "./steps.ts";
export { computeDiff, classifyChange, sentenceSpans } from "./review.ts";
export { composeText, appliedChanges, isApplied, type Decisions, type PendingPolicy } from "./compose.ts";
export { changeContext, previewRewrite, type ChangeContext } from "./context.ts";
export { cleanRewrite, type CleanResult, type CleanupName } from "./clean.ts";
export { tokenize, isCjkChar, type Token } from "./tokenize.ts";
export { align, type AlignResult, type MatchPairs } from "./myers.ts";
export { TUNING, type Tuning } from "./tuning.ts";
export type { ChangeKind, ChangeType, Decision, DiffResult, DiffSegment, ReviewChange } from "./types.ts";
