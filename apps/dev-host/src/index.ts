/**
 * @toolery/dev-host — the development host as a library, for tests of
 * tools and as the reference HostBridge implementation.
 */

export { DevHost, CORE_STEPS, nodeTimers } from "./host.ts";
export type { AiRecord, DevHostOptions, HostEvent, PageActions, StartedRun } from "./host.ts";
export { DevServer, buildPage, parseOcr } from "./server.ts";
export type { DevServerOptions, PageEvent } from "./server.ts";
export { BufferedChannel } from "./channel.ts";
export { RecordingChannel, RecordingPage } from "./testing.ts";
export { createNodeTransport, credentialHeader, originOf, shortenBody, CREDENTIAL_HEADERS } from "./transport.ts";
export type { HttpRecord, NodeTransportOptions } from "./transport.ts";
export { CredentialStore, envVarFor } from "./credentials.ts";
export { SettingsStore, defaultSettings, settingsProblems } from "./settings.ts";
export type { DevSettings } from "./settings.ts";
export { MemoryImageStore, imageSize } from "./images.ts";
export { FolderRegistry, HIDDEN_GLOBALS, evaluateStepSource } from "./folders.ts";
export { ToolLoader } from "./discovery.ts";
export type { Discovery, LoadProblem, ToolEntry, ToolSource } from "./discovery.ts";
export * from "./fake-ai.ts";
export { LogBook, redact, REDACTED } from "./log.ts";
export type { LogEntry, LogLevel } from "./log.ts";
export { devPaths, findRepoRoot } from "./paths.ts";
export type { DevPaths } from "./paths.ts";
