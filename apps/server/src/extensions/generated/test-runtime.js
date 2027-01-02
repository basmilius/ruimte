// @bun
// Generated from apps/server/src/extensions/test-runtime.ts by apps/server/scripts/generate-extension-runtimes.ts. Do not edit.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true
    });
};

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/classic/iso.js
var exports_iso = {};
__export(exports_iso, {
  ZodISODate: () => ZodISODate,
  ZodISODateTime: () => ZodISODateTime,
  ZodISODuration: () => ZodISODuration,
  ZodISOTime: () => ZodISOTime,
  date: () => date2,
  datetime: () => datetime2,
  duration: () => duration2,
  time: () => time2
});

// apps/server/src/extensions/test-runtime.ts
var {plugin } = globalThis.Bun;
import { afterAll, afterEach } from "bun:test";
import { readFileSync as readFileSync3 } from "fs";
import { join as join7 } from "path";

// packages/contracts/src/base64.ts
var CHUNK = 32768;
function base64Of(bytes) {
  const { toBase64 } = bytes;
  if (typeof toBase64 === "function") {
    return toBase64.call(bytes);
  }
  let binary = "";
  for (let at = 0;at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return btoa(binary);
}
function bytesOfBase64(base64) {
  const { fromBase64 } = Uint8Array;
  if (typeof fromBase64 === "function") {
    return fromBase64.call(Uint8Array, base64);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0;i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// packages/contracts/src/extension-project-calls.ts
var EXTENSION_PROJECT_CALLS = {
  "files.readText": "files.read",
  "files.readBytes": "files.read",
  "files.write": "files.write",
  "files.writeBytes": "files.write",
  "files.list": "files.read",
  "files.find": "files.read",
  "files.search": "files.read",
  "files.createFolder": "files.write",
  "files.rename": "files.write",
  "files.remove": "files.write",
  "files.watch": "files.read",
  "git.status": "git.read",
  "git.repositories": "git.read",
  "git.diff": "git.read",
  "git.log": "git.read",
  "git.refs": "git.read",
  "git.tags": "git.read",
  "git.blob": "git.read",
  "git.compare": "git.read",
  "git.stage": "git.write",
  "git.unstage": "git.write",
  "git.commit": "git.write",
  "git.createBranch": "git.write",
  "git.fetch": "git.write",
  "worktrees.list": "worktrees.read",
  "worktrees.diff": "worktrees.read",
  "worktrees.create": "worktrees.write",
  "canvas.nodes": "context.read",
  "canvas.texts": "context.read",
  "canvas.ownNodes": null,
  "canvas.createNote": "canvas.write",
  "canvas.createFile": "canvas.write",
  "canvas.createBrowser": "canvas.write",
  "canvas.createNode": "canvas.write",
  "canvas.update": "canvas.write",
  "canvas.writeNote": "canvas.write",
  "canvas.arrange": "canvas.write",
  "canvas.group": "canvas.write",
  "canvas.link": "canvas.write",
  "canvas.unlink": "canvas.write",
  "canvas.createText": "canvas.write",
  "canvas.updateText": "canvas.write",
  "canvas.duplicate": "canvas.write",
  "canvas.moveToView": "canvas.write",
  "views.list": "context.read",
  "views.create": "views.write",
  "views.rename": "views.write",
  "views.duplicate": "views.write",
  "views.setIcon": "views.write",
  "drawings.read": "context.read",
  "drawings.edit": "canvas.write",
  "diagrams.read": "context.read",
  "diagrams.write": "canvas.write",
  "chats.list": "chats.read",
  "chats.read": "chats.read",
  "chats.send": "chats.send",
  "chats.inspect": "chats.read",
  "chats.search": "chats.read",
  "chats.turnDiff": "chats.read",
  "chats.stop": "chats.control",
  "chats.unqueue": "chats.control",
  "chats.configure": "chats.control",
  "chats.compact": "chats.control",
  "chats.fork": "chats.control",
  "chats.summarize": "chats.control",
  "plans.list": "chats.read",
  "plans.read": "chats.read",
  "agents.list": "agents.status",
  "agents.run": "agents.run",
  "agents.start": "agents.start",
  "launches.list": "launches.read",
  "launches.read": "launches.read",
  "launches.start": "launches.run",
  "launches.restart": "launches.run",
  "launches.stop": "launches.run",
  "launches.create": "launches.write",
  "launches.edit": "launches.write",
  "routines.list": "routines.read",
  "routines.run": "routines.run",
  "routines.pause": "routines.run",
  "routines.resume": "routines.run",
  "routines.create": "routines.write",
  "routines.edit": "routines.write",
  "artifacts.list": "artifacts.read",
  "artifacts.read": "artifacts.read",
  "artifacts.publish": "artifacts.write",
  "terminals.read": "terminals.read",
  "terminals.open": "terminals.control",
  "terminals.write": "terminals.control",
  "terminals.stop": "terminals.control",
  "terminals.close": "terminals.control",
  "processes.list": "processes.read",
  "processes.alerts": "processes.read",
  "usage.summary": "usage.read",
  "usage.limits": "usage.read",
  "providers.list": null,
  "browser.inspect": "browser.read",
  "browser.navigate": "browser.control",
  "browser.back": "browser.control",
  "browser.forward": "browser.control",
  "browser.reload": "browser.control",
  "browser.stop": "browser.control",
  "browser.screenshot": "browser.read",
  "devices.list": "devices.read",
  "devices.inspect": "devices.read",
  "devices.screenshot": "devices.read",
  "devices.record": "devices.read",
  "devices.start": "devices.control",
  "devices.tap": "devices.control",
  "devices.swipe": "devices.control",
  "devices.button": "devices.control",
  "devices.type": "devices.control",
  "devices.set": "devices.control",
  "devices.open": "devices.control",
  "devices.permission": "devices.control",
  "devices.push": "devices.control",
  "devices.biometric": "devices.control",
  "devices.setClipboard": "devices.control",
  "devices.install": "devices.control",
  "devices.media": "devices.control",
  "devices.launch": "devices.control",
  "devices.terminate": "devices.control",
  "database.connections": "database.read",
  "database.tables": "database.read",
  "database.describe": "database.read",
  "database.query": "database.read",
  "language.diagnostics": "language.read",
  "language.problems": "language.read",
  "language.hover": "language.read",
  "language.definition": "language.read",
  "language.references": "language.read",
  "language.symbols": "language.read",
  "context.read": "context.read"
};
var EXTENSION_PROJECT_CALL_NAMES = Object.keys(EXTENSION_PROJECT_CALLS);
var EXTENSION_SERVER_PROJECT_CALLS = {
  "agents.stream": "agents.run",
  "notifications.send": "notifications.send",
  "problems.report": "problemSources.provide",
  "problems.clear": "problemSources.provide"
};
function isExtensionProjectCall(name) {
  return Object.hasOwn(EXTENSION_PROJECT_CALLS, name);
}
function extensionProjectAreas(names = EXTENSION_PROJECT_CALL_NAMES) {
  const areas = new Map;
  for (const name of names) {
    const [area, call] = name.split(".");
    areas.set(area, [...areas.get(area) ?? [], call]);
  }
  return areas;
}
var EXTENSION_PROJECT_EVENTS = {
  "node.added": { client: null, server: "context.read" },
  "node.changed": { client: null, server: "context.read" },
  "node.removed": { client: null, server: "context.read" },
  "view.added": { client: null, server: "context.read" },
  "view.changed": { client: null, server: "context.read" },
  "view.removed": { client: null, server: "context.read" },
  "agent.status": { client: "agents.status", server: "agents.status" },
  "terminal.exited": { client: "terminals.control", server: "terminals.control" },
  "chat.turnFinished": { client: "chats.read", server: "chats.read" },
  "chat.event": { client: "chats.read", server: "chats.read" },
  "launch.status": { client: "launches.read", server: "launches.read" },
  "routine.finished": { client: "routines.read", server: "routines.read" },
  "artifact.published": { client: "artifacts.read", server: "artifacts.read" },
  "git.changed": { client: "git.read", server: "git.read" },
  "project.opened": { client: null, server: "projects.read" },
  "project.closed": { client: null, server: "projects.read" }
};
function isExtensionProjectEvent(name) {
  return Object.hasOwn(EXTENSION_PROJECT_EVENTS, name);
}
var NOTHING = [];
var onLaunch = (launch) => ({ launch });
var onRoutine = (routine) => ({ routine });
var onNode = (node) => ({ node });
function published(files) {
  if (!Array.isArray(files)) {
    return files;
  }
  return files.map((file) => {
    if (!plainObject(file) || !isBytes(file.bytes)) {
      return file;
    }
    const { bytes, ...rest } = file;
    return { ...rest, base64: base64Of(bytes) };
  });
}
var inFile = (path) => ({ path });
var atPlace = (path, at) => ({ path, at });
var CALL_ACTIONS = {
  "worktrees.list": { action: "worktree.list", input: () => ({}) },
  "worktrees.diff": { action: "worktree.diff", input: (worktree) => worktree },
  "chats.inspect": { action: "chat.inspect", input: (chat) => ({ chat }) },
  "launches.list": { action: "launch.list", input: () => ({}), answer: "launches" },
  "launches.read": { action: "launch.read", input: (launch, options) => ({ ...options, launch }), answer: "text" },
  "launches.start": { action: "launch.start", input: onLaunch, answer: NOTHING },
  "launches.restart": { action: "launch.restart", input: onLaunch, answer: NOTHING },
  "launches.stop": { action: "launch.stop", input: onLaunch, answer: NOTHING },
  "launches.create": { action: "launch.create", input: (launch) => launch, answer: ["id"] },
  "launches.edit": { action: "launch.edit", input: (launch, change) => ({ ...change, launch }), answer: NOTHING },
  "routines.list": { action: "routine.list", input: () => ({}), answer: "routines" },
  "routines.run": { action: "routine.run", input: onRoutine, answer: ["runId"] },
  "routines.pause": { action: "routine.pause", input: onRoutine, answer: NOTHING },
  "routines.resume": { action: "routine.resume", input: onRoutine, answer: NOTHING },
  "routines.create": { action: "routine.create", input: (routine) => routine, answer: ["id"] },
  "routines.edit": { action: "routine.edit", input: (routine, change) => ({ ...change, routine }), answer: NOTHING },
  "artifacts.list": { action: "artifact.list", input: () => ({}), answer: "artifacts" },
  "artifacts.read": { action: "artifact.read", input: (artifact, options) => ({ ...options, artifact }) },
  "artifacts.publish": { action: "artifact.publish", input: (files, options) => ({ ...options, files: published(files) }) },
  "browser.inspect": { action: "browser.inspect", input: onNode },
  "browser.navigate": { action: "browser.navigate", input: (node, url) => ({ node, url }), answer: NOTHING },
  "browser.back": { action: "browser.back", input: onNode, answer: NOTHING },
  "browser.forward": { action: "browser.forward", input: onNode, answer: NOTHING },
  "browser.reload": { action: "browser.reload", input: (node, options) => ({ ...options, node }), answer: NOTHING },
  "browser.stop": { action: "browser.stop", input: onNode, answer: NOTHING },
  "browser.screenshot": { action: "browser.screenshot", input: onNode, answer: "png" },
  "devices.list": { action: "device.list", input: () => ({}), answer: "devices" },
  "devices.inspect": { action: "device.inspect", input: onNode },
  "devices.screenshot": { action: "device.screenshot", input: onNode, answer: ["png", "width", "height"] },
  "devices.tap": { action: "device.tap", input: (node, at) => ({ node, x: at?.x, y: at?.y }), answer: NOTHING },
  "devices.record": { action: "device.record", input: (node, seconds) => ({ node, seconds }), answer: "mp4" },
  "devices.start": { action: "device.start", input: onNode, answer: ["state", "ready"] },
  "devices.swipe": {
    action: "device.swipe",
    input: (node, from, to, options) => ({ ...options, node, from, to }),
    answer: NOTHING
  },
  "devices.button": { action: "device.button", input: (node, button) => ({ node, button }), answer: NOTHING },
  "devices.type": { action: "device.type", input: (node, text) => ({ node, text }), answer: NOTHING },
  "devices.set": { action: "device.set", input: (node, settings) => ({ node, settings }), answer: NOTHING },
  "devices.open": { action: "device.open", input: (node, url) => ({ node, url }), answer: NOTHING },
  "devices.permission": {
    action: "device.permission",
    input: (node, app, decision, permission) => ({ node, app, decision, permission }),
    answer: NOTHING
  },
  "devices.push": { action: "device.push", input: (node, app, text) => ({ node, app, text }), answer: NOTHING },
  "devices.biometric": { action: "device.biometric", input: (node, event, options) => ({ ...options, node, event }), answer: NOTHING },
  "devices.setClipboard": { action: "device.clipboard", input: (node, text) => ({ node, text }), answer: NOTHING },
  "devices.install": { action: "device.install", input: (node, path) => ({ node, path }), answer: NOTHING },
  "devices.media": { action: "device.media", input: (node, paths) => ({ node, paths }), answer: NOTHING },
  "devices.launch": { action: "device.launch", input: (node, app) => ({ node, app }), answer: NOTHING },
  "devices.terminate": { action: "device.terminate", input: (node, app) => ({ node, app }), answer: NOTHING },
  "database.tables": { action: "database.tables", input: (connection, options) => ({ ...options, connection }) },
  "database.describe": { action: "database.describe", input: (connection, table, options) => ({ ...options, connection, table }) },
  "language.diagnostics": { action: "language.diagnostics", input: inFile },
  "language.problems": { action: "language.problems", input: () => ({}) },
  "language.hover": { action: "language.hover", input: atPlace },
  "language.definition": { action: "language.definition", input: atPlace },
  "language.references": { action: "language.references", input: atPlace },
  "language.symbols": { action: "language.symbols", input: inFile }
};
var EXTENSION_ACTION_CALLS = Object.keys(CALL_ACTIONS);
function isExtensionActionCall(call) {
  return Object.hasOwn(CALL_ACTIONS, call);
}
function callAction(call) {
  return isExtensionActionCall(call) ? CALL_ACTIONS[call] : undefined;
}
function extensionCallAction(call, args) {
  const mapped = callAction(call);
  return mapped === undefined ? null : { action: mapped.action, input: mapped.input(...args) };
}
function extensionCallAnswer(call, output) {
  const kept = callAction(call)?.answer;
  if (kept === undefined) {
    return output;
  }
  const held = output;
  if (typeof kept === "string") {
    return held[kept];
  }
  return kept.length === 0 ? undefined : Object.fromEntries(kept.map((key) => [key, held[key]]));
}
function extensionCallOutput(call, answer) {
  const kept = callAction(call)?.answer;
  if (typeof kept === "string") {
    return { [kept]: answer };
  }
  return kept === undefined ? answer : answer ?? {};
}
var BYTES_KEY = "$bytes";
var LIKE_BYTES_KEY = /^\$+bytes$/;
function isBytes(value) {
  return Object.prototype.toString.call(value) === "[object Uint8Array]";
}
function plainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function extensionValueToJson(value) {
  if (isBytes(value)) {
    return { [BYTES_KEY]: base64Of(value) };
  }
  if (Array.isArray(value)) {
    return value.map(extensionValueToJson);
  }
  if (!plainObject(value) || typeof value.toJSON === "function") {
    return value;
  }
  const entries = Object.entries(value).map(([key, each]) => [key, extensionValueToJson(each)]);
  const [only] = entries;
  return only !== undefined && entries.length === 1 && LIKE_BYTES_KEY.test(only[0]) ? { [`$${only[0]}`]: only[1] } : Object.fromEntries(entries);
}
function extensionValueFromJson(value) {
  if (Array.isArray(value)) {
    return value.map(extensionValueFromJson);
  }
  if (!plainObject(value)) {
    return value;
  }
  const keys = Object.keys(value);
  const only = keys.length === 1 ? keys[0] : "";
  const bytes = value[BYTES_KEY];
  if (only === BYTES_KEY && typeof bytes === "string") {
    return bytesOfBase64(bytes);
  }
  if (only !== BYTES_KEY && LIKE_BYTES_KEY.test(only)) {
    return { [only.slice(1)]: extensionValueFromJson(value[only]) };
  }
  return Object.fromEntries(keys.map((key) => [key, extensionValueFromJson(value[key])]));
}
function extensionArgsToJson(args) {
  const end = args.findLastIndex((value) => value !== undefined) + 1;
  return args.slice(0, end).map(extensionValueToJson);
}
function isAbortSignal(value) {
  return typeof value === "object" && value !== null && typeof value.addEventListener === "function" && "aborted" in value;
}
function extensionCallSignal(args) {
  const at = args.findIndex((value) => plainObject(value) && isAbortSignal(value.signal));
  if (at < 0) {
    return { args: [...args], signal: undefined };
  }
  const { signal, ...rest } = args[at];
  return { args: args.map((value, index) => index === at ? rest : value), signal };
}
function extensionProjectCalls(run, names = EXTENSION_PROJECT_CALL_NAMES) {
  return Object.fromEntries([...extensionProjectAreas(names)].map(([area, calls]) => [
    area,
    Object.fromEntries(calls.map((call) => [call, (...args) => run(`${area}.${call}`, args)]))
  ]));
}

// packages/contracts/src/extension-vocabularies.generated.ts
var EXTENSION_ERROR_CODES = [
  "permission-denied",
  "no-project",
  "no-canvas",
  "not-found",
  "outside-project",
  "exists",
  "conflict",
  "refused",
  "limit",
  "timeout",
  "unavailable",
  "cancelled",
  "failed"
];
var EXTENSION_SLOT_NAMES = [
  "selectionBar",
  "nodeHeader",
  "nodeMenu",
  "canvasMenu",
  "lineMenu",
  "viewToolbar",
  "viewMenu",
  "exportMenu",
  "panelHeader",
  "commandPalette",
  "projectMenu",
  "sidebarFooter",
  "editorStatusBar",
  "sidebarRow",
  "tabMenu",
  "emptyCanvas",
  "startScreen",
  "projectBanner",
  "threadHeader",
  "emptyThread",
  "toolActions",
  "fileRowBadge",
  "fileBreadcrumb",
  "terminalMenu",
  "browserMenu",
  "textMenu",
  "noteToolbar",
  "routineMenu",
  "composer",
  "messageActions",
  "fileMenu",
  "editorToolbar",
  "editorMenu",
  "diffToolbar",
  "terminalToolbar",
  "browserToolbar",
  "viewAccessory"
];
var EXTENSION_UI_NAMES = [
  "Banner",
  "Button",
  "Checkbox",
  "EmptyState",
  "ErrorBoundary",
  "Field",
  "FieldHint",
  "FormError",
  "Icon",
  "IconButton",
  "Input",
  "LazyBoundary",
  "lazyNamed",
  "ListRow",
  "Pill",
  "PromptDialog",
  "ScrollArea",
  "Select",
  "Spinner",
  "Switch",
  "TextArea",
  "ThemeScope",
  "Tooltip",
  "SettingsRow",
  "SettingsSection"
];

// packages/contracts/src/extension-client.ts
var EXTENSION_NODE_DATA_MAX_BYTES = 256 * 1024;
function startingData(initialData) {
  return (typeof initialData === "function" ? initialData() : initialData) ?? {};
}
function nodeDataProblem(data) {
  const json = JSON.stringify(data) ?? "";
  return new TextEncoder().encode(json).byteLength > EXTENSION_NODE_DATA_MAX_BYTES ? `The data of one node is at most ${EXTENSION_NODE_DATA_MAX_BYTES} bytes as JSON` : null;
}
var EXTENSION_CANVAS_TEXT_MAX_BYTES = 256 * 1024;
function canvasTextProblem(text) {
  return new TextEncoder().encode(text).byteLength > EXTENSION_CANVAS_TEXT_MAX_BYTES ? `The text on a canvas is at most ${EXTENSION_CANVAS_TEXT_MAX_BYTES} bytes` : null;
}
function chatCommandProblem(text) {
  const command = /^\s*(\/[^\s/]+)(?:\s|$)/.exec(text)?.[1];
  return command === undefined ? null : `${command} is a command of the chat, which only the person runs. Use chats.compact, or start with plain text`;
}
var FS_LIST_MAX_ENTRIES = 2000;
var EXTENSION_FIND_DEFAULT_LIMIT = 1000;
var EXTENSION_FIND_MAX_LIMIT = 5000;
var EXTENSION_SEARCH_MAX_LIMIT = 200;
var EXTENSION_TERMINAL_TEXT_MAX = 65536;
function isExtensionSlotName(name) {
  return EXTENSION_SLOT_NAMES.includes(name);
}
function fileExtensionsProblem(call, extensions) {
  const named = (each) => typeof each === "string" && each !== "" && !each.startsWith(".") && !/[\\/]/.test(each);
  return Array.isArray(extensions) && extensions.every(named) ? null : `${call} takes extensions without the dot, such as ts or md`;
}
var BYTES_FIELDS = { "browser.screenshot": "png", "device.screenshot": "png", "device.record": "mp4" };
function extensionActionBytesField(action) {
  return Object.hasOwn(BYTES_FIELDS, action) ? BYTES_FIELDS[action] ?? null : null;
}
function extensionActionOutputGap(action, output) {
  const field = extensionActionBytesField(action);
  if (field === null || typeof output !== "object" || output === null || field in output) {
    return null;
  }
  return `This machine answers ${action} without the picture; update Ruimte on it`;
}
function withEachLaunch(output, change) {
  if (!("launches" in output) || !Array.isArray(output.launches)) {
    return output;
  }
  return {
    ...output,
    launches: output.launches.map((launch) => typeof launch === "object" && launch !== null ? change(launch) : launch)
  };
}
function withMembers(launch, member) {
  return Array.isArray(launch.members) ? { ...launch, members: launch.members.map(member) } : launch;
}
function extensionActionOutputOf(action, output) {
  if (typeof output !== "object" || output === null) {
    return output;
  }
  if (action === "launch.list") {
    return withEachLaunch(output, (launch) => ({ source: null, ...withMembers(launch, (each) => typeof each === "string" ? { id: each } : each) }));
  }
  const field = extensionActionBytesField(action);
  if (field === null) {
    return output;
  }
  const { path: _path, ...rest } = output;
  const base64 = rest[field];
  return typeof base64 === "string" ? { ...rest, [field]: bytesOfBase64(base64) } : rest;
}
function extensionActionOutputToWire(action, output) {
  if (typeof output !== "object" || output === null) {
    return output;
  }
  if (action === "launch.list") {
    return withEachLaunch(output, (launch) => withMembers(launch, (each) => typeof each === "object" && each !== null && "id" in each ? each.id : each));
  }
  const field = extensionActionBytesField(action);
  const bytes = field === null ? undefined : output[field];
  if (field === null || !(bytes instanceof Uint8Array)) {
    return output;
  }
  return { ...output, [field]: base64Of(bytes) };
}
var EXTENSION_CLIENT_PERMISSIONS = {
  ...Object.fromEntries(Object.entries(EXTENSION_PROJECT_CALLS).flatMap(([call, permission]) => permission === null ? [] : [[call, permission]])),
  "agents.stream": "agents.run",
  "canvas.remove": "canvas.write",
  "views.remove": "views.write",
  useAgents: "agents.status",
  useAgent: "agents.status",
  useSubagents: "agents.status",
  useChat: "chats.read",
  useUsageLimits: "usage.read",
  useEditorSelection: "editor.read",
  Chat: "agents.start",
  FileDocument: "files.read"
};
var EXTENSION_CLIENT_EVENT_PERMISSIONS = Object.fromEntries(Object.entries(EXTENSION_PROJECT_EVENTS).flatMap(([event, { client }]) => client === null ? [] : [[event, client]]));
function refDifferences(before, after) {
  const old = new Map(before.map((item) => [item.id, item]));
  const kept = new Set(after.map(({ id }) => id));
  const textOf = (item) => JSON.stringify({ ...item, agent: undefined });
  return {
    added: after.filter(({ id }) => !old.has(id)),
    changed: after.filter((item) => {
      const known = old.get(item.id);
      return known !== undefined && known !== item && textOf(known) !== textOf(item);
    }),
    removed: before.filter(({ id }) => !kept.has(id))
  };
}
function extensionClientEventPermission(event) {
  return Object.hasOwn(EXTENSION_CLIENT_EVENT_PERMISSIONS, event) ? EXTENSION_CLIENT_EVENT_PERMISSIONS[event] ?? null : null;
}
var EXTENSION_CALLS_WITHOUT_PERMISSION = [
  "host.busy",
  "host.notify",
  "host.pickFolder",
  "host.saveFile",
  "host.pickFile",
  "host.render",
  "host.print",
  "host.openSettings",
  "host.confirm",
  "host.prompt",
  "host.pick",
  "host.openUrl",
  "host.copy",
  "files.open",
  "git.openDiff",
  "artifacts.open",
  "views.open",
  "views.focus",
  "canvas.select",
  "canvas.reveal",
  ...Object.entries(EXTENSION_PROJECT_CALLS).flatMap(([call, permission]) => permission === null ? [call] : []),
  "inProject",
  "currentProject",
  "callerProject",
  "agents.onShow",
  ...["computer", "machine", "project"].flatMap((scope) => ["get", "set", "delete", "keys", "watch"].map((call) => `storage.${scope}.${call}`)),
  "secrets.get",
  "secrets.set",
  "secrets.delete",
  "settings.get",
  "settings.watch",
  "projectSettings.get",
  "projectSettings.watch",
  "log.info",
  "log.error"
];
var EXTENSION_SERVER_PERMISSIONS = {
  ...EXTENSION_SERVER_PROJECT_CALLS,
  "projects.list": "projects.read",
  "machine.linuxRuntime": "machineSources.provide",
  "languageServers.add": "languageServers.provide"
};
function extensionCallPermission(call) {
  for (const table of [EXTENSION_CLIENT_PERMISSIONS, EXTENSION_SERVER_PERMISSIONS]) {
    if (Object.hasOwn(table, call)) {
      return table[call] ?? null;
    }
  }
  return null;
}

class ExtensionError extends Error {
  name = "ExtensionError";
  code;
  text;
  constructor(code, text) {
    super(typeof text === "string" ? text : text.t);
    this.code = code;
    this.text = text;
  }
}
function unwrapExtensionResult(result) {
  if (result.ok) {
    return result.value;
  }
  throw new ExtensionError(result.error.code, result.error.message);
}
function isUint8Array(value) {
  return Object.prototype.toString.call(value) === "[object Uint8Array]";
}
function writeBytesProblem(bytes, options) {
  if (!isUint8Array(bytes)) {
    return "files.writeBytes: bytes must be a Uint8Array";
  }
  if (options === undefined) {
    return null;
  }
  if (typeof options !== "object" || options === null) {
    return "files.writeBytes: options must be an object";
  }
  const { replace, version } = options;
  if (replace !== undefined && typeof replace !== "boolean") {
    return "files.writeBytes: replace must be a boolean";
  }
  return version === undefined || typeof version === "string" && version !== "" ? null : "files.writeBytes: version is one a read answered";
}
function missingPermissionMessage(extension, permission) {
  return `${extension} did not ask for the permission ${permission} in its manifest`;
}
function lazyComponentProblem(surface, what) {
  const { component } = surface;
  if (surface.frame !== undefined || typeof component === "function" && component.length === 0 && !/^(class|function [A-Z])/.test(String(component))) {
    return null;
  }
  return `${what}: component must be a lazy import, such as () => import('./Panel')`;
}
function shortcutProblem(shortcut) {
  const parts = shortcut.toLowerCase().split("+");
  return parts.some((part) => part === "mod" || part === "alt") ? null : `${shortcut} has no modifier: a shortcut needs mod or alt`;
}
var WINDOWS_ABSOLUTE = /^([A-Za-z]:[\\/]|[\\/]{2})/;
function splitPath(path, separator) {
  const drive = /^([A-Za-z]:)[\\/]/.exec(path)?.[1];
  const root = drive !== undefined ? `${drive}${separator}` : /^[\\/]{2}/.test(path) ? `${separator}${separator}` : /^[\\/]/.test(path) ? separator : "";
  return {
    root,
    parts: path.slice(drive === undefined ? 0 : 2).split(/[\\/]/).filter((part) => part !== "" && part !== ".")
  };
}
function withoutParents({ root, parts }) {
  const kept = [];
  for (const part of parts) {
    if (part === "..") {
      kept.pop();
    } else {
      kept.push(part);
    }
  }
  return { root, parts: kept };
}
function joinedPath({ root, parts }, separator) {
  return `${root}${parts.join(separator)}`;
}
function extensionProjectPath(folder, path) {
  const windows = WINDOWS_ABSOLUTE.test(folder);
  const separator = windows ? "\\" : "/";
  const absolute = path.startsWith("/") || path.startsWith("\\") || WINDOWS_ABSOLUTE.test(path);
  const inFolder = splitPath(folder, separator);
  const named = withoutParents(absolute ? splitPath(path, separator) : { root: inFolder.root, parts: [...inFolder.parts, ...splitPath(path, separator).parts] });
  const root = joinedPath(inFolder, separator);
  const joined = joinedPath(named, separator);
  const same = (text) => windows ? text.toLowerCase() : text;
  const within = same(root.endsWith(separator) ? root : `${root}${separator}`);
  if (same(joined) !== same(root) && !same(joined).startsWith(within)) {
    return null;
  }
  return joined;
}
var EXTENSION_FILE_MAX_BYTES = 32 * 1024 * 1024;
var EXTENSION_TEXT_MAX_BYTES = 2 * 1024 * 1024;
var SAVE_FILE_NAME_MAX_BYTES = 200;
function fileTooLargeMessage(name) {
  return `${name} is larger than ${EXTENSION_FILE_MAX_BYTES / 1024 / 1024} MiB`;
}
function runListener(listener, failed) {
  try {
    const answer = listener();
    if (answer instanceof Promise) {
      answer.catch(failed);
    }
  } catch (e) {
    failed(e);
  }
}
function assertShape(problem) {
  if (problem !== null) {
    throw new TypeError(problem);
  }
}
var FILE_NAME_BYTES = new TextEncoder;
var PICK_EXTENSIONS_MAX = 16;
var PICK_EXTENSION = /^[a-z0-9]{1,10}$/i;
var MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
function saveFileProblem(file, isOwnToast = () => false) {
  const { name, bytes, mime, announce } = typeof file === "object" && file !== null ? file : {};
  if (typeof name !== "string" || name.trim() === "" || name === "." || name === ".." || /[/\\\0]/.test(name)) {
    return "saveFile: name is a file name, not a path";
  }
  if (FILE_NAME_BYTES.encode(name).length > SAVE_FILE_NAME_MAX_BYTES) {
    return `saveFile: name is at most ${SAVE_FILE_NAME_MAX_BYTES} bytes in UTF-8`;
  }
  if (!isUint8Array(bytes)) {
    return "saveFile: bytes is a Uint8Array";
  }
  if (typeof mime !== "string" || !MIME.test(mime)) {
    return "saveFile: mime is a MIME type, such as application/pdf";
  }
  if (announce !== undefined && !isOwnToast(announce)) {
    return "saveFile: announce is the toast host.busy gave this extension";
  }
  return null;
}
function openAtProblem(at) {
  if (at === undefined) {
    return null;
  }
  const { line, column = 1 } = typeof at === "object" && at !== null ? at : {};
  return [line, column].every((value) => Number.isInteger(value) && value >= 1) ? null : "files.open: at takes a line and a column as whole numbers from 1, such as { line: 12 }";
}
function pickFileProblem(options) {
  if (options === undefined) {
    return null;
  }
  const extensions = typeof options === "object" && options !== null ? options.extensions : null;
  if (extensions === undefined) {
    return null;
  }
  const problem = fileExtensionsProblem("host.pickFile", extensions);
  if (problem !== null) {
    return problem;
  }
  return extensions.length <= PICK_EXTENSIONS_MAX && extensions.every((extension) => PICK_EXTENSION.test(extension)) ? null : `host.pickFile takes at most ${PICK_EXTENSIONS_MAX} extensions of a few letters or digits, such as md`;
}
var EXTENSION_COPY_FORMATS = ["text", "html", "png"];
var EXTENSION_IMAGE_MAX_PIXELS = 32 * 1000 * 1000;
var PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
function pngSize(bytes) {
  if (bytes.length < 33 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (view.getUint32(8) !== 13 || type !== "IHDR") {
    return null;
  }
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}
function copyContentProblem(content) {
  if (typeof content !== "object" || content === null || Array.isArray(content)) {
    return "copy: content is a string or an object with text, html or png";
  }
  const { text, html, png } = content;
  if (Object.values(content).every((value) => value === undefined)) {
    return "copy: content has text, html or png";
  }
  if (text !== undefined && typeof text !== "string") {
    return "copy: text must be a string";
  }
  if (html !== undefined && typeof html !== "string") {
    return "copy: html must be a string";
  }
  if (png !== undefined && (!isUint8Array(png) || pngSize(png) === null)) {
    return "copy: png must be the bytes of a PNG image as a Uint8Array";
  }
  return null;
}
function copyContentRefusal(content) {
  const unknown = Object.keys(content).filter((key) => !EXTENSION_COPY_FORMATS.includes(key) && content[key] !== undefined);
  if (unknown.length > 0) {
    return { code: "unavailable", message: `This Ruimte cannot copy ${unknown.join(", ")}` };
  }
  const { text, html, png } = content;
  const encoder = new TextEncoder;
  for (const [format, value] of [
    ["text", text],
    ["html", html]
  ]) {
    if (value !== undefined && value.length * 3 > EXTENSION_FILE_MAX_BYTES && encoder.encode(value).byteLength > EXTENSION_FILE_MAX_BYTES) {
      return { code: "limit", message: fileTooLargeMessage(`The ${format} to copy`) };
    }
  }
  if (png !== undefined) {
    if (png.length > EXTENSION_FILE_MAX_BYTES) {
      return { code: "limit", message: fileTooLargeMessage("The png to copy") };
    }
    const size = pngSize(png);
    if (size !== null && size.width * size.height > EXTENSION_IMAGE_MAX_PIXELS) {
      return { code: "limit", message: `The png to copy is ${size.width} by ${size.height}, more than ${EXTENSION_IMAGE_MAX_PIXELS} pixels` };
    }
  }
  return null;
}
var RENDER_PAPER_SIZES = ["A4", "A3", "Letter", "Legal"];
var RENDER_ORIENTATIONS = ["portrait", "landscape"];
var RENDER_MARGINS = ["default", "none"];
var RENDER_FORMATS = ["pdf", "png", "svg", "html"];
var RENDER_THEMES = ["light", "dark"];
var RENDER_TARGET_KEYS = ["file", "component", "html", "node", "nodes", "view"];
var RENDER_MAX_NODES = 500;
var RENDER_PNG_MAX_WIDTH = 8192;
var RENDER_PNG_MIN_SCALE = 0.5;
var RENDER_PNG_MAX_SCALE = 4;
var RENDER_KINDS = {
  file: { formats: ["pdf", "png", "html"], permissions: ["files.read"] },
  note: { formats: ["pdf", "png", "html"], permissions: ["files.read"] },
  drawing: { formats: ["png", "svg"], permissions: [] },
  diagram: { formats: ["png", "svg"], permissions: [] },
  chat: { formats: ["pdf", "png", "html"], permissions: ["chats.read", "files.read"] },
  canvas: { formats: ["png", "svg"], permissions: [] }
};
var RENDER_VECTOR_KINDS = ["drawing", "diagram", "group"];
var DIRECT_RENDER_FORMATS = ["pdf", "png", "html"];
function renderKindOf(kind) {
  return Object.hasOwn(RENDER_KINDS, kind) ? RENDER_KINDS[kind] : null;
}
function isRenderFormat(format) {
  return RENDER_FORMATS.includes(format);
}
function oneOf(value, allowed) {
  return value === undefined || allowed.includes(value);
}
function renderProblem(target, options) {
  const wrong = renderTargetProblem(target, "render");
  if (wrong !== null) {
    return wrong;
  }
  if (typeof options !== "object" || options === null) {
    return `render: options name a format, one of ${RENDER_FORMATS.join(", ")}`;
  }
  const { format, page, width, scale, signal } = options;
  if (typeof format !== "string" || format === "") {
    return `render: format is one of ${RENDER_FORMATS.join(", ")}`;
  }
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    return "render: signal is an AbortSignal";
  }
  const known = isRenderFormat(format);
  if (known && page !== undefined && format !== "pdf" && format !== "html") {
    return "render: page is for a pdf or html";
  }
  if (known && (width !== undefined || scale !== undefined) && format !== "png") {
    return "render: width and scale are for a png";
  }
  if (width !== undefined && (typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > RENDER_PNG_MAX_WIDTH)) {
    return `render: width is a whole number of pixels from 1 to ${RENDER_PNG_MAX_WIDTH}`;
  }
  if (scale !== undefined && (typeof scale !== "number" || !(scale >= RENDER_PNG_MIN_SCALE && scale <= RENDER_PNG_MAX_SCALE))) {
    return `render: scale is a number from ${RENDER_PNG_MIN_SCALE} to ${RENDER_PNG_MAX_SCALE}`;
  }
  return renderLayoutProblem(options, "render");
}
function printProblem(target, options) {
  const wrong = renderTargetProblem(target, "print");
  if (wrong !== null) {
    return wrong;
  }
  if (options === undefined) {
    return null;
  }
  if (typeof options !== "object" || options === null) {
    return "print: options must be an object";
  }
  return renderLayoutProblem(options, "print");
}
function isRef(value) {
  return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string" && value.id !== "";
}
function renderTargetProblem(target, call) {
  const named = typeof target === "object" && target !== null ? RENDER_TARGET_KEYS.filter((key) => key in target) : [];
  if (named.length !== 1) {
    return `${call}: target is one of { file }, { component }, { html }, { node }, { nodes } or { view }`;
  }
  const { file, component, props, html, node, view } = target;
  if (named[0] === "file" && (typeof file !== "string" || file === "")) {
    return `${call}: file is the path of a file of the project`;
  }
  if (named[0] === "component") {
    const lazy = lazyComponentProblem({ component }, call);
    if (lazy !== null) {
      return lazy;
    }
    if (props !== undefined && (typeof props !== "object" || props === null)) {
      return `${call}: props must be an object`;
    }
  }
  if (named[0] === "html" && typeof html !== "string") {
    return `${call}: html must be a string`;
  }
  if (named[0] === "nodes") {
    const refs = target.nodes;
    if (!Array.isArray(refs) || refs.length === 0 || refs.length > RENDER_MAX_NODES || !refs.every(isRef)) {
      return `${call}: nodes is a list of 1 to ${RENDER_MAX_NODES} NodeRefs, { id }`;
    }
    if (new Set(refs.map((ref) => ref.id)).size !== refs.length) {
      return `${call}: nodes names each node once`;
    }
  }
  for (const [key, ref] of [
    ["node", node],
    ["view", view]
  ]) {
    if (named[0] === key && !isRef(ref)) {
      return `${call}: ${key} is a ${key === "node" ? "NodeRef" : "ViewRef"}, { id }`;
    }
  }
  return null;
}
function renderLayoutProblem(options, call) {
  const { theme, page, css, title } = options;
  if (!oneOf(theme, RENDER_THEMES)) {
    return `${call}: theme is light or dark`;
  }
  if (page !== undefined) {
    if (typeof page !== "object" || page === null) {
      return `${call}: page must be an object`;
    }
    const { size, orientation, margins } = page;
    if (!oneOf(size, RENDER_PAPER_SIZES)) {
      return `${call}: page.size is one of ${RENDER_PAPER_SIZES.join(", ")}`;
    }
    if (!oneOf(orientation, RENDER_ORIENTATIONS)) {
      return `${call}: page.orientation is one of ${RENDER_ORIENTATIONS.join(", ")}`;
    }
    if (!oneOf(margins, RENDER_MARGINS)) {
      return `${call}: page.margins is one of ${RENDER_MARGINS.join(", ")}`;
    }
  }
  if (css !== undefined && typeof css !== "string") {
    return `${call}: css must be a string`;
  }
  if (title !== undefined && typeof title !== "string") {
    return `${call}: title must be a string`;
  }
  return null;
}
function renderPermissions(target) {
  if ("file" in target) {
    return ["files.read"];
  }
  return "node" in target || "nodes" in target || "view" in target ? ["context.read"] : [];
}
function renderMemberPermissions(kinds) {
  return [...new Set(kinds.flatMap((kind) => kind === "canvas" ? [] : renderKindOf(kind)?.permissions ?? []))];
}
function renderVectorProblem(kinds) {
  const other = kinds.find((kind) => !RENDER_VECTOR_KINDS.includes(kind));
  return other === undefined ? null : `A canvas renders to svg only while every node on it is a drawing, a diagram or a group, and this one holds a ${other}`;
}
function renderKindPermissions(kind) {
  return renderKindOf(kind)?.permissions ?? null;
}
function renderUnavailable(kind, format) {
  if (!isRenderFormat(format)) {
    return `This Ruimte cannot render to ${format}`;
  }
  if (kind === null) {
    return DIRECT_RENDER_FORMATS.includes(format) ? null : `Only a drawing, a diagram or a canvas of those renders to ${format}`;
  }
  const renders = renderKindOf(kind);
  if (renders === null) {
    return `A ${kind} cannot be rendered`;
  }
  return renders.formats.includes(format) ? null : `A ${kind} cannot be rendered to ${format}`;
}
function wordsOver(english, own) {
  const merged = { ...english };
  for (const [key, value] of Object.entries(own)) {
    const under = merged[key];
    merged[key] = typeof value === "object" && typeof under === "object" ? wordsOver(under, value) : value;
  }
  return merged;
}
function parseExtensionWords(text) {
  const words = JSON.parse(text);
  if (typeof words !== "object" || words === null || Array.isArray(words)) {
    throw new TypeError("it holds an object of words by key");
  }
  return words;
}
function wordAt(words, key) {
  const whole = Object.hasOwn(words, key) ? words[key] : undefined;
  if (typeof whole === "string") {
    return whole;
  }
  for (let dot = key.indexOf(".");dot !== -1; dot = key.indexOf(".", dot + 1)) {
    const under = words[key.slice(0, dot)];
    const found = typeof under === "object" ? wordAt(under, key.slice(dot + 1)) : undefined;
    if (found !== undefined) {
      return found;
    }
  }
  return;
}
function extensionWord(words, language, key, values = {}) {
  const count = values.count;
  const plural = typeof count === "number" ? [`${key}_${new Intl.PluralRules(language).select(count)}`, `${key}_other`] : [];
  const text = [...plural, key].map((each) => wordAt(words, each)).find((each) => each !== undefined) ?? key;
  return text.replaceAll(/\{\{([^{}]+)\}\}/g, (placeholder, name) => Object.hasOwn(values, name) ? String(values[name]) : placeholder);
}
function isExtensionText(value) {
  return typeof value === "string" || typeof value === "object" && value !== null && typeof value.t === "string";
}
function extensionText(words, language, text, onMissing) {
  if (typeof text === "string") {
    return text;
  }
  const said = extensionWord(words, language, text.t, text.values);
  if (said === text.t) {
    onMissing?.(text.t);
  }
  return said;
}
function textInLanguage(text, translations, language) {
  return translations !== undefined && Object.hasOwn(translations, language) ? translations[language] ?? text : text;
}
var TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
function isTimeOfDay(value) {
  return typeof value === "string" && TIME_OF_DAY.test(value);
}
function settingFieldsProblem(fields) {
  for (const field of fields) {
    const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = field;
    const holds = {
      boolean: typeof field.default === "boolean",
      text: typeof field.default === "string",
      select: typeof field.default === "string",
      number: typeof field.default === "number" && field.default >= min && field.default <= max,
      time: isTimeOfDay(field.default)
    };
    if (!Object.hasOwn(holds, field.type)) {
      return `the field ${field.key} is of no type a page draws; it is boolean, text, select, number or time`;
    }
    if (holds[field.type] !== true) {
      return `the default of the field ${field.key} is no ${field.type}${field.type === "time" ? " such as 17:30" : " it takes"}`;
    }
  }
  return null;
}

// packages/contracts/src/extension-api.ts
var EXTENSION_API_VERSION = "1.0";
var EXTENSION_API_PATTERN = /^[1-9]\d{0,3}\.(0|[1-9]\d{0,3})$/;
function extensionApiOf(api) {
  if (typeof api === "number" || !EXTENSION_API_PATTERN.test(api)) {
    return null;
  }
  const [major = "", minor = ""] = api.split(".");
  return { major: Number(major), minor: Number(minor) };
}
function extensionApiText(api) {
  const version = extensionApiOf(api);
  return version === null ? String(api) : `${version.major}.${version.minor}`;
}
function supportsExtensionApi(api, ours = EXTENSION_API_VERSION) {
  const asked = extensionApiOf(api);
  const offered = extensionApiOf(ours);
  return asked !== null && offered !== null && asked.major === offered.major && asked.minor <= offered.minor;
}
function earlierApiPreviewRefusal(name) {
  return `${name} is built for an earlier preview of the extension API; rebuild it for ${EXTENSION_API_VERSION} ("api": "${EXTENSION_API_VERSION}" in its manifest.json).`;
}
function extensionApiRefusal(api, name = "This extension") {
  if (typeof api === "number") {
    return earlierApiPreviewRefusal(name);
  }
  return supportsExtensionApi(api) ? null : `This extension needs version ${extensionApiText(api)} of the extension API, and this Ruimte has ${EXTENSION_API_VERSION}. Update Ruimte, or install a version of the extension made for this one.`;
}

// packages/contracts/src/extension-permissions.ts
function hasExtensionPermission(permissions, permission) {
  return Object.hasOwn(permissions ?? {}, permission);
}

// packages/contracts/src/extension-providers.ts
var EXTENSION_POINTS = {
  terminalProfiles: { define: "defineTerminalProfile", side: "server", permission: "terminalProfiles.provide", proposed: false },
  launchSources: { define: "defineLaunchSource", side: "server", permission: "launchSources.provide", proposed: false },
  problemSources: { define: "defineProblemSource", side: "server", permission: "problemSources.provide", proposed: false },
  machineSources: { define: "defineMachineSource", side: "server", permission: "machineSources.provide", proposed: false },
  notificationChannels: { define: "defineNotificationChannel", side: "server", permission: "notificationChannels.provide", proposed: false },
  uiSources: { define: "defineUiSource", side: "server", permission: "uiSources.provide", proposed: true },
  references: { define: "defineReference", side: "server", permission: "references.provide", proposed: false },
  slashCommands: { define: "defineSlashCommand", side: "server", permission: "slashCommands.provide", proposed: false },
  agentProviders: { define: "defineAgentProvider", side: "server", permission: "agentProviders.provide", proposed: true },
  projectSettings: { define: "defineProjectSettings", side: "client", permission: "projectSettings.provide", proposed: false },
  languages: { define: "defineLanguage", side: "client", permission: "languages.provide", proposed: false },
  editorDecorations: { define: "defineEditorDecoration", side: "client", permission: "editorDecorations.provide", proposed: false }
};
var MAX_AGENT_PROVIDER_MODELS = 64;
var MAX_AGENT_KIND = 32;
function extensionAgentKind(extension, provider) {
  const kind = `x-${`${extension}-${provider}`.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
  return kind.length <= MAX_AGENT_KIND ? kind : null;
}
var EDITOR_DECORATION_KINDS = ["info", "success", "warning", "error", "muted"];
var MAX_EDITOR_DECORATIONS = 2000;
function editorDecorationsOf(answer) {
  const marks = [];
  for (const each of Array.isArray(answer) ? answer : []) {
    const { line, endLine, kind } = typeof each === "object" && each !== null ? each : {};
    if (marks.length >= MAX_EDITOR_DECORATIONS) {
      break;
    }
    if (typeof line === "number" && Number.isInteger(line) && line >= 1 && EDITOR_DECORATION_KINDS.includes(kind)) {
      const last = typeof endLine === "number" && Number.isInteger(endLine) && endLine >= line ? endLine : line;
      marks.push({ line, endLine: last, kind });
    }
  }
  return marks;
}
function decorationsWithin(marks, text) {
  const lines = text.split(`
`).length;
  return marks.filter((mark) => mark.line <= lines).map((mark) => ({ ...mark, endLine: Math.min(mark.endLine, lines) }));
}
var MAX_SETTINGS_TABS = 8;
function settingsTabsProblem(tabs) {
  if (!Array.isArray(tabs) || tabs.length === 0 || tabs.length > MAX_SETTINGS_TABS) {
    return `tabs holds 1 to ${MAX_SETTINGS_TABS} tabs`;
  }
  const ids = new Set;
  for (const tab of tabs) {
    if (typeof tab?.id !== "string" || tab.id === "" || !isExtensionText(tab.label) || tab.label === "") {
      return "each tab has an id and a label";
    }
    if (ids.has(tab.id)) {
      return `the tab ${tab.id} is there twice`;
    }
    ids.add(tab.id);
    if ([tab.fields, tab.groups, tab.component].filter((part) => part !== undefined).length !== 1) {
      return `the tab ${tab.id} holds one of fields, groups and component`;
    }
  }
  return null;
}
var MAX_LANGUAGE_GRAMMAR_BYTES = 512 * 1024;
function names(value) {
  return Array.isArray(value) && value.every((each) => typeof each === "string" && each.length > 0 && each.length <= 64 && !/[\\/]/.test(each));
}
function languageProblem(language) {
  const { id, name, extensions, filenames = [], grammar } = language;
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(id)) {
    return "defineLanguage: id is lowercase letters, digits and dashes, starting with a letter";
  }
  if (typeof name !== "string" || name.length === 0 || name.length > 60) {
    return `defineLanguage ${id}: name is 1 to 60 characters`;
  }
  if (!names(extensions) || !names(filenames) || extensions.length + filenames.length === 0 || extensions.length + filenames.length > 32) {
    return `defineLanguage ${id}: extensions and filenames are 1 to 32 names without a slash, such as lintel or Lintelfile`;
  }
  const unnamed = fileExtensionsProblem(`defineLanguage ${id}`, extensions);
  if (unnamed !== null) {
    return unnamed;
  }
  if (typeof grammar !== "string" || !/^[^/.:][^:]*\.json$/.test(grammar) || grammar.split("/").includes("..")) {
    return `defineLanguage ${id}: grammar is the path of a JSON file in the pack, such as assets/${id}.tmLanguage.json`;
  }
  return null;
}
function definedLanguageOf(languages, path) {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  const extension = dot <= 0 ? null : name.slice(dot + 1);
  return languages.find((language) => language.filenames.some((each) => each.toLowerCase() === name)) ?? (extension === null ? null : languages.find((language) => language.extensions.some((each) => each.toLowerCase() === extension)) ?? null);
}
var MAX_SOURCED_LAUNCHES = 64;
var MAX_MACHINE_CANDIDATES = 16;
var MAX_MACHINE_STEPS = 16;
var MAX_UI_SOURCE_DESCRIPTION = 200;
var MAX_UI_SOURCE_PARAMETERS_BYTES = 2048;
var MAX_UI_SOURCE_ANSWER_BYTES = 32768;
var MAX_REFERENCE_ITEMS = 200;
var MAX_COMPOSER_TEXT = 1e5;
function uiSourceName(extension, source) {
  return `${extension}/${source}`;
}
var EXTENSION_PROPOSED_CONTRACTS = {
  viewAccessory: "The viewAccessory slot",
  canvasFloors: "Reading data-canvas-floor",
  charts: "Importing @ruimte/extension/charts",
  agentsUi: "Importing @ruimte/extension/agents-ui"
};
var EXTENSION_PROPOSED_MODULES = {
  "@ruimte/extension/charts": "charts",
  "@ruimte/extension/agents-ui": "agentsUi"
};
function proposedModuleRefusal(manifest, module) {
  const kind = Object.hasOwn(EXTENSION_PROPOSED_MODULES, module) ? EXTENSION_PROPOSED_MODULES[module] : undefined;
  return kind === undefined ? null : proposedPartRefusal(manifest, kind, true);
}
var EXTENSION_PROPOSED_PARTS = [
  ...Object.keys(EXTENSION_POINTS).filter((kind) => EXTENSION_POINTS[kind]?.proposed === true),
  ...Object.keys(EXTENSION_PROPOSED_CONTRACTS)
];
function pointOf(kind) {
  return Object.hasOwn(EXTENSION_POINTS, kind) ? EXTENSION_POINTS[kind] ?? null : null;
}
function contractOf(kind) {
  return Object.hasOwn(EXTENSION_PROPOSED_CONTRACTS, kind) ? EXTENSION_PROPOSED_CONTRACTS[kind] ?? null : null;
}
function extensionPointOf(side, define) {
  const kind = Object.keys(EXTENSION_POINTS).find((each) => EXTENSION_POINTS[each]?.define === define && EXTENSION_POINTS[each]?.side === side);
  const point = kind === undefined ? null : pointOf(kind);
  return kind === undefined || point === null ? null : { kind, point };
}
function proposedPartsOf(manifest) {
  const provided = Object.keys(manifest.provides ?? {}).filter((kind) => pointOf(kind)?.proposed === true);
  const named = (manifest.proposed ?? []).filter((kind) => pointOf(kind)?.proposed !== false);
  return [...new Set([...named, ...provided])];
}
function allowsProposed(provenance) {
  return provenance === "dev-link" || provenance === "development" || provenance === "built-in";
}
function proposedRefusal(manifest, provenance) {
  const parts = proposedPartsOf(manifest);
  if (parts.length === 0 || allowsProposed(provenance)) {
    return null;
  }
  return `This extension uses a part of Ruimte that is not final yet (${parts.join(", ")}). It works while its author develops it, and an installed extension cannot use it.`;
}
function extensionRunRefusal(manifest, provenance) {
  return (manifest.api === undefined ? null : extensionApiRefusal(manifest.api)) ?? proposedRefusal(manifest, provenance);
}
function proposedPartRefusal(manifest, kind, proposedAllowed) {
  const point = pointOf(kind);
  const subject = point === null ? contractOf(kind) : point.proposed ? point.define : null;
  if (subject === null) {
    return null;
  }
  if (!(manifest.proposed ?? []).includes(kind)) {
    return `${subject} is still proposed; name ${kind} under proposed in manifest.json`;
  }
  return proposedAllowed ? null : `${subject} is still proposed, which an installed extension cannot use`;
}
function proposedSlotRefusal(manifest, slots, proposedAllowed) {
  return Object.hasOwn(slots, "viewAccessory") ? proposedPartRefusal(manifest, "viewAccessory", proposedAllowed) : null;
}
function extensionPointRefusal(manifest, side, define, id, proposedAllowed) {
  const found = extensionPointOf(side, define);
  if (found === null) {
    return `${define} registers nothing this Ruimte takes from an extension`;
  }
  const { kind } = found;
  return proposedPartRefusal(manifest, kind, proposedAllowed) ?? ((manifest.provides?.[kind] ?? []).includes(id) ? null : `${define} got ${id}, which manifest.json does not list under provides.${kind}`);
}
function providedIds(manifest, kind, proposedAllowed) {
  const point = pointOf(kind);
  if (point === null || !hasExtensionPermission(manifest.permissions, point.permission)) {
    return [];
  }
  if (point.proposed && (!proposedAllowed || !(manifest.proposed ?? []).includes(kind))) {
    return [];
  }
  return manifest.provides?.[kind] ?? [];
}

// apps/server/src/extensions/test-clock.ts
import { jest, setSystemTime } from "bun:test";
var moved = false;
function moveDate(ms) {
  const to = new Date(Date.now() + ms);
  if (jest.isFakeTimers()) {
    jest.setSystemTime(to);
  } else {
    moved = true;
    setSystemTime(to);
  }
}
function passTime(ms) {
  if (jest.isFakeTimers()) {
    jest.advanceTimersByTime(ms);
  } else {
    moveDate(ms);
  }
}
function restoreTime() {
  if (moved) {
    moved = false;
    setSystemTime();
  }
}

// apps/server/src/extensions/test-dom.ts
import { stat } from "fs/promises";

// apps/server/src/extensions/test-react.ts
import { realpathSync } from "fs";
import { createRequire } from "module";
import { dirname, join } from "path";

// packages/contracts/src/extension-ui.ts
function lucideIconOf(lucide, name) {
  const key = name.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
  if (Object.hasOwn(lucide.icons, key)) {
    return lucide.icons[key] ?? null;
  }
  const renamed = Object.hasOwn(lucide, key) ? lucide[key] : undefined;
  return Object.values(lucide.icons).find((icon) => icon === renamed) ?? null;
}
var ICON_PROPS = {
  Banner: ["icon"],
  EmptyState: ["icon"],
  Icon: ["icon"],
  IconButton: ["icon"],
  Input: ["icon"],
  PromptDialog: ["titleIcon", "confirmIcon"],
  SettingsSection: ["icon"]
};
var PILL_ICON_SIZE = 12;
var OPTION_ICON_SIZE = 14;
function extensionUiOf({ createElement, components, iconOf }) {
  const glyph = (icon) => typeof icon === "string" ? iconOf(icon) : icon;
  const drawn = (icon, size) => {
    const element = icon === undefined || icon === null || typeof icon === "object" && "props" in icon;
    return element ? icon : createElement(components.Icon, { icon: glyph(icon), size });
  };
  const optionOf = (item) => ({
    ...item,
    ...Array.isArray(item.items) ? { items: item.items.map(optionOf) } : {},
    ...item.icon === undefined ? {} : { icon: drawn(item.icon, OPTION_ICON_SIZE) },
    ...item.action === undefined ? {} : { action: { ...item.action, icon: glyph(item.action.icon) } }
  });
  const propsOf = (name) => {
    const iconProps = ICON_PROPS[name];
    if (iconProps !== undefined) {
      return (props) => ({ ...props, ...Object.fromEntries(iconProps.filter((prop) => prop in props).map((prop) => [prop, glyph(props[prop])])) });
    }
    if (name === "Pill") {
      return (props) => ({ ...props, icon: drawn(props.icon, PILL_ICON_SIZE) });
    }
    return name === "Select" ? (props) => ({ ...props, items: props.items.map(optionOf) }) : null;
  };
  return Object.fromEntries(EXTENSION_UI_NAMES.map((name) => {
    const component = components[name];
    const read = propsOf(name);
    if (read === null) {
      return [name, component];
    }
    const Named = (props) => createElement(component, read(props));
    return [name, Object.assign(Named, { displayName: name })];
  }));
}

// apps/server/src/extensions/test-react.ts
var nodeContext = null;
function fromProject(name) {
  try {
    return createRequire(join(process.cwd(), "package.json"))(name);
  } catch {
    throw new Error(`This test needs ${name}, which this project does not have: bun add -d ${name.startsWith("@") ? name.split("/").slice(0, 2).join("/") : name.split("/")[0]}`);
  }
}
function besideExtension(name) {
  try {
    return createRequire(extensionPackage())(name);
  } catch {
    return fromProject(name);
  }
}
function extensionPackage() {
  return realpathSync(join(process.cwd(), "node_modules", "@ruimte", "extension", "package.json"));
}
function besideComponents(name) {
  let components;
  try {
    components = createRequire(extensionPackage()).resolve("@adecore/ui");
  } catch {
    return fromProject(name);
  }
  return createRequire(components)(Bun.resolveSync(name, dirname(realpathSync(components))));
}
var uiLanguage = "en";
var uiWords = null;
function speakComponents(namespace, resources) {
  const { getI18n, initReactI18next } = besideComponents("react-i18next");
  if (uiWords === null) {
    if (getI18n() !== undefined) {
      return;
    }
    const i18next = besideComponents("i18next");
    uiWords = (i18next.default ?? i18next).createInstance();
    uiWords.use(initReactI18next).init({ lng: uiLanguage, fallbackLng: "en", initAsync: false, interpolation: { escapeValue: false }, resources: {} });
  }
  for (const [language, words] of Object.entries(resources)) {
    uiWords.addResourceBundle(language, namespace, words);
  }
}
function setComponentLanguage(language) {
  uiLanguage = language;
  uiWords?.changeLanguage(language);
}
function formatModule() {
  return besideExtension("@adecore/ui/format");
}
function uiModule() {
  const { createElement } = react();
  const components = besideExtension("@adecore/ui");
  const lucide = besideComponents("lucide-react");
  speakComponents("ui", components.UI_RESOURCES);
  return extensionUiOf({
    createElement,
    components: { ...components, ...besideExtension("@adecore/ui/settings") },
    iconOf(name) {
      const icon = lucideIconOf(lucide, name);
      if (icon === null) {
        throw new Error(`Lucide has no icon named ${name}. Its names are at https://lucide.dev/icons`);
      }
      return icon;
    }
  });
}
function chartsModule() {
  const charts = besideExtension("@adecore/charts");
  speakComponents(charts.CHARTS_NAMESPACE, charts.CHARTS_RESOURCES);
  return charts;
}
function agentsUiModule() {
  speakComponents("ui", besideExtension("@adecore/ui").UI_RESOURCES);
  return besideExtension("@adecore/agents-react/chat/ui");
}
function react() {
  return fromProject("react");
}
function nodeContextOf(module) {
  nodeContext ??= module.createContext(null);
  return nodeContext;
}

// apps/server/src/extensions/test-dom.ts
var GIVE_UP_AFTER_NS = 3000000000;
var ASKED_AGAIN_TURNS = 200;
var SUSPENDED = "ruimte-suspended";
var PRESSABLE = 'button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"], summary, label';
var mounted = new Map;
var stepping = null;
async function step(module, work) {
  const before = stepping;
  const { promise, resolve } = Promise.withResolvers();
  stepping = promise;
  if (before !== null) {
    await before;
  }
  try {
    await stepAlone(module, work);
  } finally {
    if (stepping === promise) {
      stepping = null;
    }
    resolve();
  }
}
async function stepAlone(module, work) {
  const scope = globalThis;
  const before = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await module.act(async () => {
      await work();
    });
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = before;
  }
}
function turn(module) {
  return step(module, () => new Promise((resolve) => setImmediate(resolve)));
}
function diskTurn(module) {
  return step(module, () => stat("."));
}
async function drawn(work) {
  if (mounted.size === 0) {
    work();
    return;
  }
  await step(react(), work);
  for (const settled of [...mounted.values()]) {
    await settled();
  }
}
function unmountAll() {
  for (const unmount of [...mounted.keys()]) {
    unmount();
  }
}
function textOf(element) {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}
function namesOf(element) {
  return [element.getAttribute("aria-label") ?? "", textOf(element)].filter((name) => name !== "");
}
function fieldNamesOf(container, field) {
  const labels = [
    ...[...container.querySelectorAll("label[for]")].filter((label) => field.id !== "" && label.getAttribute("for") === field.id),
    ...(field.getAttribute("aria-labelledby") ?? "").split(/\s+/).flatMap((id) => [...container.querySelectorAll("[id]")].filter((each) => each.id === id)),
    ...[field.closest("label")].filter((label) => label !== null)
  ];
  return [field.getAttribute("placeholder") ?? "", field.name, field.getAttribute("aria-label") ?? "", ...labels.map(textOf)].filter((name) => name !== "");
}
function only(elements, sought, namesFor) {
  const innermost = elements.filter((element) => !elements.some((other) => other !== element && element.contains(other)));
  if (innermost.length > 1) {
    const each = innermost.map((element) => `<${element.tagName.toLowerCase()}> ${namesFor(element)[0] ?? ""}`);
    throw new Error(`${innermost.length} elements here go by ${sought}: ${each.join(", ")}. Name it in full, or hand over the element itself`);
  }
  return innermost[0] ?? null;
}
function findIn(container, text) {
  for (const among of [PRESSABLE, "*"]) {
    const elements = [...container.querySelectorAll(among)];
    for (const goes of [(name) => name === text, (name) => name.includes(text)]) {
      const found = only(elements.filter((element) => namesOf(element).some(goes)), text, namesOf);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}
function fieldIn(container, name) {
  const fields = [...container.querySelectorAll("input, textarea, select")];
  const named = (goes) => only(fields.filter((field) => fieldNamesOf(container, field).some(goes)), name, (field) => fieldNamesOf(container, field));
  return named((each) => each === name) ?? named((each) => each.includes(name));
}
async function settle(module, check, failure) {
  const started = Bun.nanoseconds();
  for (;; ) {
    let last = null;
    try {
      if (check() !== false) {
        return;
      }
    } catch (e) {
      last = e;
    }
    if (Bun.nanoseconds() - started > GIVE_UP_AFTER_NS) {
      throw last instanceof Error ? last : new Error(failure());
    }
    await turn(module);
  }
}
function stillSuspended() {
  return `It is still waiting for what it suspends on, after ${GIVE_UP_AFTER_NS / 1e9} seconds`;
}
function needsPage() {
  if (typeof document === "undefined") {
    throw new Error("render draws into a page: name the test file *.dom.test.tsx, and ruimte extension test gives it one");
  }
}
async function drawable(target, options) {
  if ("frame" in target) {
    throw new Error("A frame surface runs in its own page in Ruimte; render draws component surfaces");
  }
  if (typeof target === "object" && "component" in target && typeof target.component === "function") {
    const loaded = (await target.component()).default;
    const params = "node" in (options.props ?? {}) ? {} : { params: options.params };
    return [loaded, { ...params, ...options.context === undefined ? {} : { context: options.context }, ...options.props }];
  }
  return [
    target,
    {
      ...options.params === undefined ? {} : { params: options.params },
      ...options.context === undefined ? {} : { context: options.context },
      ...options.props
    }
  ];
}
async function render(target, options = {}, isAsking = () => false) {
  needsPage();
  const module = react();
  const { createRoot } = fromProject("react-dom/client");
  const [component, props] = await drawable(target, options);
  const container = document.createElement("div");
  const failure = { error: null };
  const first = { committed: false };
  const Committed = () => {
    module.useEffect(() => {
      first.committed = true;
    });
    return null;
  };

  class Boundary extends module.Component {
    static getDerivedStateFromError(error) {
      failure.error = error;
      return { failed: true };
    }
    render() {
      return this.state?.failed === true ? null : this.props.children;
    }
  }
  document.body.append(container);
  const root = createRoot(container, { onCaughtError: () => {
    return;
  } });
  const unmount = () => {
    if (mounted.delete(unmount)) {
      root.unmount();
      container.remove();
    }
  };
  const after = async () => {
    await turn(module);
    for (let turns = 0;turns < ASKED_AGAIN_TURNS && isAsking(); turns++) {
      await diskTurn(module);
    }
    await settle(module, () => failure.error !== null || container.querySelector(SUSPENDED) === null, stillSuspended);
    if (failure.error !== null) {
      const { error } = failure;
      failure.error = null;
      throw error;
    }
  };
  mounted.set(unmount, after);
  try {
    await step(module, () => root.render(module.createElement(Boundary, null, module.createElement(module.Suspense, { fallback: module.createElement(SUSPENDED) }, module.createElement(nodeContextOf(module).Provider, { value: options.node ?? null }, module.createElement(component, props)), module.createElement(Committed)))));
    await settle(module, () => failure.error !== null || first.committed, stillSuspended);
    await after();
  } catch (e) {
    unmount();
    throw e;
  }
  return {
    container,
    text: () => textOf(container),
    find: (text) => findIn(container, text),
    async click(target) {
      const element = typeof target === "string" ? findIn(container, target) : target;
      if (element === null) {
        throw new Error(`Nothing says ${target} here. The page says: ${textOf(container)}`);
      }
      const pressed = element.matches('[role="checkbox"], [role="switch"], [role="radio"]') ? element.closest("label") ?? element : element;
      await step(module, () => pressed.click());
      await after();
    },
    async type(target, text) {
      const field = typeof target === "string" ? fieldIn(container, target) : target;
      if (field === null || !("value" in field)) {
        throw new Error(`No field ${String(target)} here`);
      }
      if (field instanceof HTMLSelectElement) {
        const option = [...field.options].find((each) => textOf(each) === text || each.value === text);
        if (option === undefined) {
          throw new Error(`${String(target)} has no option ${text}. It has ${[...field.options].map(textOf).join(", ")}`);
        }
        await step(module, () => {
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(field, option.value);
          field.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await after();
        return;
      }
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      await step(module, () => {
        Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await after();
    },
    until: (check) => settle(module, check, () => `Still not so after ${GIVE_UP_AFTER_NS / 1e9} seconds. The page says: ${textOf(container)}`),
    unmount
  };
}

// apps/server/src/extensions/test-hosts.ts
import { existsSync as existsSync2 } from "fs";
import { join as join6, resolve as resolve2 } from "path";

// packages/contracts/src/extension-options.ts
function optionsOf(keys) {
  return keys;
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}
function distance(one, other) {
  const rows = [Array.from({ length: other.length + 1 }, (_, index) => index)];
  for (let x = 1;x <= one.length; x += 1) {
    const row = [x];
    for (let y = 1;y <= other.length; y += 1) {
      const same = one[x - 1] === other[y - 1];
      const swapped = x > 1 && y > 1 && one[x - 1] === other[y - 2] && one[x - 2] === other[y - 1];
      row.push(Math.min(rows[x - 1][y] + 1, row[y - 1] + 1, rows[x - 1][y - 1] + (same ? 0 : 1), swapped ? rows[x - 2][y - 2] + 1 : Number.POSITIVE_INFINITY));
    }
    rows.push(row);
  }
  return rows[one.length][other.length];
}
function closestOption(key, known) {
  const sought = key.toLowerCase();
  const near = known.map((option) => ({ option, off: distance(sought, option.toLowerCase()) })).filter(({ option, off }) => off <= Math.max(1, Math.floor(Math.min(key.length, option.length) / 3))).sort((a, b) => a.off - b.off);
  return near[0]?.option ?? null;
}
function unknownOptionMessage(what, at, key, known) {
  const meant = closestOption(key, known);
  const named = (option) => `"${[...at, option].join(".")}"`;
  return `${what} has no option ${named(key)}${meant === null ? "" : `, did you mean ${named(meant)}?`}`;
}
function optionProblem(what, given, known, at = []) {
  if (!isPlainObject(given)) {
    return null;
  }
  for (const [key, value] of Object.entries(given)) {
    if (value === undefined) {
      continue;
    }
    const nested = Object.hasOwn(known, key) ? known[key] : undefined;
    if (nested === undefined) {
      return unknownOptionMessage(what, at, key, Object.keys(known));
    }
    if (nested === true) {
      continue;
    }
    const problem = isListOf(nested) ? (Array.isArray(value) ? value : []).map((each, index) => optionProblem(what, each, nested[0], [...at, key, String(index)])).find((found) => found !== null) : optionProblem(what, value, nested, [...at, key]);
    if (problem !== null && problem !== undefined) {
      return problem;
    }
  }
  return null;
}
function isListOf(nested) {
  return Array.isArray(nested);
}
function assertOptions(what, given, known) {
  const problem = optionProblem(what, given, known);
  if (problem !== null) {
    throw new TypeError(problem);
  }
}
var settingOption = optionsOf({ value: true, label: true });
var settingField = {
  key: true,
  label: true,
  description: true,
  type: true,
  default: true,
  options: [settingOption],
  min: true,
  max: true,
  step: true
};
var projectField = optionsOf(settingField);
var extensionField = optionsOf({ ...settingField, scope: true });
var settingGroup = { title: true, description: true };
var projectGroup = optionsOf({ ...settingGroup, fields: [projectField] });
var extensionGroup = optionsOf({ ...settingGroup, fields: [extensionField] });
var printOptions = {
  theme: true,
  page: optionsOf({ size: true, orientation: true, margins: true }),
  css: true,
  title: true
};
var renderTarget = optionsOf({ file: true, component: true, props: true, html: true, node: true, nodes: true, view: true });
var title = { id: true, title: true };
var CLIENT_OPTIONS = {
  definePanel: [optionsOf({ ...title, icon: true, minWidth: true, component: true, frame: true })],
  defineSidebarCard: [optionsOf({ ...title, component: true })],
  defineView: [optionsOf({ ...title, icon: true, component: true, frame: true })],
  defineNode: [
    optionsOf({
      ...title,
      icon: true,
      size: { width: true, height: true },
      initialData: true,
      dataVersion: true,
      migrate: true,
      addFrom: true,
      component: true,
      frame: true
    })
  ],
  defineCanvasOverlay: [optionsOf({ id: true, component: true, space: true })],
  defineFileViewer: [optionsOf({ ...title, extensions: true, component: true })],
  defineMarkdownBlock: [optionsOf({ language: true, component: true })],
  defineOverlay: [optionsOf({ ...title, size: true, component: true })],
  defineToolResult: [optionsOf({ id: true, tools: true, component: true })],
  definePaletteSource: [optionsOf({ ...title, search: true })],
  defineDiffViewer: [optionsOf({ ...title, extensions: true, component: true })],
  defineLanguage: [optionsOf({ id: true, name: true, extensions: true, filenames: true, grammar: true })],
  defineEditorDecoration: [optionsOf({ id: true, provide: true })],
  defineFileIcon: [optionsOf({ extensions: true, path: true })],
  defineVoiceAction: [optionsOf({ id: true, description: true, parameters: true, run: true })],
  defineTemplate: [optionsOf({ ...title, icon: true, create: true })],
  defineCommand: [optionsOf({ ...title, run: true })],
  defineExtensionSettings: [
    optionsOf({
      component: true,
      keywords: true,
      section: optionsOf({
        group: true,
        after: true,
        icon: true,
        label: true,
        description: true,
        search: [{ id: true, label: true, description: true }]
      }),
      fields: [extensionField],
      groups: [extensionGroup],
      tabs: [optionsOf({ id: true, label: true, fields: [extensionField], groups: [extensionGroup], component: true })]
    })
  ],
  defineProjectSettings: [
    optionsOf({ ...title, description: true, icon: true, fields: [projectField], groups: [projectGroup] })
  ],
  defineAction: [optionsOf({ ...title, icon: true, shortcut: true, slots: true, run: true })],
  defineMenu: [optionsOf({ ...title, icon: true, slots: true, items: true })],
  defineWidget: [optionsOf({ id: true, slots: true, component: true })],
  useServer: [optionsOf({ reloadOn: true })],
  "host.busy": [optionsOf({ title: true, nodes: true, toast: true })],
  "host.notify": [null, optionsOf({ tone: true, action: { title: true, run: true } })],
  "host.saveFile": [optionsOf({ name: true, bytes: true, mime: true, announce: true })],
  "host.pickFile": [optionsOf({ extensions: true })],
  "host.render": [renderTarget, optionsOf({ ...printOptions, format: true, width: true, scale: true, signal: true })],
  "host.print": [renderTarget, optionsOf(printOptions)],
  "host.confirm": [optionsOf({ title: true, body: true, danger: true })],
  "host.prompt": [optionsOf({ title: true, placeholder: true, initial: true, masked: true })],
  "host.pick": [optionsOf({ title: true, items: true, label: true })]
};
var SERVER_OPTIONS = {
  onEvent: [null, null, { project: true }],
  defineAgentTool: [optionsOf({ id: true, description: true, parameters: true, run: true })],
  schedule: [optionsOf({ id: true, every: true, run: true })],
  defineTerminalProfile: [optionsOf({ ...title, icon: true, available: true, spawn: true })],
  defineLaunchSource: [optionsOf({ ...title, list: true, watch: true })],
  defineMachineSource: [optionsOf({ ...title, list: true, start: true })],
  defineNotificationChannel: [optionsOf({ ...title, deliver: true })],
  defineUiSource: [optionsOf({ id: true, description: true, parameters: true, read: true })],
  defineAgentProvider: [optionsOf({ id: true, name: true, protocol: true, spawn: true, models: true })],
  defineReference: [optionsOf({ ...title, list: true, read: true })],
  defineSlashCommand: [optionsOf({ name: true, description: true, run: true })],
  defineProblemSource: [optionsOf({ ...title })],
  "machine.linuxRuntime": [optionsOf({ arch: true })],
  "languageServers.add": [
    optionsOf({ name: true, command: true, args: true, env: true, languages: true, patterns: true })
  ]
};
var OPEN_ARTIFACT_OPTIONS = optionsOf({ version: true });
var STREAM_OPTIONS = optionsOf({ context: true, provider: true, signal: true });
function namedCall(path, [given]) {
  const { id } = path.startsWith("define") && isPlainObject(given) ? given : {};
  return typeof id === "string" ? `${path} ${id}` : path;
}
function withKnownOptions(side, api) {
  const held = { ...api };
  for (const [path, options] of Object.entries(side === "client" ? CLIENT_OPTIONS : SERVER_OPTIONS)) {
    const [area, name] = path.includes(".") ? path.split(".") : [null, path];
    const owner = area === null ? held : held[area] = { ...held[area] };
    const run = owner[name];
    owner[name] = (...args) => {
      options.forEach((known, index) => {
        if (known !== null) {
          assertOptions(namedCall(path, args), args[index], known);
        }
      });
      return run(...args);
    };
  }
  return held;
}
function optionsAt(schema, path) {
  const { type, shape, items, element, innerType, options } = schema._zod.def;
  const [step, ...rest] = path;
  if (type === "optional" || type === "nullable") {
    return optionsAt(innerType, path);
  }
  if (type === "union") {
    return [...new Set(options.flatMap((each) => optionsAt(each, path)))];
  }
  if (step === undefined) {
    return Object.keys(shape ?? {});
  }
  const inner = type === "array" ? element : type === "tuple" ? items?.[Number(step)] : shape?.[String(step)];
  return inner === undefined ? [] : optionsAt(inner, rest);
}
function withoutUndefined(value) {
  if (Array.isArray(value)) {
    return value.map(withoutUndefined);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).flatMap(([key, each]) => each === undefined ? [] : [[key, withoutUndefined(each)]]));
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function joinValues(array, separator = "|") {
  return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}

class Cached {
  constructor(getter) {
    this._getter = getter;
    this._value = undefined;
  }
  get value() {
    const getter = this._getter;
    if (getter !== undefined) {
      this._value = getter();
      this._getter = undefined;
    }
    return this._value;
  }
}
function cached(getter) {
  return new Cached(getter);
}
function nullish(input) {
  return input === null || input === undefined;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function rawShape(def) {
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
  return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
  Object.defineProperty(target, key, {
    get() {
      const value = getter();
      assignProp(this, key, value);
      return value;
    },
    enumerable: true,
    configurable: true
  });
}
function putProp(target, key, value) {
  if (key in target)
    assignProp(target, key, value);
  else
    target[key] = value;
}
function mirrorShape(target, source, keys, wrap) {
  const raw = sourceShape(source);
  for (const key of keys) {
    const desc = Object.getOwnPropertyDescriptor(raw, key);
    if (!desc.enumerable)
      continue;
    if (desc.get) {
      deferProp(target, key, () => {
        const value = source._zod.def.shape[key];
        return wrap ? wrap(value, key) : value;
      });
    } else
      putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
  }
}
function mirrorProps(target, source) {
  for (const key of Reflect.ownKeys(source)) {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    if (!desc.enumerable)
      continue;
    if (desc.get)
      deferProp(target, key, () => source[key]);
    else
      putProp(target, key, desc.value);
  }
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject2(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === undefined)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject2(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
var propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== undefined) {
    if (params?.error !== undefined)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function stringifyPrimitive(value) {
  if (typeof value === "bigint")
    return value.toString() + "n";
  if (typeof value === "string")
    return `"${value}"`;
  return `${value}`;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin !== undefined && shape[k]._zod.optout === "optional";
  });
}
var NUMBER_FORMAT_RANGES = /* @__PURE__ */ (() => ({
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-3.4028234663852886e38, 3.4028234663852886e38],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
var BIGINT_FORMAT_RANGES = {
  int64: [/* @__PURE__ */ BigInt("-9223372036854775808"), /* @__PURE__ */ BigInt("9223372036854775807")],
  uint64: [/* @__PURE__ */ BigInt(0), /* @__PURE__ */ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const newShape = {};
  mirrorShape(newShape, schema, maskedKeys(schema, mask));
  return clone(schema, mergeDefs(currDef, { shape: newShape, checks: [] }));
}
function maskedKeys(schema, mask) {
  const raw = sourceShape(schema);
  const keys = [];
  for (const key of Reflect.ownKeys(mask)) {
    if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) {
      throw new Error(`Unrecognized key: "${String(key)}"`);
    }
    if (mask[key])
      keys.push(key);
  }
  return keys;
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const omitted = new Set(maskedKeys(schema, mask));
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
  return clone(schema, mergeDefs(currDef, { shape: newShape, checks: [] }));
}
function extend(schema, shape) {
  if (!isPlainObject2(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = sourceShape(schema);
    for (const key of Reflect.ownKeys(shape)) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== undefined) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
  mirrorProps(newShape, shape);
  return newShape;
}
function safeExtend(schema, shape) {
  if (!isPlainObject2(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
  if (!b?._zod?.def) {
    throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
  }
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const newShape = {};
  mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
  mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
  const def = mergeDefs(a._zod.def, {
    shape: newShape,
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class, schema, mask, name = "partial") {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
  }
  const selected = mask ? new Set(maskedKeys(schema, mask)) : undefined;
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({ type: "optional", innerType: value })));
  return clone(schema, mergeDefs(schema._zod.def, { shape: newShape, checks: [] }));
}
function required(Class, schema, mask) {
  const selected = mask ? new Set(maskedKeys(schema, mask)) : undefined;
  const newShape = {};
  mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({ type: "nonoptional", innerType: value }));
  return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a;
    (_a = iss).path ?? (_a.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function sizeCaps(defChecks) {
  const caps = [];
  for (const ch of defChecks ?? []) {
    const d = ch._zod.def;
    if (!/_(length|size)$|_equals$/.test(d.check))
      break;
    const max = d.maximum ?? d.length ?? d.size;
    if (max >= 0)
      caps.push([max, ch]);
  }
  return caps;
}
function attachSchema(issues, start, inst) {
  var _a;
  for (let i = start;i < issues.length; i++) {
    (_a = issues[i]).schema ?? (_a.schema = inst);
  }
}
function finalizeIssue(iss, ctx, config) {
  var _a;
  const traits = iss.inst?._zod?.traits;
  if (traits?.has("$ZodType")) {
    if (traits.has("$ZodCheck"))
      (_a = iss).schema ?? (_a.schema = iss.inst);
    else
      iss.schema = iss.inst;
  }
  const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : undefined;
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
  const full = {};
  for (const k of Object.keys(iss)) {
    if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__")
      continue;
    full[k] = iss[k];
  }
  full.path ?? (full.path = []);
  full.message = message;
  if (ctx?.reportInput) {
    full.input = iss.input;
  }
  return full;
}
var highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
  const units = str.length;
  if (!highSurrogate.test(str))
    return units;
  let count = units;
  for (let i = 0;i < units - 1; i++) {
    if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
      count--;
      i++;
    }
  }
  return count;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function parsedType(data) {
  const t = typeof data;
  switch (t) {
    case "number": {
      return Number.isNaN(data) ? "nan" : "number";
    }
    case "object": {
      if (data === null) {
        return "null";
      }
      if (Array.isArray(data)) {
        return "array";
      }
      const obj = data;
      if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) {
        return obj.constructor.name;
      }
    }
  }
  return t;
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}
function members(proto, table) {
  for (const key in table) {
    const desc = Object.getOwnPropertyDescriptor(table, key);
    if (desc.get)
      Object.defineProperty(proto, key, { ...desc, enumerable: false });
    else
      defineBound(proto, key, desc.value);
  }
}
function own(inst, key, value, enumerable = true) {
  Object.defineProperty(inst, key, { configurable: true, writable: true, enumerable, value });
  return value;
}
function hide(inst, key, value) {
  return own(inst, key, value, false);
}
// @__NO_SIDE_EFFECTS__
function derived(computes, table) {
  for (const key in computes) {
    const compute = computes[key];
    Object.defineProperty(table, key, {
      configurable: true,
      enumerable: true,
      get() {
        return own(this, key, compute(this));
      },
      set(value) {
        own(this, key, value);
      }
    });
  }
  return table;
}
function defineBound(proto, key, fn) {
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      return this == null ? fn : own(this, key, fn.bind(this));
    },
    set(value) {
      own(this, key, value);
    }
  });
}
function claim(inst, sentinel) {
  const proto = Object.getPrototypeOf(inst);
  return sentinel in proto ? undefined : proto;
}
var installing;
var broke = false;
var breaker = {
  configurable: true,
  get() {
    broke = true;
    return;
  }
};
function defineLazyInternal(inst, key, compute) {
  const proto = Object.getPrototypeOf(inst._zod);
  if (key in proto && installing !== inst._zod) {
    installing = undefined;
    return;
  }
  installing = inst._zod;
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      Object.defineProperty(this, key, breaker);
      const outer = broke;
      broke = false;
      try {
        const value = compute(this);
        if (broke)
          delete this[key];
        else
          Object.defineProperty(this, key, { configurable: true, writable: true, value });
        broke = broke || outer;
        return value;
      } catch (err) {
        delete this[key];
        broke = broke || outer;
        throw err;
      }
    },
    set(value) {
      Object.defineProperty(this, key, { configurable: true, writable: true, value });
    }
  });
}
function installLazyProp(inst, key, make, enumerable) {
  const proto = claim(inst, key);
  if (!proto)
    return;
  Object.defineProperty(proto, key, {
    configurable: true,
    get() {
      const desc = { configurable: true, writable: true, enumerable, value: undefined };
      Object.defineProperty(this, key, desc);
      desc.value = make(this);
      Object.defineProperty(this, key, desc);
      return desc.value;
    },
    set(value) {
      Object.defineProperty(this, key, { configurable: true, writable: true, enumerable, value });
    }
  });
}
var CONSTANT_CATCH = "~constantCatch";
function constantCatch(value) {
  const fn = () => value;
  fn[CONSTANT_CATCH] = true;
  return fn;
}

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/core.js
var _a;
var _zodDesc = { value: undefined, enumerable: false };
var _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
  const E = _E;
  if (E) {
    const saved = E.stackTraceLimit;
    if (typeof saved === "number") {
      try {
        E.stackTraceLimit = 0;
      } catch {
        _E = null;
        return new Definition;
      }
      try {
        return new Definition;
      } finally {
        E.stackTraceLimit = saved;
      }
    }
  }
  return new Definition;
}
// @__NO_SIDE_EFFECTS__
function $constructor(name, initializer, proto, params) {
  const zodProto = {};
  function Internals(def) {
    this.def = def;
    this.constr = _;
    this.traits = new Set;
  }
  Internals.prototype = zodProto;
  const protoMembers = proto;
  const initialized = protoMembers && new WeakSet;
  function init(inst, def) {
    if (!inst._zod) {
      _zodDesc.value = new Internals(def);
      try {
        Object.defineProperty(inst, "_zod", _zodDesc);
      } finally {
        _zodDesc.value = undefined;
      }
    } else if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer(inst, def);
    if (initialized) {
      const own = Object.getPrototypeOf(inst);
      const ctorProto = inst._zod.constr.prototype;
      let up = own;
      while (up && up !== ctorProto)
        up = Object.getPrototypeOf(up);
      const target = up ?? own;
      if (!initialized.has(target)) {
        initialized.add(target);
        members(target, protoMembers);
      }
    }
    const proto = _.prototype;
    for (const k in proto) {
      if (!Object.prototype.hasOwnProperty.call(proto, k))
        continue;
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;

  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    const inst = params?.Parent ? newError(Definition) : this;
    init(inst, def);
    const deferred = inst._zod.deferred;
    if (deferred) {
      for (const fn of deferred) {
        fn();
      }
      inst._zod.deferred = undefined;
    }
    const pp = globalThis.__zod_globalConfig?.postProcessor;
    if (pp)
      pp(inst);
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}

class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a = globalThis).__zod_globalConfig ?? (_a.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  if (newConfig)
    Object.assign(globalConfig, newConfig);
  return globalConfig;
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/errors.js
function _getMessage() {
  const internals = this._zod;
  internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
  return internals.message;
}
function _setMessage(value) {
  this._zod.message = value;
}
var _messageDesc = {
  get: _getMessage,
  set: _setMessage,
  enumerable: true,
  configurable: true
};
var _issuesDesc = { value: undefined, enumerable: false };
var _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
var initializer = (inst, def) => {
  inst.name = "$ZodError";
  _issuesDesc.value = def;
  Object.defineProperty(inst, "issues", _issuesDesc);
  _issuesDesc.value = undefined;
  Object.defineProperty(inst, "message", _messageDesc);
  const proto = Object.getPrototypeOf(inst);
  if (!_installedToString.has(proto)) {
    _installedToString.add(proto);
    Object.defineProperty(proto, "toString", {
      configurable: true,
      enumerable: false,
      get() {
        const value = () => this.message;
        Object.defineProperty(this, "toString", { value, configurable: true, writable: true });
        return value;
      },
      set(value) {
        Object.defineProperty(this, "toString", { value, configurable: true, writable: true });
      }
    });
  }
};
var $ZodError = $constructor("$ZodError", initializer);
var $ZodRealError = $constructor("$ZodError", initializer, undefined, {
  Parent: Error
});
function node(obj, key, make) {
  if (!Object.prototype.hasOwnProperty.call(obj, key)) {
    if (key === "__proto__") {
      Object.defineProperty(obj, key, { value: make(), writable: true, enumerable: true, configurable: true });
    } else {
      obj[key] = make();
    }
  }
  return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error.issues) {
    if (sub.path.length > 0) {
      node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error, mapper = (issue) => issue.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error, path = []) => {
    for (const issue of error.issues) {
      if (issue.code === "invalid_union" && issue.errors.length) {
        issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
      } else if (issue.code === "invalid_key") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else if (issue.code === "invalid_element") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else {
        const fullpath = [...path, ...issue.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (el === "_errors") {
              if (terminal)
                curr._errors.push(mapper(issue));
              i++;
              continue;
            }
            if (!Object.prototype.hasOwnProperty.call(curr, el)) {
              Object.defineProperty(curr, el, {
                value: { _errors: [] },
                enumerable: true,
                writable: true,
                configurable: true
              });
            }
            const node = curr[el];
            if (terminal) {
              node._errors.push(mapper(issue));
            }
            curr = node;
            i++;
          }
        }
      }
    }
  };
  processError(error);
  return fieldErrors;
}

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
  return { callee: params?.callee ?? callee, Err: params?.Err };
}
var _parse = (_Err) => {
  const fn = (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
    const result = schema._zod.run({ value, issues: [] }, ctx);
    if (result instanceof Promise) {
      throw new $ZodAsyncError;
    }
    if (result.issues.length) {
      const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
      captureStackTrace(e, _params?.callee ?? fn);
      throw e;
    }
    return result.value;
  };
  return fn;
};
var _parseAsync = (_Err) => {
  const fn = async (schema, value, _ctx, params) => {
    const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
    let result = schema._zod.run({ value, issues: [] }, ctx);
    if (result instanceof Promise)
      result = await result;
    if (result.issues.length) {
      const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
      captureStackTrace(e, params?.callee ?? fn);
      throw e;
    }
    return result.value;
  };
  return fn;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length ? failure(_Err, result.issues, ctx) : { success: true, data: result.value };
};
function failure(Err, issues, ctx) {
  let error;
  return {
    success: false,
    get error() {
      if (!error) {
        error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
        issues = undefined;
        ctx = undefined;
      }
      return error;
    },
    set error(e) {
      error = e;
      issues = undefined;
      ctx = undefined;
    }
  };
}
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? failure(_Err, result.issues, ctx) : { success: true, data: result.value };
};
var COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
var COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
var validate = (schema, value, _ctx) => {
  const validator = schema._zod.bag.validator;
  if (validator !== undefined) {
    if (validator(value) !== COMPILE_INVALID)
      return true;
    if (validator.definite === true && _ctx === undefined)
      return false;
  }
  return validateFallback(schema, value, _ctx);
};
function validateFallback(schema, value, _ctx) {
  const ctx = _ctx ? { ..._ctx, async: false, abortEarly: true } : { async: false, abortEarly: true };
  const fallbackRun = schema._zod.bag.fallbackRun;
  let result;
  if (fallbackRun) {
    ctx[COMPILE_FALLBACK] = true;
    result = fallbackRun({ value, issues: [] }, ctx);
  } else {
    result = schema._zod.run({ value, issues: [] }, ctx);
  }
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length === 0;
}
var validateAsync = async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true, abortEarly: true } : { async: true, abortEarly: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length === 0;
};
var _encode = (_Err) => {
  const parse = _parse(_Err);
  const fn = (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
    return parse(schema, value, ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _decode = (_Err) => {
  const parse = _parse(_Err);
  const fn = (schema, value, _ctx, _params) => {
    return parse(schema, value, _ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _encodeAsync = (_Err) => {
  const parseAsync = _parseAsync(_Err);
  const fn = async (schema, value, _ctx, _params) => {
    const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
    return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _decodeAsync = (_Err) => {
  const parseAsync = _parseAsync(_Err);
  const fn = async (schema, value, _ctx, _params) => {
    return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
  };
  return fn;
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/regexes.js
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
  return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
var uuid = (version) => {
  if (!version)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
var email = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
  return new RegExp(_emoji, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
function anchor(source) {
  return new RegExp(`^${source}$`);
}
var date = /* @__PURE__ */ anchor(dateSource);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
  const opts = ["Z"];
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const qualified = `${timeSource({ precision: args.precision, seconds: true })}(?:${opts.join("|")})`;
  const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var anyString = /^[\s\S]{0,}$/;
var integer = /^-?\d+$/;
var number = /^-?\d+(?:\.\d+)?$/;
var boolean = /^(?:true|false)$/i;
var _null = /^null$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/checks.js
var $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a = inst._zod).onattach ?? (_a.onattach = []);
});
var _whenHasLength = (payload) => {
  const val = payload.value;
  return !nullish(val) && val.length !== undefined;
};
var numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
var $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin: numericOriginMap[typeof payload.value] ?? origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin: numericOriginMap[typeof payload.value] ?? origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units > def.maximum ? codePointLength(input) : units;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
  inst._zod.check = (payload) => {
    const input = payload.value;
    const units = input.length;
    const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a, _b;
  $ZodCheck.init(inst, def);
  if (def.pattern)
    (_a = inst._zod).check ?? (_a.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/doc.js
class Doc {
  constructor(args = [], closed = {}) {
    this.content = [];
    this.indent = 0;
    this.args = args;
    this.closed = closed;
  }
  indented(fn) {
    this.indent += 1;
    try {
      fn(this);
    } finally {
      this.indent -= 1;
    }
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split(`
`).filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const content = this?.content ?? [``];
    const factory = new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {
${content.join(`
`)}
};`);
    return factory(...Object.values(this.closed));
  }
}

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/versions.js
var version = {
  major: 4,
  minor: 6,
  patch: 7
};

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/schemas.js
var $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const defChecks = inst._zod.def.checks;
  const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks, ctx) => {
      if (payload.memo)
        return payload;
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError;
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            attachSchema(payload.issues, currLen, inst);
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          attachSchema(payload.issues, currLen, inst);
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary) => {
            return handleCanaryResult(canary, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return result.then((result) => runChecks(result, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
}, {
  get "~standard"() {
    return hide(this, "~standard", standardProps(this));
  },
  set "~standard"(value) {
    own(this, "~standard", value);
  }
});
var toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync2(inst, value) {
  const ctx = { async: true };
  return toStandardResult(await inst._zod.run({ value, issues: [] }, ctx), ctx);
}
function standardProps(inst) {
  return {
    validate: (value) => {
      const ctx = { async: false };
      try {
        const r = inst._zod.run({ value, issues: [] }, ctx);
        if (!(r instanceof Promise))
          return toStandardResult(r, ctx);
      } catch (_) {}
      return validateAsync2(inst, value);
    },
    vendor: "zod",
    version: 1
  };
}
var $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = def.pattern ?? anyString;
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_) {}
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
var $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
var $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === undefined)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid(v));
  } else
    def.pattern ?? (def.pattern = uuid());
  $ZodStringFormat.init(inst, def);
});
var $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
var URL_BAD_FORMAT = 1;
var URL_UNPARSEABLE = 2;
function canParseURL(input) {
  try {
    if (typeof URL !== "undefined" && typeof URL.canParse === "function")
      return URL.canParse(input);
    new URL(input);
    return true;
  } catch {
    return false;
  }
}
function validateURL(trimmed, def) {
  if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) {
    return canParseURL(trimmed) || URL_UNPARSEABLE;
  }
  return parseURLObject(trimmed, def);
}
function parseURLObject(trimmed, def) {
  if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) {
    return URL_BAD_FORMAT;
  }
  try {
    if (typeof URL !== "undefined") {
      const URLStatic = URL;
      if (typeof URLStatic.parse === "function")
        return URLStatic.parse(trimmed) ?? URL_UNPARSEABLE;
    }
    return new URL(trimmed);
  } catch {
    return URL_UNPARSEABLE;
  }
}
var asciiTabOrNewline = /[\t\n\r]/g;
function stripTabAndNewline(value) {
  return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
  hostname.lastIndex = 0;
  return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
  protocol.lastIndex = 0;
  return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
var $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      const url = validateURL(trimmed, def);
      if (url === URL_BAD_FORMAT) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid URL format",
          input: payload.value,
          inst,
          continue: !def.abort
        });
        return;
      }
      if (url === URL_UNPARSEABLE) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          input: payload.value,
          inst,
          continue: !def.abort
        });
        return;
      }
      if (url === true) {
        payload.value = stripTabAndNewline(trimmed);
        return;
      }
      if (def.hostname && !urlHostnameOk(url, def.hostname)) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid hostname",
          pattern: def.hostname.source,
          input: payload.value,
          inst,
          continue: !def.abort
        });
      }
      if (def.protocol && !urlProtocolOk(url, def.protocol)) {
        payload.issues.push({
          code: "invalid_format",
          format: "url",
          note: "Invalid protocol",
          pattern: def.protocol.source,
          input: payload.value,
          inst,
          continue: !def.abort
        });
      }
      payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  if (def.length !== undefined && (!Number.isInteger(def.length) || def.length < 1))
    throw new Error(`Invalid nanoid length: ${def.length}`);
  def.pattern ?? (def.pattern = def.length === undefined ? nanoid : nanoidOfLength(def.length));
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
var $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
var $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date);
  $ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration);
  $ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
});
var ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
  if (!ipv6Alphabet.test(value))
    return false;
  return canParseURL(`http://[${value}]`);
}
var $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (!isValidIPv6(payload.value)) {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
  const parts = value.split("/");
  if (parts.length !== 2)
    return false;
  const [address, prefix] = parts;
  if (!prefix)
    return false;
  const prefixNum = Number(prefix);
  if (`${prefixNum}` !== prefix)
    return false;
  if (prefixNum < 0 || prefixNum > 128)
    return false;
  return isValidIPv6(address);
}
var $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (!isValidCIDRv6(payload.value)) {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
var base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
var $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64Charset);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
  if (!base64urlCharset.test(data))
    return false;
  const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return isValidBase64(padded);
}
var $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64urlCharset);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
var $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = number;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : undefined : undefined;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
var $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
var $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodNull = /* @__PURE__ */ $constructor("$ZodNull", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = _null;
  inst._zod.values = new Set([null]);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (input === null)
      return payload;
    payload.issues.push({
      expected: "null",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
function capSize(inst, size) {
  const caps = sizeCaps(inst._zod.def.checks);
  if (!caps.length)
    return;
  const cap = Math.min(...caps.map((c) => c[0]));
  const parse = inst._zod.parse;
  inst._zod.parse = (payload, ctx) => {
    const n = size(payload.value);
    if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
      for (const [max, ch] of sizeCaps(inst._zod.def.checks)) {
        if (n > max && ch._zod.def.when(payload)) {
          const start = payload.issues.length;
          ch._zod.check(payload);
          payload.issues[start].continue = false;
          attachSchema(payload.issues, start, inst);
          return payload;
        }
      }
    }
    return parse(payload, ctx);
  };
}
var arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
var $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
    const proms = [];
    const abortEarly = ctx?.abortEarly;
    for (let i = 0;i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result) => handleArrayResult(result, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
        if (abortEarly && result.issues.length !== 0 && aborted(result))
          break;
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
  capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
  const isPresent = key in input;
  const isOptionalOut = optout === "optional";
  if (!isPresent && isOptionalOut && optin === "optional") {
    return;
  }
  if (result.issues.length) {
    if (optin !== undefined && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && optin === undefined) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: undefined,
        path: [key]
      });
    }
    return;
  }
  if (result.value === undefined) {
    if (isPresent || optin === "defaulted" && !isOptionalOut) {
      final.value[key] = undefined;
    }
  } else {
    final.value[key] = result.value;
  }
}
var NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  const ownSymbols = Object.getOwnPropertySymbols(def.shape);
  const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
  const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
  for (const k of allKeys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    allKeys,
    symbolKeys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t = _catchall.def.type;
  const optin = _catchall.optin;
  const optout = _catchall.optout;
  let seen = 0;
  for (const key in input) {
    if (abortEarly && payload.issues.length !== seen) {
      if (aborted(payload, seen))
        break;
      seen = payload.issues.length;
    }
    if (keySet.has(key))
      continue;
    if (key === "__proto__") {
      if (t === "never")
        unrecognized.push(key);
      continue;
    }
    if (t === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx);
    if (r instanceof Promise) {
      proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
    } else {
      handlePropertyResult(r, payload, key, input, optin, optout);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst,
      continue: true
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
var $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  const sh = desc?.get ? desc.get.raw : def.shape ?? {};
  if (sh) {
    const get = () => {
      const newSh = { ...sh };
      Object.defineProperty(def, "shape", { value: newSh });
      get.raw = newSh;
      return newSh;
    };
    get.raw = sh;
    Object.defineProperty(def, "shape", { get });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazyInternal(inst, "propValues", (zod) => {
    const shape = zod.def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        if (!Object.prototype.hasOwnProperty.call(propValues, key)) {
          assignProp(propValues, key, new Set);
        }
        for (const v of field.values)
          propValues[key].add(v);
        if (field.optin !== undefined)
          propValues[key].add(undefined);
      }
    }
    return propValues;
  });
  const isObject2 = isObject;
  const catchall = def.catchall;
  let value;
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
    const proms = [];
    const shape = value.shape;
    const abortEarly = ctx?.abortEarly;
    let seen = payload.issues.length;
    for (const key of value.allKeys) {
      if (abortEarly && payload.issues.length !== seen) {
        if (aborted(payload, seen))
          break;
        seen = payload.issues.length;
      }
      if (key === "__proto__")
        continue;
      const el = shape[key];
      const optin = el._zod.optin;
      const optout = el._zod.optout;
      const r = el._zod.run({ value: input[key], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
      } else {
        handlePropertyResult(r, payload, key, input, optin, optout);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
  };
});
var $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const memo = globalConfig.memoizer;
  const generateFastpass = (shape) => {
    const normalized = _normalized.value;
    const syms = normalized.symbolKeys;
    const doc = new Doc(["payload", "ctx"], { shape, inst, memo, syms });
    const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
    doc.write(`const input = payload.value;`);
    const ids = Object.create(null);
    let counter = 0;
    for (const key of normalized.allKeys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
    for (const key of normalized.allKeys) {
      if (key === "__proto__")
        continue;
      const id = ids[key];
      const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
      const isPresent = `${k} in input`;
      const schema = shape[key];
      const optin = schema?._zod?.optin;
      const isOptionalIn = optin !== undefined;
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(k)};`);
      if (isOptionalIn && isOptionalOut) {
        const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
        doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
        if (optin === "defaulted") {
          doc.write(`newResult[${k}] = ${id}.value;`);
        } else {
          doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
        }
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    return doc.compile();
  };
  let fastpass;
  const isObject2 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval2 = allowsEval;
  const fastEnabled = jit && allowsEval2.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
    }
    return superParse(payload, ctx);
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
var $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== undefined) ? "optional" : undefined);
  defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : undefined);
  defineLazyInternal(inst, "values", (zod) => {
    if (zod.def.options.every((o) => o._zod.values)) {
      return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return;
  });
  defineLazyInternal(inst, "pattern", (zod) => {
    if (zod.def.options.every((o) => o._zod.pattern)) {
      const patterns = zod.def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results) => {
      return handleUnionResults(results, payload, inst, ctx);
    });
  };
});
function discriminatorMap(def) {
  const map = new Map;
  for (const option of def.options) {
    const values = option._zod.propValues?.[def.discriminator];
    if (!values || values.size === 0)
      throw new Error(`Invalid discriminated union option at index "${def.options.indexOf(option)}"`);
    for (const value of values) {
      if (map.has(value)) {
        if (value !== undefined)
          throw new Error(`Duplicate discriminator value "${String(value)}"`);
        map.set(value, null);
      } else {
        map.set(value, option);
      }
    }
  }
  return map;
}
var $ZodDiscriminatedUnion = /* @__PURE__ */ $constructor("$ZodDiscriminatedUnion", (inst, def) => {
  def.inclusive = false;
  $ZodUnion.init(inst, def);
  const _super = inst._zod.parse;
  defineLazyInternal(inst, "propValues", (zod) => {
    const propValues = {};
    let undefinedCount = 0;
    for (const option of zod.def.options) {
      const pv = option._zod.propValues;
      if (!pv || Object.keys(pv).length === 0)
        throw new Error(`Invalid discriminated union option at index "${zod.def.options.indexOf(option)}"`);
      if (pv[zod.def.discriminator]?.has(undefined))
        undefinedCount++;
      for (const [k, v] of Object.entries(pv)) {
        if (!Object.prototype.hasOwnProperty.call(propValues, k)) {
          assignProp(propValues, k, new Set);
        }
        for (const val of v) {
          propValues[k].add(val);
        }
      }
    }
    if (!zod.def.unionFallback && undefinedCount > 1)
      propValues[zod.def.discriminator]?.delete(undefined);
    return propValues;
  });
  def.options.forEach((option, i) => {
    const propShape = rawShape(option._zod.def);
    if (propShape && !Object.prototype.hasOwnProperty.call(propShape, def.discriminator)) {
      throw new Error(`Invalid discriminated union option at index "${i}"`);
    }
  });
  const disc = cached(() => discriminatorMap(def));
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isObject(input)) {
      payload.issues.push({
        code: "invalid_type",
        expected: "object",
        input,
        inst
      });
      return payload;
    }
    const value = input?.[def.discriminator];
    const opt = disc.value.get(value);
    if (opt && (value !== undefined || ctx.direction !== "backward")) {
      return opt._zod.run(payload, ctx);
    }
    if (def.unionFallback || ctx.direction === "backward") {
      return _super(payload, ctx);
    }
    payload.issues.push({
      code: "invalid_union",
      errors: [],
      note: "No matching discriminator",
      discriminator: def.discriminator,
      options: Array.from(disc.value.keys()).filter((value) => disc.value.get(value) !== null),
      input,
      path: [def.discriminator],
      inst
    });
    return payload;
  };
});
var $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left, right]) => {
        return handleIntersectionResults(payload, left, right);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject2(a) && isPlainObject2(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    if (Object.prototype.hasOwnProperty.call(newObj, "__proto__"))
      delete newObj.__proto__;
    for (const key of sharedKeys) {
      if (key === "__proto__")
        continue;
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0;index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = new Map;
  let unrecIssue;
  const keyIssues = new Map;
  const collect = (iss, side) => {
    let keys;
    if (iss.code === "unrecognized_keys" && !iss.path?.length) {
      unrecIssue ?? (unrecIssue = iss);
      keys = iss.keys;
    } else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
      const k = String(iss.path[0]);
      if (!keyIssues.has(k))
        keyIssues.set(k, iss);
      keys = [k];
    } else {
      return false;
    }
    for (const k of keys) {
      if (!unrecKeys.has(k))
        unrecKeys.set(k, {});
      unrecKeys.get(k)[side] = true;
    }
    return true;
  };
  for (const iss of left.issues) {
    if (!collect(iss, "l"))
      result.issues.push(iss);
  }
  for (const iss of right.issues) {
    if (!collect(iss, "r"))
      result.issues.push(iss);
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length) {
    const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
    if (aggregated.length)
      result.issues.push({ ...unrecIssue, keys: aggregated });
    for (const k of bothKeys) {
      if (!aggregated.includes(k) && keyIssues.has(k))
        result.issues.push(keyIssues.get(k));
    }
  }
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    if (aborted(result))
      return result;
    throw new Error(`Unmergable intersection. Error path: ` + `${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
var $ZodTuple = /* @__PURE__ */ $constructor("$ZodTuple", (inst, def) => {
  $ZodType.init(inst, def);
  const items = def.items;
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        input,
        inst,
        expected: "tuple",
        code: "invalid_type"
      });
      return payload;
    }
    payload.value = memo ? memo.alloc(inst, payload, [], ctx) : [];
    const proms = [];
    const optinStart = getTupleOptStart(items, "optin");
    const optoutStart = getTupleOptStart(items, "optout");
    if (!def.rest) {
      if (input.length < optinStart) {
        payload.issues.push({
          code: "too_small",
          minimum: optinStart,
          inclusive: true,
          input,
          inst,
          origin: "array"
        });
        return payload;
      }
      if (input.length > items.length) {
        payload.issues.push({
          code: "too_big",
          maximum: items.length,
          inclusive: true,
          input,
          inst,
          origin: "array"
        });
      }
    }
    const itemResults = new Array(items.length);
    const abortEarly = def.rest ? ctx?.abortEarly : undefined;
    let itemAborted = false;
    for (let i = 0;i < items.length; i++) {
      const r = items[i]._zod.run({ value: input[i], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((rr) => {
          itemResults[i] = rr;
        }));
      } else {
        itemResults[i] = r;
        if (abortEarly && !itemAborted && r.issues.length)
          itemAborted = aborted(r);
      }
    }
    if (def.rest && !itemAborted) {
      let i = items.length - 1;
      const rest = input.slice(items.length);
      let seen = payload.issues.length;
      for (const el of rest) {
        if (abortEarly && payload.issues.length !== seen) {
          if (aborted(payload, seen))
            break;
          seen = payload.issues.length;
        }
        i++;
        const result = def.rest._zod.run({ value: el, issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((r) => handleTupleResult(r, payload, i)));
        } else {
          handleTupleResult(result, payload, i);
        }
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => handleTupleResults(itemResults, payload, items, input, optoutStart));
    }
    return handleTupleResults(itemResults, payload, items, input, optoutStart);
  };
});
function getTupleOptStart(items, key) {
  for (let i = items.length - 1;i >= 0; i--) {
    const omittable = key === "optin" ? items[i]._zod.optin !== undefined : items[i]._zod.optout === "optional";
    if (!omittable)
      return i + 1;
  }
  return 0;
}
function handleTupleResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
function handleTupleResults(itemResults, final, items, input, optoutStart) {
  for (let i = 0;i < items.length; i++) {
    const r = itemResults[i];
    const isPresent = i < input.length;
    if (!isPresent && i >= optoutStart && items[i]._zod.optin === "optional") {
      final.value.length = i;
      break;
    }
    if (r.issues.length) {
      if (!isPresent && i >= optoutStart) {
        final.value.length = i;
        break;
      }
      final.issues.push(...prefixIssues(i, r.issues));
    }
    final.value[i] = r.value;
  }
  for (let i = final.value.length - 1;i >= input.length; i--) {
    if (items[i]._zod.optout === "optional" && final.value[i] === undefined) {
      final.value.length = i;
    } else {
      break;
    }
  }
  return final;
}
var $ZodRecord = /* @__PURE__ */ $constructor("$ZodRecord", (inst, def) => {
  $ZodType.init(inst, def);
  const memo = globalConfig.memoizer;
  memo?.attach(inst);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isPlainObject2(input)) {
      payload.issues.push({
        expected: "record",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    const values = def.keyType._zod.values;
    if (values && !def.partial) {
      payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
      const recordKeys = new Set;
      for (const key of values) {
        if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
          recordKeys.add(typeof key === "number" ? key.toString() : key);
          if (key === "__proto__")
            continue;
          const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
          if (keyResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (keyResult.issues.length) {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
            continue;
          }
          const outKey = keyResult.value;
          if (outKey === "__proto__")
            continue;
          const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
          if (result instanceof Promise) {
            proms.push(result.then((result) => {
              if (result.issues.length) {
                payload.issues.push(...prefixIssues(key, result.issues));
              }
              payload.value[outKey] = result.value;
            }));
          } else {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }
        }
      }
      let unrecognized;
      for (const key in input) {
        if (!recordKeys.has(key)) {
          if (def.mode === "loose") {
            if (key === "__proto__")
              continue;
            payload.value[key] = input[key];
          } else {
            unrecognized = unrecognized ?? [];
            unrecognized.push(key);
          }
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized,
          continue: true
        });
      }
    } else {
      payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
      let unrecognized;
      for (const key of Reflect.ownKeys(input)) {
        if (key === "__proto__")
          continue;
        if (!Object.prototype.propertyIsEnumerable.call(input, key))
          continue;
        let keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
        if (keyResult instanceof Promise) {
          throw new Error("Async schemas not supported in object keys currently");
        }
        const checkNumericKey = typeof key === "string" && number.test(key) && keyResult.issues.length;
        if (checkNumericKey) {
          const retryResult = def.keyType._zod.run({ value: Number(key), issues: [] }, ctx);
          if (retryResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (retryResult.issues.length === 0) {
            keyResult = retryResult;
          }
        }
        if (keyResult.issues.length) {
          if (def.mode === "loose") {
            payload.value[key] = input[key];
          } else if (values) {
            unrecognized = unrecognized ?? [];
            unrecognized.push(key);
          } else {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
          }
          continue;
        }
        const outKey = keyResult.value;
        if (outKey === "__proto__")
          continue;
        const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((result) => {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }));
        } else {
          if (result.issues.length) {
            payload.issues.push(...prefixIssues(key, result.issues));
          }
          payload.value[outKey] = result.value;
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized,
          continue: true
        });
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
var $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  defineLazyInternal(inst, "pattern", (zod) => {
    const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
    return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
  });
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodLiteral = /* @__PURE__ */ $constructor("$ZodLiteral", (inst, def) => {
  $ZodType.init(inst, def);
  const values = new Set(def.values);
  inst._zod.values = values;
  defineLazyInternal(inst, "pattern", (zod) => {
    const vals = zod.def.values;
    return new RegExp(vals.length ? `^(${vals.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$` : "^[^\\s\\S]$");
  });
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (values.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values: def.values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  globalConfig.memoizer?.guard(inst);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output) => {
        payload.value = output;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError;
    }
    payload.value = _out;
    return payload;
  };
});
function handleOptionalResult(payload, result) {
  payload.value = result.issues.length ? undefined : result.value;
  return payload;
}
var $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
  inst._zod.optout = "optional";
  defineLazyInternal(inst, "values", (zod) => {
    const values = zod.def.innerType._zod.values;
    return values ? new Set([...values, undefined]) : undefined;
  });
  defineLazyInternal(inst, "pattern", (zod) => {
    const pattern = zod.def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === undefined) {
      if (def.innerType._zod.optin !== "defaulted")
        return payload;
      const result = def.innerType._zod.run({ value: payload.value, issues: [] }, ctx);
      if (result instanceof Promise)
        return result.then((result) => handleOptionalResult(payload, result));
      return handleOptionalResult(payload, result);
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
  defineLazyInternal(inst, "pattern", (zod) => {
    const pattern = zod.def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : undefined;
  });
  defineLazyInternal(inst, "values", (zod) => {
    return zod.def.innerType._zod.values ? new Set([...zod.def.innerType._zod.values, null]) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "defaulted";
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleDefaultResult(result, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === undefined) {
    payload.value = def.defaultValue;
  }
  return payload;
}
var $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "defaulted";
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => {
    const v = zod.def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== undefined)) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleNonOptionalResult(result, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === undefined) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
function handleCatchResult(payload, result, def, ctx) {
  if (!result.issues.length) {
    payload.value = result.value;
    if (result.memo)
      payload.memo = true;
    return payload;
  }
  payload.value = def.catchValue({
    ...result,
    value: payload.value,
    error: {
      issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
    },
    input: payload.value
  });
  return payload;
}
var $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run({ value: payload.value, issues: [] }, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleCatchResult(payload, result, def, ctx));
    }
    return handleCatchResult(payload, result, def, ctx);
  };
});
var $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
  defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
  defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right) => handlePipeResult(right, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left) => handlePipeResult(left, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues }, ctx);
}
var $ZodPreprocess = /* @__PURE__ */ $constructor("$ZodPreprocess", (inst, def) => {
  $ZodPipe.init(inst, def);
});
var $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
  defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
  defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
  defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  if (!payload.memo)
    payload.value = Object.freeze(payload.value);
  return payload;
}
var $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r) => handleRefineResult(r, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      path: [...inst._zod.def.path ?? []],
      continue: !inst._zod.def.abort
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/memoizer.js
class $ZodCyclicError extends Error {
  constructor() {
    super(`Cannot parse a reference cycle that closes through a transform`);
    this.name = "ZodCyclicError";
  }
}
var STATE = "~memo";
var NO_ISSUES = [];
function isRef2(value) {
  return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
  return issues.map((iss) => iss.path ? { ...iss, path: iss.path.slice() } : { ...iss });
}
var recursive = /* @__PURE__ */ new WeakMap;
var NONE = 0;
var ASSUMED = 1;
var PROVEN = 2;
function isRecursive(inst, stack, resolve) {
  const cached = recursive.get(inst);
  if (cached !== undefined)
    return cached ? PROVEN : NONE;
  if (stack.has(inst))
    return PROVEN;
  stack.add(inst);
  let result = NONE;
  const check = (child) => {
    if (result !== PROVEN && child?._zod) {
      const answer = isRecursive(child, stack, resolve);
      if (answer > result)
        result = answer;
    }
  };
  const shape = (sh, spread) => {
    let answer = NONE;
    for (const key of Reflect.ownKeys(sh)) {
      const desc = Object.getOwnPropertyDescriptor(sh, key);
      if (spread && !desc.enumerable)
        continue;
      const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
      if (child > answer)
        answer = child;
    }
    return answer;
  };
  const merge = (answer) => {
    if (answer > result)
      result = answer;
  };
  const def = inst._zod.def;
  const kind = def.type;
  switch (kind) {
    case "object": {
      const raw = rawShape(def);
      merge(raw ? shape(raw, true) : ASSUMED);
      check(def.catchall);
      break;
    }
    case "array":
      check(def.element);
      break;
    case "tuple":
      for (const el of def.items)
        check(el);
      check(def.rest);
      break;
    case "record":
    case "map":
      check(def.keyType);
      check(def.valueType);
      break;
    case "set":
      check(def.valueType);
      break;
    case "union":
      for (const el of def.options)
        check(el);
      break;
    case "intersection":
      check(def.left);
      check(def.right);
      break;
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
    case "nonoptional":
    case "promise":
    case "success":
      check(def.innerType);
      break;
    case "pipe":
      check(def.in);
      check(def.out);
      break;
    case "function":
      check(def.input);
      check(def.output);
      break;
    case "lazy": {
      const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : undefined);
      merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
      break;
    }
    case "template_literal":
    case "string":
    case "number":
    case "int":
    case "boolean":
    case "bigint":
    case "symbol":
    case "undefined":
    case "null":
    case "void":
    case "never":
    case "any":
    case "unknown":
    case "date":
    case "nan":
    case "enum":
    case "literal":
    case "file":
    case "transform":
    case "custom":
      break;
    default: {
      for (const key in def) {
        const desc = Object.getOwnPropertyDescriptor(def, key);
        if (!desc || desc.get)
          continue;
        const value = desc.value;
        if (!value || typeof value !== "object")
          continue;
        if (value._zod)
          check(value);
        else if (Array.isArray(value))
          for (const el of value)
            check(el);
      }
    }
  }
  stack.delete(inst);
  return settle2(inst, result);
}
function settle2(inst, answer) {
  if (answer !== ASSUMED)
    recursive.set(inst, answer === PROVEN);
  return answer;
}
function bucketFor(state, inst) {
  let bucket = state.buckets.get(inst);
  if (!bucket) {
    bucket = new WeakMap;
    state.buckets.set(inst, bucket);
  }
  return bucket;
}
var handoff;
var open = [];
var memo = {
  alloc(_inst, payload, empty) {
    const bucket = handoff;
    if (!bucket)
      return empty;
    handoff = undefined;
    const entry = { value: empty, issues: null };
    bucket.set(payload.value, entry);
    open.push(entry);
    return empty;
  },
  guard(inst) {
    var _a;
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred.push(() => {
      const base = inst._zod.parse;
      const wrapped = (payload, ctx) => {
        if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value))
          throw new $ZodCyclicError;
        return base(payload, ctx);
      };
      inst._zod.parse = wrapped;
      if (inst._zod.run === base)
        inst._zod.run = wrapped;
    });
  },
  attach(inst) {
    var _a;
    let isRecursiveInst;
    let rechecked = false;
    let lastCtx;
    let lastBucket;
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred.push(() => {
      const base = inst._zod.parse;
      const wrapped = (payload, ctx) => {
        if (isRecursiveInst === undefined) {
          const walked = isRecursive(inst, new Set, false);
          if (walked === NONE) {
            inst._zod.parse = base;
            if (inst._zod.run === wrapped)
              inst._zod.run = base;
            return base(payload, ctx);
          }
          if (walked === PROVEN || rechecked)
            isRecursiveInst = true;
          else
            rechecked = true;
        }
        const input = payload.value;
        if (!isRef2(input))
          return base(payload, ctx);
        let state = ctx[STATE];
        if (!state) {
          state = { buckets: new WeakMap, backEdges: undefined };
          ctx[STATE] = state;
        }
        let bucket;
        if (lastCtx === ctx) {
          bucket = lastBucket;
        } else {
          bucket = bucketFor(state, inst);
          lastCtx = ctx;
          lastBucket = bucket;
        }
        const hit = bucket.get(input);
        if (hit) {
          payload.value = hit.value;
          if (hit.issues) {
            if (hit.issues.length)
              payload.issues.push(...cloneIssues(hit.issues));
          } else {
            payload.memo = true;
            state.backEdges ?? (state.backEdges = new WeakSet);
            state.backEdges.add(hit.value);
          }
          return payload;
        }
        handoff = bucket;
        const depth = open.length;
        const result = base(payload, ctx);
        handoff = undefined;
        const entry = open.length > depth ? open.pop() : undefined;
        if (result instanceof Promise) {
          return result.then((r) => {
            if (entry)
              entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
            return r;
          });
        }
        if (entry)
          entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
        return result;
      };
      inst._zod.parse = wrapped;
      if (inst._zod.run === base)
        inst._zod.run = wrapped;
    });
  }
};
function memoizer() {
  return memo;
}
function isBackEdge(ctx, value) {
  const backEdges = ctx[STATE]?.backEdges;
  return backEdges !== undefined && isRef2(value) && backEdges.has(value);
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/locales/en.js
var error = () => {
  const Sizable = {
    string: { unit: "characters", verb: "to have" },
    file: { unit: "bytes", verb: "to have" },
    array: { unit: "items", verb: "to have" },
    set: { unit: "items", verb: "to have" },
    map: { unit: "entries", verb: "to have" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "email address",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datetime",
    date: "ISO date",
    time: "ISO time",
    duration: "ISO duration",
    ipv4: "IPv4 address",
    ipv6: "IPv6 address",
    mac: "MAC address",
    cidrv4: "IPv4 range",
    cidrv6: "IPv6 range",
    base64: "base64-encoded string",
    base64url: "base64url-encoded string",
    json_string: "JSON string",
    e164: "E.164 number",
    currency_code: "currency code",
    credit_card: "credit card number",
    iban: "IBAN",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  function getTypeName(type, input) {
    if (type === "number" && typeof input === "number" && !Number.isFinite(input)) {
      return String(input);
    }
    return TypeDictionary[type] ?? type;
  }
  return (issue) => {
    switch (issue.code) {
      case "invalid_type": {
        const expected = getTypeName(issue.expected);
        const receivedType = parsedType(issue.input);
        const received = getTypeName(receivedType, issue.input);
        return `Invalid input: expected ${expected}, received ${received}`;
      }
      case "invalid_value":
        if (issue.values.length === 1)
          return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
        return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
      case "too_big": {
        const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
        const sizing = getSizing(issue.origin);
        if (sizing)
          return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
        return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
        const sizing = getSizing(issue.origin);
        if (sizing) {
          return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
        }
        return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue;
        if (_issue.format === "starts_with") {
          return `Invalid string: must start with "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Invalid string: must end with "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Invalid string: must include "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Invalid string: must match pattern ${_issue.pattern}`;
        return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
      }
      case "not_multiple_of":
        return `Invalid number: must be a multiple of ${issue.divisor}`;
      case "unrecognized_keys":
        return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
      case "invalid_key":
        return `Invalid key in ${issue.origin}`;
      case "invalid_union":
        if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) {
          const opts = issue.options.map((o) => `'${o}'`).join(" | ");
          return `Invalid discriminator value. Expected ${opts}`;
        }
        if (issue.inclusive === false) {
          return "Invalid input: more than one option matched";
        }
        return "Invalid input";
      case "invalid_element":
        return `Invalid value in ${issue.origin}`;
      default:
        return `Invalid input`;
    }
  };
};
function en_default() {
  return {
    localeError: error()
  };
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/registries.js
var _a2;
class $ZodRegistry {
  constructor() {
    this._map = new WeakMap;
    this._idmap = new Map;
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = new WeakMap;
    this._idmap = new Map;
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : undefined;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry;
}
(_a2 = globalThis).__zod_globalRegistry ?? (_a2.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
  if (def.checks)
    def.checks = [...def.checks];
  return def;
}
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
  return new Class(snapshotChecks({ type: "string", ...normalizeParams(params) }));
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
  return new Class({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
  return new Class({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
  return new Class({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _emoji2(Class, params) {
  return new Class({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
  return new Class({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
  return new Class({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
  return new Class({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
  return new Class({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
  return new Class({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
  return new Class({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
  return new Class({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
  return new Class({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
  return new Class({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
  return new Class({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
  return new Class({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
  return new Class({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
  return new Class({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
  return new Class({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
  return new Class({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
  return new Class({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
  return new Class(snapshotChecks({ type: "number", checks: [], ...normalizeParams(params) }));
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
  return new Class({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
  return new Class({
    type: "boolean",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _null2(Class, params) {
  return new Class({
    type: "null",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
  return new Class({
    type: "unknown"
  });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
  return new Class({
    type: "never",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
  return _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
  return _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
  return _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
  return _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
  return _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _custom(Class, fn, _params) {
  const norm = normalizeParams(_params);
  norm.abort ?? (norm.abort = true);
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...norm
  });
  return schema;
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
  const ch = _check((payload) => {
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, ch._zod.def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        if (!("input" in _issue))
          _issue.input = payload.value;
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
  for (const source of sources) {
    for (const key of Reflect.ownKeys(source)) {
      if (Object.prototype.propertyIsEnumerable.call(source, key)) {
        assignProp(target, key, source[key]);
      }
    }
  }
  return target;
}
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {}),
    io: params?.io ?? "output",
    counter: 0,
    seen: new Map,
    sharedDefsExtractedFor: undefined,
    sharedEmitDoneFor: undefined,
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    intersections: [],
    deferred: [],
    external: params?.external ?? undefined
  };
}
function handleUnrepresentable(schema, ctx, json, params, message) {
  const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({ zodSchema: schema, path: params.path, message }) : ctx.unrepresentable;
  if (result === "any")
    return false;
  if (result === undefined || result === "throw")
    throw new Error(message);
  Object.assign(json, result);
  return true;
}
function processSchema(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: undefined, path: _params.path };
  ctx.seen.set(schema, result);
  ctx.sharedDefsExtractedFor = undefined;
  ctx.sharedEmitDoneFor = undefined;
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      processSchema(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx.metadataRegistry.get(schema);
  if (meta)
    assignProps(result.schema, meta);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a = result.schema).default ?? (_a.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function encodeJSONPointerSegment(segment) {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external)
    return;
  const idToSchema = new Map;
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id) => id);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}` };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    if (entry[1] === root && !entry[1].schema.id) {
      return { ref: uriPrefix };
    }
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + encodeJSONPointerSegment(defId) };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema = seen.schema;
    for (const key in schema) {
      delete schema[key];
    }
    schema.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error("Cycle detected: " + `#/${seen.cycle?.join("/")}/<root>` + '\n\nSet the `cycles` parameter to `"ref"` to resolve cyclical schemas with defs.');
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
      }
    }
  }
  if (ctx.external)
    ctx.sharedDefsExtractedFor = ctx.external;
}
function compactTypeUnion(schema) {
  const options = schema.anyOf;
  if (!Array.isArray(options) || options.length === 0 || schema.type !== undefined)
    return;
  const types = [];
  for (const option of options) {
    if (!option || typeof option !== "object")
      return;
    compactTypeUnion(option);
    const keys = Object.keys(option);
    if (keys.length !== 1 || keys[0] !== "type")
      return;
    const type = option.type;
    for (const member of Array.isArray(type) ? type : [type]) {
      if (typeof member !== "string")
        return;
      if (!types.includes(member))
        types.push(member);
    }
  }
  delete schema.anyOf;
  schema.type = types.length === 1 ? types[0] : types;
}
var FOLDABLE_KEYS = new Set(["type", "properties", "required", "additionalProperties"]);
var UNION_KEYS = ["oneOf", "anyOf"];
function undeclaredConstraint(member) {
  const extra = member.additionalProperties;
  if (extra === undefined || extra === false || typeof extra !== "object" || extra === null)
    return null;
  return Object.keys(extra).length ? extra : null;
}
function foldObjects(members) {
  const objects = [];
  for (const member of members) {
    if (typeof member !== "object" || member.type !== "object")
      return null;
    for (const key in member) {
      if (!FOLDABLE_KEYS.has(key))
        return null;
    }
    objects.push(member);
  }
  const properties = {};
  const required = new Set;
  for (const object of objects) {
    for (const key in object.properties) {
      if (Object.prototype.hasOwnProperty.call(properties, key))
        continue;
      const parts = [];
      for (const other of objects) {
        const part = other.properties?.[key] ?? undeclaredConstraint(other);
        if (part === null || part === undefined)
          continue;
        if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part)))
          parts.push(part);
      }
      const merged = parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts };
      assignProp(properties, key, merged);
    }
    for (const key of object.required ?? [])
      required.add(key);
  }
  const folded = { type: "object", properties };
  if (required.size)
    folded.required = [...required];
  if (objects.every((object) => object.additionalProperties === false)) {
    folded.additionalProperties = false;
  } else {
    const constraints = [];
    for (const object of objects) {
      const constraint = undeclaredConstraint(object);
      if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint)))
        constraints.push(constraint);
    }
    if (constraints.length === 1)
      folded.additionalProperties = constraints[0];
    else if (constraints.length > 1)
      folded.additionalProperties = { allOf: constraints };
  }
  return folded;
}
function foldIntersection(json) {
  const allOf = json.allOf;
  if (!Array.isArray(allOf) || allOf.length < 2)
    return;
  for (const key of FOLDABLE_KEYS)
    if (key in json)
      return;
  const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
  let folded = null;
  if (!unions.length) {
    folded = foldObjects(allOf);
  } else {
    const union = unions[0];
    const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
    if (Object.keys(union).length !== 1)
      return;
    const rest = allOf.filter((m) => m !== union);
    const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
    if (branches.some((b) => !b))
      return;
    folded = { [keyword]: branches };
  }
  if (!folded)
    return;
  delete json.allOf;
  assignProps(json, folded);
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema = seen.def ?? seen.schema;
    const _cached = { ...schema };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema.allOf = schema.allOf ?? [];
        schema.allOf.push(refSchema);
      } else {
        assignProps(schema, refSchema);
      }
      assignProps(schema, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema,
      path: seen.path ?? []
    });
  };
  if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
    for (const entry of [...ctx.seen.entries()].reverse()) {
      flattenRef(entry[0]);
    }
    if (ctx.target !== "openapi-3.0") {
      for (const entry of ctx.seen.entries()) {
        compactTypeUnion(entry[1].def ?? entry[1].schema);
      }
    }
    for (const rewrite of ctx.deferred)
      rewrite();
    if (ctx.intersections.length) {
      const carriers = new Map;
      for (const seen of ctx.seen.values()) {
        for (const json of [seen.schema, seen.def]) {
          const allOf = json?.allOf;
          if (!Array.isArray(allOf))
            continue;
          const existing = carriers.get(allOf);
          if (existing)
            existing.push(json);
          else
            carriers.set(allOf, [json]);
        }
      }
      for (const allOf of ctx.intersections) {
        for (const json of carriers.get(allOf) ?? [])
          foldIntersection(json);
      }
    }
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") {}
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== undefined && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.def && seen.defId) {
        if (seen.def.id === seen.defId)
          delete seen.def.id;
        assignProp(defs, seen.defId, seen.def);
      }
    }
  }
  if (ctx.external)
    ctx.sharedEmitDoneFor = ctx.external;
  if (ctx.external) {} else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: new Set };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  processSchema(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  processSchema(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/core/json-schema-processors.js
var narrowMin = (agg, key, value) => {
  if (agg[key] === undefined || value > agg[key])
    agg[key] = value;
};
var narrowMax = (agg, key, value) => {
  if (agg[key] === undefined || value < agg[key])
    agg[key] = value;
};
var narrowBoth = (agg, value) => {
  narrowMin(agg, "minimum", value);
  narrowMax(agg, "maximum", value);
};
var addDivisor = (agg, value) => {
  agg.multipleOf ?? (agg.multipleOf = []);
  if (!agg.multipleOf.includes(value))
    agg.multipleOf.push(value);
};
var addPattern = (agg, pattern) => {
  agg.patterns ?? (agg.patterns = new Set);
  agg.patterns.add(pattern);
};
var intersectMime = (agg, mime) => {
  agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
var setFormat = (agg, format) => {
  agg.format = format;
  if (format.includes("int"))
    agg.isInt = true;
};
var minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
var maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
var formatContributor = (ranges) => (agg, def) => {
  setFormat(agg, def.format);
  const [minimum, maximum] = ranges[def.format];
  narrowMin(agg, "minimum", minimum);
  narrowMax(agg, "maximum", maximum);
};
var contributors = {
  greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
  less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
  multiple_of: (agg, def) => addDivisor(agg, def.value),
  number_format: formatContributor(NUMBER_FORMAT_RANGES),
  bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
  min_length: minContributor,
  max_length: maxContributor,
  length_equals: (agg, def) => narrowBoth(agg, def.length),
  min_size: minContributor,
  max_size: maxContributor,
  size_equals: (agg, def) => narrowBoth(agg, def.size),
  string_format: (agg, def) => {
    setFormat(agg, def.format);
    if (def.pattern)
      addPattern(agg, def.pattern);
    if (def.format === "base64" || def.format === "base64url")
      agg.contentEncoding = def.format;
    if (def.local || def.precision === -1)
      agg.laxFormat = true;
  },
  mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
  const agg = {};
  const def = schema._zod.def;
  const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
  for (const ch of list)
    contributors[ch._zod.def.check]?.(agg, ch._zod.def);
  const bag = schema._zod.bag;
  if (bag.minimum !== undefined)
    narrowMin(agg, "minimum", bag.minimum);
  if (bag.exclusiveMinimum !== undefined)
    narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
  if (bag.maximum !== undefined)
    narrowMax(agg, "maximum", bag.maximum);
  if (bag.exclusiveMaximum !== undefined)
    narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
  if (bag.multipleOf !== undefined)
    addDivisor(agg, bag.multipleOf);
  if (bag.format !== undefined) {
    agg.format ?? (agg.format = bag.format);
    if (bag.format.includes("int"))
      agg.isInt = true;
  }
  if (bag.mime)
    intersectMime(agg, bag.mime);
  for (const pattern of bag.patterns ?? [])
    addPattern(agg, pattern);
  return agg;
}
var formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
};
var exactPatterns = new Map([
  [base64Charset, base64],
  [base64urlCharset, base64url]
]);
var exactPattern = (p) => exactPatterns.get(p) ?? p;
var stringProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  json.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minLength = minimum;
  if (typeof maximum === "number")
    json.maxLength = maximum;
  if (format) {
    json.format = formatMap[format] ?? format;
    if (json.format === "")
      delete json.format;
    if (format === "time" || laxFormat) {
      delete json.format;
    }
  }
  if (contentEncoding)
    json.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const patternList = [...patterns].map(exactPattern);
    if (patternList.length === 1)
      json.pattern = patternList[0].source;
    else if (patternList.length > 1) {
      json.allOf = [
        ...patternList.map((regex) => ({
          ...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
var numberProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
  json.type = isInt ? "integer" : "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json.minimum = exclusiveMinimum;
      json.exclusiveMinimum = true;
    } else {
      json.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json.maximum = exclusiveMaximum;
      json.exclusiveMaximum = true;
    } else {
      json.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json.maximum = maximum;
  }
  if (multipleOf) {
    const divisors = new Set;
    for (const divisor of multipleOf) {
      if (Number.isFinite(divisor) && divisor !== 0)
        divisors.add(Math.abs(divisor));
      else
        handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
    }
    const [first, ...rest] = divisors;
    if (first !== undefined)
      json.multipleOf = first;
    if (rest.length)
      json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
  }
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
  json.type = "boolean";
};
var nullProcessor = (_schema, ctx, json, _params) => {
  if (ctx.target === "openapi-3.0") {
    json.type = "string";
    json.nullable = true;
    json.enum = [null];
  } else {
    json.type = "null";
  }
};
var neverProcessor = (_schema, _ctx, json, _params) => {
  json.not = {};
};
var unknownProcessor = (_schema, _ctx, _json, _params) => {};
var enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.length === 0) {
    json.not = {};
    return;
  }
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
var literalProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  if (def.values.length === 0) {
    json.not = {};
    return;
  }
  const vals = [];
  for (const val of def.values) {
    if (val === undefined) {
      if (handleUnrepresentable(schema, ctx, json, params, "Literal `undefined` cannot be represented in JSON Schema"))
        return;
    } else if (typeof val === "bigint") {
      if (handleUnrepresentable(schema, ctx, json, params, "BigInt literals cannot be represented in JSON Schema"))
        return;
      vals.push(Number(val));
    } else {
      vals.push(val);
    }
  }
  if (vals.length === 0) {} else if (vals.length === 1) {
    const val = vals[0];
    json.type = val === null ? "null" : typeof val;
    if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") {
      json.enum = [val];
    } else {
      json.const = val;
    }
  } else {
    if (vals.every((v) => typeof v === "number"))
      json.type = "number";
    if (vals.every((v) => typeof v === "string"))
      json.type = "string";
    if (vals.every((v) => typeof v === "boolean"))
      json.type = "boolean";
    if (vals.every((v) => v === null))
      json.type = "null";
    json.enum = vals;
  }
};
var customProcessor = (schema, ctx, json, params) => {
  handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
var transformProcessor = (schema, ctx, json, params) => {
  handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
var arrayProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = processSchema(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
function inputOptin(schema) {
  const def = schema._zod.def;
  if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) {
    return inputOptin(def.out);
  }
  if (def.type === "catch") {
    return inputOptin(def.innerType);
  }
  return schema._zod.optin;
}
var objectProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const shape = def.shape;
  const symbolKeys = Object.getOwnPropertySymbols(shape);
  if (symbolKeys.length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) {
    return;
  }
  json.type = "object";
  json.properties = {};
  for (const key in shape) {
    assignProp(json.properties, key, processSchema(shape[key], ctx, {
      ...params,
      path: [...params.path, "properties", key]
    }));
  }
  const requiredKeys = [];
  for (const key of Object.keys(shape)) {
    const field = def.shape[key];
    if (ctx.io === "input" ? inputOptin(field) === undefined : field._zod.optout === undefined) {
      requiredKeys.push(key);
    }
  }
  if (requiredKeys.length > 0) {
    json.required = requiredKeys;
  }
  if (def.catchall?._zod.def.type === "never") {
    json.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx.io === "output")
      json.additionalProperties = false;
  } else if (def.catchall) {
    json.additionalProperties = processSchema(def.catchall, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
var unionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => processSchema(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
var intersectionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const a = processSchema(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = processSchema(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
  ctx.intersections.push(allOf);
};
var tupleProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "array";
  const prefixPath = ctx.target === "draft-2020-12" ? "prefixItems" : "items";
  const restPath = ctx.target === "draft-2020-12" ? "items" : ctx.target === "openapi-3.0" ? "items" : "additionalItems";
  const prefixItems = def.items.map((x, i) => processSchema(x, ctx, {
    ...params,
    path: [...params.path, prefixPath, i]
  }));
  const rest = def.rest ? processSchema(def.rest, ctx, {
    ...params,
    path: [...params.path, restPath, ...ctx.target === "openapi-3.0" ? [def.items.length] : []]
  }) : null;
  let minItems = def.items.length;
  while (minItems > 0) {
    const item = def.items[minItems - 1];
    const optional = ctx.io === "input" ? inputOptin(item) !== undefined : item._zod.optout === "optional";
    if (!optional)
      break;
    minItems--;
  }
  const maxItems = def.items.length;
  const isClosed = !def.rest;
  if (ctx.target === "draft-2020-12") {
    json.prefixItems = prefixItems;
    if (isClosed) {
      json.items = false;
    } else if (rest) {
      json.items = rest;
    }
    if (minItems > 0)
      json.minItems = minItems;
    if (isClosed)
      json.maxItems = maxItems;
  } else if (ctx.target === "openapi-3.0") {
    json.items = {
      anyOf: prefixItems
    };
    if (rest) {
      json.items.anyOf.push(rest);
    }
    if (minItems > 0)
      json.minItems = minItems;
    if (isClosed)
      json.maxItems = maxItems;
  } else {
    json.items = prefixItems;
    if (isClosed) {
      json.additionalItems = false;
    } else if (rest) {
      json.additionalItems = rest;
    }
    if (minItems > 0)
      json.minItems = minItems;
    if (isClosed)
      json.maxItems = maxItems;
  }
  const { minimum, maximum } = aggregateChecks(schema);
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
};
function stringifyKeyNames(bySchema, json, visited) {
  if (json.$ref) {
    if (visited.has(json))
      return json;
    visited.add(json);
    const def = bySchema.get(json)?.def;
    if (!def)
      return json;
    const inlined = stringifyKeyNames(bySchema, def, visited);
    return inlined === def ? json : inlined;
  }
  for (const keyword of ["anyOf", "oneOf"]) {
    const branches = json[keyword];
    if (!Array.isArray(branches))
      continue;
    const mapped = branches.map((branch) => stringifyKeyNames(bySchema, branch, visited));
    if (mapped.some((branch, i) => branch !== branches[i]))
      json = { ...json, [keyword]: mapped };
  }
  const types = Array.isArray(json.type) ? json.type : [json.type];
  const numericType = !types.includes("string") && types.some((t) => t === "number" || t === "integer");
  const values = json.enum ?? (json.const !== undefined ? [json.const] : undefined);
  if (!numericType && !values?.some((v) => typeof v === "number"))
    return json;
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, format, id, ...rest } = json;
  if (rest.enum)
    rest.enum = rest.enum.map((v) => typeof v === "number" ? String(v) : v);
  else if (typeof rest.const === "number")
    rest.const = String(rest.const);
  if (!numericType)
    return rest;
  rest.type = "string";
  if (!values)
    rest.pattern = (types.includes("number") ? number : integer).source;
  return rest;
}
var pendingRecords = new WeakMap;
function rewriteKeyNames(ctx) {
  const bySchema = new Map;
  for (const entry of ctx.seen.values()) {
    if (entry.def && !bySchema.has(entry.schema))
      bySchema.set(entry.schema, entry);
  }
  const rewrites = new Map;
  for (const record of pendingRecords.get(ctx) ?? []) {
    const seen = ctx.seen.get(record);
    const names = (seen?.def ?? seen?.schema)?.propertyNames;
    if (!names || names === true || rewrites.has(names))
      continue;
    const rewritten = stringifyKeyNames(bySchema, names, new Set);
    if (rewritten !== names)
      rewrites.set(names, rewritten);
  }
  if (!rewrites.size)
    return;
  for (const entry of ctx.seen.values()) {
    for (const carrier of [entry.schema, entry.def]) {
      const rewritten = carrier && rewrites.get(carrier.propertyNames);
      if (rewritten)
        carrier.propertyNames = rewritten;
    }
  }
}
var recordProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  const keyType = def.keyType;
  const patterns = aggregateChecks(keyType).patterns;
  if (def.mode === "loose" && patterns && patterns.size > 0) {
    const valueSchema = processSchema(def.valueType, ctx, {
      ...params,
      path: [...params.path, "patternProperties", "*"]
    });
    json.patternProperties = {};
    for (const pattern of patterns) {
      assignProp(json.patternProperties, exactPattern(pattern).source, valueSchema);
    }
  } else {
    if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
      json.propertyNames = processSchema(def.keyType, ctx, {
        ...params,
        path: [...params.path, "propertyNames"]
      });
      let pending = pendingRecords.get(ctx);
      if (!pending) {
        pending = [];
        pendingRecords.set(ctx, pending);
        ctx.deferred.push(() => rewriteKeyNames(ctx));
      }
      pending.push(schema);
    }
    json.additionalProperties = processSchema(def.valueType, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
  const keyValues = keyType._zod.values;
  const omittableOnInput = ctx.io === "input" && inputOptin(def.valueType) !== undefined;
  if (keyValues && !def.partial && !omittableOnInput) {
    const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
    if (validKeyValues.length > 0) {
      json.required = validKeyValues.map(String);
    }
  }
};
var nullableProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const inner = processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var UNREPRESENTABLE_DEFAULT = /* @__PURE__ */ Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
  let unrepresentable = false;
  const serialized = JSON.stringify(value, (_, val) => {
    if (typeof val !== "bigint")
      return val;
    unrepresentable = true;
    return null;
  });
  if (!unrepresentable)
    return JSON.parse(serialized);
  handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
  return UNREPRESENTABLE_DEFAULT;
}
var defaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
  if (value !== UNREPRESENTABLE_DEFAULT)
    json.default = value;
};
var prefaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io !== "input")
    return;
  const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
  if (value !== UNREPRESENTABLE_DEFAULT)
    json._prefault = value;
};
var catchProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(undefined);
  } catch {
    handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
    return;
  }
  json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  processSchema(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  processSchema(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/classic/errors.js
var _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
  Object.defineProperty(proto, key, {
    configurable: true,
    enumerable: false,
    get() {
      const value = make(this);
      Object.defineProperty(this, key, { value, configurable: true, writable: true });
      return value;
    },
    set(value) {
      Object.defineProperty(this, key, { value, configurable: true, writable: true });
    }
  });
}
var initializer2 = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  const proto = Object.getPrototypeOf(inst);
  if (_installedErrorProtos.has(proto))
    return;
  _installedErrorProtos.add(proto);
  _lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
  _lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
  _lazyMethod(proto, "addIssue", (self) => (issue) => {
    self.issues.push(issue);
    self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
  });
  _lazyMethod(proto, "addIssues", (self) => (issues) => {
    self.issues.push(...issues);
    self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
  });
  Object.defineProperty(proto, "isEmpty", {
    configurable: true,
    enumerable: false,
    get() {
      return this.issues.length === 0;
    }
  });
};
var ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer2, undefined, {
  Parent: Error
});

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/classic/parse.js
var parse2 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);

// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
  if (!globalConfig.localeError)
    config(en_default());
}
function _ensureDefaultMemoizer() {
  if (!globalConfig.memoizer)
    config({ memoizer: memoizer() });
}
var ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  _ensureDefaultLocale();
  $ZodType.init(inst, def);
  inst.def = def;
  inst.type = def.type;
  return inst;
}, {
  check(...chks) {
    const def = this.def;
    return this.clone(mergeDefs(def, {
      checks: [
        ...def.checks ?? [],
        ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
      ]
    }), { parent: true });
  },
  with(...chks) {
    return this.check(...chks);
  },
  clone(def, params) {
    return clone(this, def, params);
  },
  brand() {
    return this;
  },
  register(reg, meta) {
    reg.add(this, meta);
    return this;
  },
  refine(check, params) {
    return this.check(refine(check, params));
  },
  superRefine(refinement, params) {
    return this.check(superRefine(refinement, params));
  },
  overwrite(fn) {
    return this.check(_overwrite(fn));
  },
  optional() {
    return optional(this);
  },
  exactOptional() {
    return exactOptional(this);
  },
  nullable() {
    return nullable(this);
  },
  nullish() {
    return optional(nullable(this));
  },
  nonoptional(params) {
    return nonoptional(this, params);
  },
  array() {
    return array(this);
  },
  or(arg) {
    return union([this, arg]);
  },
  and(arg) {
    return intersection(this, arg);
  },
  transform(tx) {
    return pipe(this, transform(tx));
  },
  default(d) {
    return _default(this, d);
  },
  prefault(d) {
    return prefault(this, d);
  },
  catch(params) {
    return _catch(this, params);
  },
  pipe(target) {
    return pipe(this, target);
  },
  readonly() {
    return readonly(this);
  },
  describe(description) {
    const cl = this.clone();
    globalRegistry.add(cl, { description });
    return cl;
  },
  meta(...args) {
    if (args.length === 0)
      return globalRegistry.get(this);
    const cl = this.clone();
    globalRegistry.add(cl, args[0]);
    return cl;
  },
  isOptional() {
    return this.safeParse(undefined).success;
  },
  isNullable() {
    return this.safeParse(null).success;
  },
  apply(fn, ...args) {
    return args.length === 0 ? fn(this) : fn(this, ...args);
  },
  get "~standard"() {
    return hide(this, "~standard", {
      ...standardProps(this),
      jsonSchema: {
        input: createStandardJSONSchemaMethod(this, "input"),
        output: createStandardJSONSchemaMethod(this, "output")
      }
    });
  },
  set "~standard"(value) {
    own(this, "~standard", value);
  },
  parse: function _parse(data, params) {
    return parse2(this, data, params, { callee: _parse });
  },
  parseAsync: async function _parseAsync(data, params) {
    return await parseAsync(this, data, params, { callee: _parseAsync });
  },
  safeParse(data, params) {
    return safeParse(this, data, params);
  },
  async safeParseAsync(data, params) {
    return safeParseAsync(this, data, params);
  },
  get spa() {
    return this?.safeParseAsync;
  },
  set spa(value) {
    own(this, "spa", value);
  },
  validate(data, params) {
    return validate(this, data, params);
  },
  validateAsync(data, params) {
    return validateAsync(this, data, params);
  },
  encode: function _encode(data, params) {
    return encode(this, data, params, { callee: _encode });
  },
  decode: function _decode(data, params) {
    return decode(this, data, params, { callee: _decode });
  },
  encodeAsync: async function _encodeAsync(data, params) {
    return await encodeAsync(this, data, params, { callee: _encodeAsync });
  },
  decodeAsync: async function _decodeAsync(data, params) {
    return await decodeAsync(this, data, params, { callee: _decodeAsync });
  },
  safeEncode(data, params) {
    return safeEncode(this, data, params);
  },
  safeDecode(data, params) {
    return safeDecode(this, data, params);
  },
  async safeEncodeAsync(data, params) {
    return safeEncodeAsync(this, data, params);
  },
  async safeDecodeAsync(data, params) {
    return safeDecodeAsync(this, data, params);
  },
  toJSONSchema(params) {
    return createToJSONSchemaMethod(this, {})(params);
  },
  get description() {
    return globalRegistry.get(this)?.description;
  },
  get _def() {
    return this._zod.def;
  }
});
var _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /* @__PURE__ */ derived({
  format: (inst) => aggregateChecks(inst).format ?? null,
  minLength: (inst) => aggregateChecks(inst).minimum ?? null,
  maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
  regex(...args) {
    return this.check(_regex(...args));
  },
  includes(...args) {
    return this.check(_includes(...args));
  },
  startsWith(...args) {
    return this.check(_startsWith(...args));
  },
  endsWith(...args) {
    return this.check(_endsWith(...args));
  },
  min(...args) {
    return this.check(_minLength(...args));
  },
  max(...args) {
    return this.check(_maxLength(...args));
  },
  length(...args) {
    return this.check(_length(...args));
  },
  nonempty(...args) {
    return this.check(_minLength(1, ...args));
  },
  lowercase(params) {
    return this.check(_lowercase(params));
  },
  uppercase(params) {
    return this.check(_uppercase(params));
  },
  trim() {
    return this.check(_trim());
  },
  normalize(...args) {
    return this.check(_normalize(...args));
  },
  toLowerCase() {
    return this.check(_toLowerCase());
  },
  toUpperCase() {
    return this.check(_toUpperCase());
  },
  slugify() {
    return this.check(_slugify());
  }
}));
var ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
}, {
  email(params) {
    return this.check(_email(ZodEmail, params));
  },
  url(params) {
    return this.check(_url(ZodURL, params));
  },
  jwt(params) {
    return this.check(_jwt(ZodJWT, params));
  },
  emoji(params) {
    return this.check(_emoji2(ZodEmoji, params));
  },
  guid(params) {
    return this.check(_guid(ZodGUID, params));
  },
  uuid(params) {
    return this.check(_uuid(ZodUUID, params));
  },
  uuidv4(params) {
    return this.check(_uuidv4(ZodUUID, params));
  },
  uuidv6(params) {
    return this.check(_uuidv6(ZodUUID, params));
  },
  uuidv7(params) {
    return this.check(_uuidv7(ZodUUID, params));
  },
  nanoid(params) {
    return this.check(_nanoid(ZodNanoID, params));
  },
  cuid(params) {
    return this.check(_cuid(ZodCUID, params));
  },
  cuid2(params) {
    return this.check(_cuid2(ZodCUID2, params));
  },
  ulid(params) {
    return this.check(_ulid(ZodULID, params));
  },
  base64(params) {
    return this.check(_base64(ZodBase64, params));
  },
  base64url(params) {
    return this.check(_base64url(ZodBase64URL, params));
  },
  xid(params) {
    return this.check(_xid(ZodXID, params));
  },
  ksuid(params) {
    return this.check(_ksuid(ZodKSUID, params));
  },
  ipv4(params) {
    return this.check(_ipv4(ZodIPv4, params));
  },
  ipv6(params) {
    return this.check(_ipv6(ZodIPv6, params));
  },
  cidrv4(params) {
    return this.check(_cidrv4(ZodCIDRv4, params));
  },
  cidrv6(params) {
    return this.check(_cidrv6(ZodCIDRv6, params));
  },
  e164(params) {
    return this.check(_e164(ZodE164, params));
  },
  datetime(params) {
    return this.check(_isoDateTime(ZodISODateTime, params));
  },
  date(params) {
    return this.check(_isoDate(ZodISODate, params));
  },
  time(params) {
    return this.check(_isoTime(ZodISOTime, params));
  },
  duration(params) {
    return this.check(_isoDuration(ZodISODuration, params));
  }
});
function string2(params) {
  return _string(ZodString, params);
}
var ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
var ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function base642(params) {
  return _base64(ZodBase64, params);
}
var ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
  inst.isFinite = true;
}, /* @__PURE__ */ derived({
  minValue: (inst) => {
    const { minimum, exclusiveMinimum } = aggregateChecks(inst);
    return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
  },
  maxValue: (inst) => {
    const { maximum, exclusiveMaximum } = aggregateChecks(inst);
    return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
  },
  isInt: (inst) => {
    const { isInt, multipleOf } = aggregateChecks(inst);
    return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
  },
  format: (inst) => aggregateChecks(inst).format ?? null
}, {
  gt(value, params) {
    return this.check(_gt(value, params));
  },
  gte(value, params) {
    return this.check(_gte(value, params));
  },
  min(value, params) {
    return this.check(_gte(value, params));
  },
  lt(value, params) {
    return this.check(_lt(value, params));
  },
  lte(value, params) {
    return this.check(_lte(value, params));
  },
  max(value, params) {
    return this.check(_lte(value, params));
  },
  int(params) {
    return this.check(int(params));
  },
  safe(params) {
    return this.check(int(params));
  },
  positive(params) {
    return this.check(_gt(0, params));
  },
  nonnegative(params) {
    return this.check(_gte(0, params));
  },
  negative(params) {
    return this.check(_lt(0, params));
  },
  nonpositive(params) {
    return this.check(_lte(0, params));
  },
  multipleOf(value, params) {
    return this.check(_multipleOf(value, params));
  },
  step(value, params) {
    return this.check(_multipleOf(value, params));
  },
  finite() {
    return this;
  }
}));
function number2(params) {
  return _number(ZodNumber, params);
}
var ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return _int(ZodNumberFormat, params);
}
var ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean2(params) {
  return _boolean(ZodBoolean, params);
}
var ZodNull = /* @__PURE__ */ $constructor("ZodNull", (inst, def) => {
  $ZodNull.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullProcessor(inst, ctx, json, params);
});
function _null3(params) {
  return _null2(ZodNull, params);
}
var ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unknownProcessor(inst, ctx, json, params);
});
function unknown() {
  return _unknown(ZodUnknown);
}
var ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
  return _never(ZodNever, params);
}
var ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
  inst.element = def.element;
}, {
  min(n, params) {
    return this.check(_minLength(n, params));
  },
  nonempty(params) {
    return this.check(_minLength(1, params));
  },
  max(n, params) {
    return this.check(_maxLength(n, params));
  },
  length(n, params) {
    return this.check(_length(n, params));
  },
  unwrap() {
    return this.element;
  }
});
function array(element, params) {
  return _array(ZodArray, element, params);
}
var ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
  installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
  keyof() {
    return _enum(Object.keys(this._zod.def.shape));
  },
  catchall(catchall) {
    return this.clone(mergeDefs(this._zod.def, { catchall }));
  },
  passthrough() {
    return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
  },
  loose() {
    return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
  },
  strict() {
    return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
  },
  strip() {
    return this.clone(mergeDefs(this._zod.def, { catchall: undefined }));
  },
  extend(incoming) {
    return extend(this, incoming);
  },
  safeExtend(incoming) {
    return safeExtend(this, incoming);
  },
  merge(other) {
    return merge(this, other);
  },
  pick(mask) {
    return pick(this, mask);
  },
  omit(mask) {
    return omit(this, mask);
  },
  partial(...args) {
    return partial(ZodOptional, this, args[0]);
  },
  exactPartial(...args) {
    return partial(ZodExactOptional, this, args[0], "exactPartial");
  },
  required(...args) {
    return required(ZodNonOptional, this, args[0]);
  }
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...normalizeParams(params)
  };
  return new ZodObject(def);
}
function strictObject(shape, params) {
  return new ZodObject({
    type: "object",
    shape,
    catchall: never(),
    ...normalizeParams(params)
  });
}
function looseObject(shape, params) {
  return new ZodObject({
    type: "object",
    shape,
    catchall: unknown(),
    ...normalizeParams(params)
  });
}
var ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
var ZodDiscriminatedUnion = /* @__PURE__ */ $constructor("ZodDiscriminatedUnion", (inst, def) => {
  ZodUnion.init(inst, def);
  $ZodDiscriminatedUnion.init(inst, def);
});
function discriminatedUnion(discriminator, options, params) {
  return new ZodDiscriminatedUnion({
    type: "union",
    options,
    discriminator,
    ...normalizeParams(params)
  });
}
var ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
var ZodTuple = /* @__PURE__ */ $constructor("ZodTuple", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodTuple.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => tupleProcessor(inst, ctx, json, params);
}, {
  rest(rest) {
    return this.clone({
      ...this._zod.def,
      rest
    });
  },
  partial() {
    const def = this._zod.def;
    if (def.checks?.length)
      throw new Error(".partial() cannot be used on tuple schemas containing refinements");
    return this.clone({
      ...def,
      items: def.items.map((item) => new ZodOptional({ type: "optional", innerType: item }))
    });
  }
});
function tuple(items, _paramsOrRest, _params) {
  const hasRest = _paramsOrRest instanceof $ZodType;
  const params = hasRest ? _params : _paramsOrRest;
  const rest = hasRest ? _paramsOrRest : null;
  return new ZodTuple({
    type: "tuple",
    items,
    rest,
    ...normalizeParams(params)
  });
}
var ZodRecord = /* @__PURE__ */ $constructor("ZodRecord", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodRecord.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
  if (!valueType || !valueType._zod) {
    return new ZodRecord({
      type: "record",
      keyType: string2(),
      valueType: keyType,
      ...normalizeParams(valueType)
    });
  }
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
function partialRecord(keyType, valueType, params) {
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params),
    partial: true
  });
}
var ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
  inst.enum = def.entries;
  inst.options = [...inst._zod.values];
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
var ZodLiteral = /* @__PURE__ */ $constructor("ZodLiteral", (inst, def) => {
  $ZodLiteral.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
  inst.values = new Set(def.values);
  Object.defineProperty(inst, "value", {
    get() {
      if (def.values.length > 1) {
        throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
      }
      return def.values[0];
    }
  });
});
function literal(value, params) {
  return new ZodLiteral({
    type: "literal",
    values: Array.isArray(value) ? value : [value],
    ...normalizeParams(params)
  });
}
var ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  _ensureDefaultMemoizer();
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        if (!("input" in _issue))
          _issue.input = payload.value;
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output) => {
        payload.value = output;
        return payload;
      });
    }
    payload.value = output;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
var ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
var ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
var ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
var ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
var ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
  });
}
var ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
  });
}
var ZodPreprocess = /* @__PURE__ */ $constructor("ZodPreprocess", (inst, def) => {
  ZodPipe.init(inst, def);
  $ZodPreprocess.init(inst, def);
});
var ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
var ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function custom(fn, _params) {
  return _custom(ZodCustom, fn ?? (() => true), _params);
}
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
}
function preprocess(fn, schema) {
  return new ZodPreprocess({
    type: "pipe",
    in: transform(fn),
    out: schema
  });
}
// node_modules/.bun/zod@4.6.7/node_modules/zod/v4/classic/iso.js
function datetime2(params) {
  return _isoDateTime(ZodISODateTime, params);
}
function date2(params) {
  return _isoDate(ZodISODate, params);
}
function time2(params) {
  return _isoTime(ZodISOTime, params);
}
function duration2(params) {
  return _isoDuration(ZodISODuration, params);
}
// @adecore/drawing/dist/protocol.js
var DrawingFontSchema = _enum(["hand", "sans", "mono"]);
var DrawingColorSchema = _enum(["ink", "muted", "accent", "red", "orange", "yellow", "green", "blue", "purple", "pink"]);
var DRAWING_COLORS = DrawingColorSchema.options;
var DrawingFillSchema = _enum(["none", "solid", "hachure"]);
var DrawingStrokeStyleSchema = _enum(["solid", "dashed", "dotted"]);
var DrawingStrokeWidthSchema = union([literal(1), literal(2), literal(4)]);
var DrawingRoughnessSchema = union([literal(0), literal(1), literal(2)]);
var DrawingAlignSchema = _enum(["left", "center", "right"]);
var DRAWING_TEXT_SIZE_MIN = 12;
var DRAWING_TEXT_SIZE_MAX = 96;
var ElementBaseSchema = object({
  id: string2().min(1),
  x: number2(),
  y: number2(),
  w: number2(),
  h: number2(),
  angle: number2().optional(),
  stroke: DrawingColorSchema,
  strokeWidth: DrawingStrokeWidthSchema,
  strokeStyle: DrawingStrokeStyleSchema.optional(),
  fill: DrawingFillSchema.optional(),
  fillColor: DrawingColorSchema.optional(),
  roughness: DrawingRoughnessSchema.optional(),
  seed: number2().int().nonnegative(),
  locked: boolean2().optional()
});
var DrawingElementSchema = discriminatedUnion("kind", [
  ElementBaseSchema.extend({ kind: literal("rect"), radius: number2().nonnegative().optional() }),
  ElementBaseSchema.extend({ kind: literal("diamond") }),
  ElementBaseSchema.extend({ kind: literal("ellipse") }),
  ElementBaseSchema.extend({
    kind: literal("line"),
    points: array(tuple([number2(), number2()])).min(2),
    arrowStart: boolean2().optional(),
    arrowEnd: boolean2().optional()
  }),
  ElementBaseSchema.extend({
    kind: literal("freehand"),
    points: array(tuple([number2(), number2(), number2().optional()])).min(1)
  }),
  ElementBaseSchema.extend({
    kind: literal("text"),
    text: string2(),
    size: number2().int().min(DRAWING_TEXT_SIZE_MIN).max(DRAWING_TEXT_SIZE_MAX),
    font: DrawingFontSchema.optional(),
    align: DrawingAlignSchema.optional(),
    sized: boolean2().optional()
  }),
  ElementBaseSchema.extend({
    kind: literal("note"),
    text: string2(),
    size: number2().int().min(DRAWING_TEXT_SIZE_MIN).max(DRAWING_TEXT_SIZE_MAX),
    font: DrawingFontSchema.optional(),
    align: DrawingAlignSchema.optional()
  })
]);
var DRAWING_VERSION = 1;
var DrawingContentSchema = object({
  elements: array(DrawingElementSchema)
});
var DrawingDocumentSchema = DrawingContentSchema.extend({
  version: literal(DRAWING_VERSION),
  rev: number2().int().nonnegative()
});

// @adecore/drawing/dist/edits.js
var DRAWING_EDIT_LIMITS = { perEdit: 200, elements: 5000 };
var point = tuple([number2(), number2()]);
var pressurePoint = tuple([number2(), number2(), number2().optional()]);
var textSize = number2().int().min(DRAWING_TEXT_SIZE_MIN).max(DRAWING_TEXT_SIZE_MAX);
var placed = {
  x: number2(),
  y: number2(),
  w: number2(),
  h: number2(),
  angle: number2().optional(),
  stroke: DrawingColorSchema.optional(),
  strokeWidth: DrawingStrokeWidthSchema.optional(),
  strokeStyle: DrawingStrokeStyleSchema.optional(),
  fill: DrawingFillSchema.optional(),
  fillColor: DrawingColorSchema.optional(),
  roughness: DrawingRoughnessSchema.optional()
};
var written = { text: string2(), size: textSize.optional(), font: DrawingFontSchema.optional(), align: DrawingAlignSchema.optional() };
var NewDrawingElementSchema = discriminatedUnion("kind", [
  strictObject({ kind: literal("rect"), ...placed, radius: number2().nonnegative().optional() }),
  strictObject({ kind: literal("diamond"), ...placed }),
  strictObject({ kind: literal("ellipse"), ...placed }),
  strictObject({ kind: literal("line"), ...placed, points: array(point).min(2), arrowStart: boolean2().optional(), arrowEnd: boolean2().optional() }),
  strictObject({ kind: literal("freehand"), ...placed, points: array(pressurePoint).min(1) }),
  strictObject({ kind: literal("text"), ...placed, ...written }),
  strictObject({ kind: literal("note"), ...placed, ...written })
]);
var KIND_FIELDS = {
  rect: ["radius"],
  diamond: [],
  ellipse: [],
  line: ["points", "arrowStart", "arrowEnd"],
  freehand: ["points"],
  text: ["text", "size", "font", "align"],
  note: ["text", "size", "font", "align"]
};
var DrawingElementPatchSchema = strictObject({
  id: string2().min(1),
  ...object(placed).partial().shape,
  radius: number2().nonnegative().optional(),
  points: array(pressurePoint).min(1).optional(),
  arrowStart: boolean2().optional(),
  arrowEnd: boolean2().optional(),
  text: string2().optional(),
  size: textSize.optional(),
  font: DrawingFontSchema.optional(),
  align: DrawingAlignSchema.optional()
});
var DrawingEditSchema = strictObject({
  add: array(NewDrawingElementSchema).optional(),
  update: array(DrawingElementPatchSchema).optional(),
  remove: array(string2().min(1)).optional()
});
function touched(edit) {
  return (edit.add?.length ?? 0) + (edit.update?.length ?? 0) + (edit.remove?.length ?? 0);
}
function idProblems(byId, edit) {
  const problems = [];
  const named = new Set;
  const check = (id, path) => {
    const element = byId.get(id);
    if (element === undefined) {
      problems.push({ path, message: `the drawing has no element ${id}` });
    } else if (element.locked === true) {
      problems.push({ path, message: `${id} is locked, so an edit leaves it as it is` });
    } else if (named.has(id)) {
      problems.push({ path, message: `${id} is named twice in this edit` });
    }
    named.add(id);
  };
  edit.update?.forEach((patch, i) => check(patch.id, ["update", i, "id"]));
  edit.remove?.forEach((id, i) => check(id, ["remove", i]));
  return problems;
}
function kindProblems(byId, edit) {
  const shared = new Set(Object.keys(placed));
  return (edit.update ?? []).flatMap((patch, i) => {
    const element = byId.get(patch.id);
    if (element === undefined) {
      return [];
    }
    return Object.keys(patch).filter((key) => key !== "id" && !shared.has(key) && !KIND_FIELDS[element.kind].includes(key)).map((key) => ({ path: ["update", i, key], message: `${patch.id} is a ${element.kind}, which has no field ${key}` }));
  });
}
function created(element, mint) {
  const base = { stroke: "ink", strokeWidth: 2, ...element, id: mint.id(), seed: mint.seed() };
  return DrawingElementSchema.parse(base.kind === "text" || base.kind === "note" ? { size: 20, ...base } : base);
}
function applyDrawingEdit(elements, edit, mint) {
  if (touched(edit) > DRAWING_EDIT_LIMITS.perEdit) {
    return { ok: false, problems: [{ path: [], message: `an edit touches at most ${DRAWING_EDIT_LIMITS.perEdit} elements; split it` }] };
  }
  const byId = new Map(elements.map((element) => [element.id, element]));
  const problems = [...idProblems(byId, edit), ...kindProblems(byId, edit)];
  const patches = new Map((edit.update ?? []).map((patch) => [patch.id, patch]));
  const removed = new Set(edit.remove ?? []);
  const next = [];
  for (const element of elements) {
    if (removed.has(element.id)) {
      continue;
    }
    const patch = patches.get(element.id);
    if (patch === undefined) {
      next.push(element);
      continue;
    }
    const parsed = DrawingElementSchema.safeParse({ ...element, ...patch });
    if (!parsed.success) {
      const index = edit.update.indexOf(patch);
      problems.push(...parsed.error.issues.map((issue) => ({
        path: ["update", index, ...issue.path.map((key) => typeof key === "number" ? key : String(key))],
        message: issue.message
      })));
      continue;
    }
    next.push(parsed.data);
  }
  const added = (edit.add ?? []).map((element) => created(element, mint));
  if (next.length + added.length > DRAWING_EDIT_LIMITS.elements) {
    problems.push({
      path: ["add"],
      message: `a drawing holds at most ${DRAWING_EDIT_LIMITS.elements} elements, and this edit would leave it at ${next.length + added.length}`
    });
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  return { ok: true, elements: [...next, ...added], added: added.map((element) => element.id) };
}
// @adecore/agent-contracts/dist/ids.js
var SessionIdSchema = string2().min(1);

// @adecore/utils/dist/record.js
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// @adecore/agent-contracts/dist/wire-stamps.js
var stamps = new WeakMap;
var stampedBelow = new WeakMap;
function stamp(schema, value) {
  stamps.set(schema, value);
  stampedBelow = new WeakMap;
}
function openUnion(schema, name, options) {
  const members = optionsOf2(schema);
  if (members === null || members.some((member) => propValues(member, options.tag) === null)) {
    throw new Error(`${name} cannot be an open union: every member needs a ${options.tag} literal`);
  }
  if (members.some((member) => propValues(member, options.tag)?.has("unknown"))) {
    throw new Error(`${name} cannot be an open union: no member may be tagged unknown`);
  }
  stamp(schema, { open: "union", name, tag: options.tag, base: [...options.base] });
  return schema;
}
function lossyItems(schema) {
  if (defOf(schema).type !== "array") {
    throw new Error("Only an array can leave out an element");
  }
  stamp(schema, { open: "items" });
  return schema;
}
function openValues(schema, name, options = {}) {
  const def = defOf(schema);
  if (def.type === "string" && options.known !== undefined) {
    stamp(schema, { open: "values", name, words: "strings", known: [...options.known] });
    return schema;
  }
  if (def.type !== "enum" || def.entries === undefined) {
    throw new Error(`${name} cannot take open values: only an enum can, or a string that names its known words`);
  }
  stamp(schema, { open: "values", name, words: options.words ?? "cases", known: [...options.known ?? Object.values(def.entries).map(String)] });
  return schema;
}
function defOf(schema) {
  return schema._zod.def;
}
function optionsOf2(schema) {
  const def = defOf(schema);
  return def.type === "union" && def.options !== undefined ? def.options : null;
}
function propValues(member, tag) {
  return member._zod.propValues?.[tag] ?? null;
}

// @adecore/agent-contracts/dist/agent.js
var AGENT_KIND_MAX_LENGTH = 32;
var AgentKindSchema = string2().min(1).max(AGENT_KIND_MAX_LENGTH).regex(/^[a-z][a-z0-9-]*$/);
var AgentStatusSchema = openValues(_enum(["running", "needs-you", "idle", "error", "exited"]), "AgentStatus", { words: "strings" });
var SUGGESTED_TITLE_LIMIT = 80;
var SuggestedTitleSchema = string2().min(1).max(SUGGESTED_TITLE_LIMIT);
var AgentRequestSchema = object({
  id: string2().min(1),
  source: string2(),
  kind: _enum(["approval", "question"]),
  toolName: string2(),
  title: string2().nullable(),
  text: string2(),
  createdAt: number2()
});
var AgentInfoSchema = object({
  kind: AgentKindSchema,
  agentSessionId: string2().min(1),
  transcriptPath: string2().nullable(),
  suggestedTitle: SuggestedTitleSchema.optional(),
  status: AgentStatusSchema,
  requests: array(AgentRequestSchema).optional(),
  live: boolean2(),
  updatedAt: number2()
});
var SessionStatusEventSchema = object({
  sessionId: SessionIdSchema,
  agent: AgentInfoSchema.nullable()
});
var AgentResumePayloadSchema = object({
  sessionId: SessionIdSchema
});
var ApprovalChoiceSchema = object({
  id: string2().min(1),
  kind: _enum(["allow", "remember", "deny"]),
  label: string2().min(1)
});
var ApprovalRequestSchema = object({
  requestId: string2().min(1),
  sessionId: SessionIdSchema,
  toolName: string2().min(1),
  summary: string2(),
  choices: array(ApprovalChoiceSchema).min(1),
  createdAt: number2(),
  expiresAt: number2()
});
var SessionApprovalsEventSchema = object({
  sessionId: SessionIdSchema,
  approvals: array(ApprovalRequestSchema)
});
var ApprovalAnswerPayloadSchema = object({
  sessionId: SessionIdSchema,
  requestId: string2().min(1),
  choiceId: string2().min(1)
});
var ApprovalAnswerResultSchema = object({
  accepted: boolean2()
});
var ApprovalPreferencePayloadSchema = object({
  enabled: boolean2()
});
// @adecore/intelligent-ui/dist/links.js
var UiLinkTargetSchema = discriminatedUnion("type", [
  object({ type: literal("File"), path: string2().min(1).max(4096), line: number2().int().positive().optional() }),
  object({ type: literal("Diff"), path: string2().min(1).max(4096) }),
  object({ type: literal("Commit"), sha: string2().regex(/^[a-f\d]{7,64}$/i) }),
  object({ type: literal("Node"), id: string2().min(1).max(256) })
]);
var UiLinkResolutionSchema = object({
  state: _enum(["chip", "plain"]),
  target: UiLinkTargetSchema.optional(),
  cwd: string2().optional(),
  viewId: string2().optional(),
  projectId: string2().optional(),
  staged: boolean2().optional(),
  conflicted: boolean2().optional(),
  relativePath: string2().optional(),
  label: string2().optional(),
  detail: string2().optional(),
  code: string2().optional(),
  reason: string2().optional(),
  status: string2().optional()
});

// @adecore/intelligent-ui/dist/protocol.js
var position = number2().int().nonnegative();
var values = record(string2(), unknown());
var expressions = record(string2(), unknown());
var expression = unknown();
var UiNodeSchema = object({
  id: string2(),
  type: string2(),
  props: values,
  expressions,
  bindings: record(string2(), string2()),
  get children() {
    return array(UiNodeSchema);
  },
  complete: boolean2(),
  fallback: string2(),
  error: string2().optional(),
  start: position,
  end: position
});
var UiDiagnosticSchema = object({
  code: string2(),
  message: string2(),
  start: position,
  end: position,
  nodeId: string2().optional(),
  component: string2().optional(),
  prop: string2().optional(),
  severity: literal("warning").optional()
});
var UiQuerySchema = object({ source: string2(), args: values, expression: expression.optional() });
var UiBlockSchema = object({
  id: string2(),
  catalogVersion: position,
  revision: string2().min(1).optional(),
  start: position,
  end: position,
  complete: boolean2(),
  defaults: values,
  queries: record(string2(), UiQuerySchema),
  nodes: array(UiNodeSchema),
  diagnostics: array(UiDiagnosticSchema),
  fallback: string2()
});
var UiBlocksSchema = array(UiBlockSchema);

// @adecore/agent-contracts/dist/model.js
var ModelOptionChoiceSchema = object({
  id: string2().min(1),
  label: string2(),
  description: string2().optional()
});
var ModelOptionDescriptorSchema = discriminatedUnion("type", [
  object({
    id: string2().min(1),
    label: string2(),
    type: literal("select"),
    choices: array(ModelOptionChoiceSchema).min(1),
    defaultChoice: string2()
  }),
  object({
    id: string2().min(1),
    label: string2(),
    type: literal("boolean"),
    defaultValue: boolean2(),
    description: string2().optional()
  })
]);
var ModelInfoSchema = object({
  slug: string2().min(1),
  name: string2(),
  badge: string2().optional(),
  vendor: string2().optional(),
  legacy: boolean2(),
  isDefault: boolean2(),
  options: array(ModelOptionDescriptorSchema),
  minCliVersion: string2().optional(),
  tools: boolean2().optional()
});
var ModelSelectionSchema = object({
  model: string2().min(1),
  options: record(string2(), union([string2(), boolean2()]))
});
var ModelSlugSchema = string2().regex(/^[a-z0-9][a-z0-9._-]*$/, "Expected a model slug");
var ModelCatalogProfileSchema = object({
  options: array(ModelOptionDescriptorSchema),
  contextWindowTokens: record(string2(), number2().int().positive())
});
var ModelCatalogEntrySchema = object({
  slug: ModelSlugSchema,
  name: string2().min(1),
  badge: string2().optional(),
  vendor: string2().optional(),
  profile: string2().min(1),
  aliases: array(string2().min(1)).optional(),
  legacy: boolean2().optional(),
  minCliVersion: string2().regex(/^\d+\.\d+(\.\d+)?$/, "Expected a version such as 2.1 or 2.1.4").optional(),
  tools: boolean2().optional()
});
var ModelCatalogDataSchema = object({
  updatedAt: exports_iso.datetime(),
  defaultModel: ModelSlugSchema,
  profiles: record(string2(), ModelCatalogProfileSchema),
  models: array(ModelCatalogEntrySchema).min(1)
}).refine((data) => data.models.every((model) => data.profiles[model.profile] !== undefined), "Every model needs a profile the catalog has").refine((data) => data.models.some((model) => model.slug === data.defaultModel), "The default model has to be one of the models");
var RuntimeModeSchema = openValues(_enum(["supervised", "auto-accept-edits", "auto", "full-access"]), "RuntimeMode", { words: "strings" });
var ProviderCapabilitiesSchema = object({
  chat: boolean2(),
  terminal: boolean2(),
  hooks: boolean2(),
  streamsToolOutput: boolean2(),
  diffs: _enum(["unified", "before-after", "none"]),
  attachments: boolean2(),
  mentions: boolean2(),
  denyReason: boolean2(),
  allowAlways: boolean2(),
  asyncQuestions: boolean2(),
  steer: boolean2().optional(),
  compaction: _enum(["native", "prompt", "none"]),
  reportsCost: boolean2(),
  reportsContextWindow: boolean2(),
  reportsThinking: boolean2(),
  slashCommands: boolean2(),
  goals: _enum(["native", "command"]).optional(),
  fork: boolean2().optional(),
  skills: boolean2().optional()
});
var ProviderPlatformSchema = _enum(["darwin", "linux", "win32"]);
var ProviderSignInSchema = discriminatedUnion("kind", [
  object({ kind: literal("command"), command: string2() }),
  object({ kind: literal("env"), variable: string2() }),
  object({ kind: literal("chat") })
]);
var ProviderInstallSchema = object({
  description: string2(),
  commands: object({ darwin: string2().optional(), linux: string2().optional(), win32: string2().optional() }),
  guideUrl: string2().optional(),
  signIn: array(unknown()).transform((ways) => ways.flatMap((way) => {
    const parsed = ProviderSignInSchema.safeParse(way);
    return parsed.success ? [parsed.data] : [];
  }))
});
var ProviderInfoSchema = object({
  kind: AgentKindSchema,
  name: string2(),
  installed: boolean2(),
  version: string2().nullable(),
  models: array(ModelInfoSchema),
  defaultModel: string2().nullable(),
  capabilities: ProviderCapabilitiesSchema,
  resumeCommand: string2(),
  install: ProviderInstallSchema.optional()
});
var FRONTIER_PROVIDER_KINDS = new Set(["claude", "codex"]);
var API_PROVIDER_KINDS = new Set(["anthropic-claude-api", "nanogpt"]);
var ProviderListResultSchema = object({
  providers: array(ProviderInfoSchema)
});

// @adecore/agent-contracts/dist/provider-accounts.js
var ProviderAccountIdSchema = string2().regex(/^[a-z][a-z0-9_-]{0,63}$/);
var ProviderAccountVariableSchema = object({
  name: string2().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
  value: string2(),
  sensitive: boolean2(),
  valueRedacted: boolean2().optional()
});
var ProviderAccountSchema = object({
  kind: string2().min(1),
  label: string2().optional(),
  color: string2().optional(),
  enabled: boolean2().optional(),
  home: string2().min(1).optional(),
  shadowHome: string2().min(1).optional(),
  env: array(ProviderAccountVariableSchema).optional(),
  order: number2().int().nonnegative().optional(),
  shareConfig: boolean2().optional()
});
var ProviderAccountStateSchema = _enum([
  "checking",
  "disabled",
  "not-found",
  "signed-out",
  "ready",
  "folder-missing",
  "unavailable",
  "failed"
]);
var ProviderAccountStatusSchema = object({
  id: ProviderAccountIdSchema,
  kind: string2(),
  state: ProviderAccountStateSchema,
  email: string2().nullable(),
  plan: string2().nullable(),
  organization: string2().nullable(),
  home: string2(),
  transcripts: string2().optional(),
  message: string2().nullable(),
  checkedAt: number2()
});
var ProviderAccountMapSchema = record(ProviderAccountIdSchema, ProviderAccountSchema);
var ProviderAccountsSchema = object({
  accounts: ProviderAccountMapSchema,
  statuses: array(ProviderAccountStatusSchema),
  secretsAvailable: boolean2().optional(),
  loginCommands: partialRecord(AgentKindSchema, string2()).optional(),
  chatLogins: array(AgentKindSchema).optional(),
  silentLogins: array(AgentKindSchema).optional(),
  sharedConfigKinds: array(AgentKindSchema).optional()
});
var ProviderAccountsSavePayloadSchema = object({
  accounts: ProviderAccountMapSchema
});
var ProviderAccountsReorderPayloadSchema = object({
  kind: AgentKindSchema,
  ids: array(ProviderAccountIdSchema)
});
var ProviderAccountsShareConfigPayloadSchema = object({
  id: ProviderAccountIdSchema,
  shared: boolean2()
});
var ProviderAccountCreatePayloadSchema = object({
  kind: AgentKindSchema,
  label: string2().trim().min(1).max(80),
  color: string2().optional()
});
var ProviderAccountCreateResultSchema = ProviderAccountsSchema.extend({
  id: ProviderAccountIdSchema
});
var ProviderAccountWatchLoginPayloadSchema = object({
  id: ProviderAccountIdSchema
});

// @adecore/agent-contracts/dist/visual-viewport.js
function visualViewportScript(methods) {
  return `(function () {
var methods = ${JSON.stringify(methods)};
var viewport = null;
var expected = 0;
var touch = null;
var momentum = 0;
var style = document.createElement('style');
document.head.appendChild(style);
function request(value) {
    window.parent.postMessage({ jsonrpc: '2.0', method: methods.scrollRequest, params: value }, '*');
}
function stopMomentum() {
    if (momentum) { cancelAnimationFrame(momentum); momentum = 0; }
}
function apply(top) {
    window.scrollTo({ top: top, left: window.scrollX, behavior: 'instant' });
    expected = window.scrollY;
}
window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.jsonrpc !== '2.0' || data.method !== methods.viewportChanged) { return; }
    var next = data.params;
    if (next === null) {
        viewport = null;
        style.textContent = '';
        stopMomentum();
        return;
    }
    if (!next || !Number.isFinite(next.top) || next.top < 0 || !Number.isFinite(next.height) || next.height <= 0) { return; }
    if (viewport === null) {
        style.textContent = 'html{overflow-x:auto!important;overflow-y:hidden!important;scroll-behavior:auto!important;overflow-anchor:none!important}';
    }
    viewport = next;
    apply(next.top);
});
// The new frame size travels apart from the message and often lands after it, so a top beyond the old
// size was clamped; once the size arrives, scroll there again.
window.addEventListener('resize', function () {
    if (viewport) { apply(viewport.top); }
});
function nestedScroll(path, delta) {
    for (var i = 0; i < path.length; i++) {
        var node = path[i];
        if (node === document.body || node === document.documentElement) { break; }
        if (!node || node.nodeType !== 1) { continue; }
        var css = getComputedStyle(node);
        if (!/^(auto|scroll|overlay)$/.test(css.overflowY)) { continue; }
        var end = node.scrollHeight - node.clientHeight;
        if (end <= 1) { continue; }
        var position = node.scrollTop;
        var overscroll = css.overscrollBehaviorY;
        if (overscroll === 'contain' || overscroll === 'none' || (delta < 0 ? position > 0 : position < end - 1)) { return true; }
    }
    return false;
}
window.addEventListener('wheel', function (event) {
    if (!viewport || !event.isTrusted || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) { return; }
    if (nestedScroll(event.composedPath(), event.deltaY) || !event.cancelable) { return; }
    event.preventDefault();
    stopMomentum();
    var unit = event.deltaMode === 2 ? viewport.height : event.deltaMode === 1 ? 16 : 1;
    request({ by: event.deltaY * unit });
}, { passive: false });
window.addEventListener('keydown', function (event) {
    if (!viewport || !event.isTrusted || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) { return; }
    var target = event.target;
    if (target && (target.isContentEditable || (typeof target.closest === 'function' && target.closest('input,textarea,select,[role="slider"],[role="spinbutton"],[role="listbox"],[role="combobox"],[role="tree"],[role="grid"],[role="menu"]')))) { return; }
    if (event.key === ' ' && target && typeof target.closest === 'function' && target.closest('button,[role="button"]')) { return; }
    var page = Math.max(40, viewport.height * 0.9);
    var delta = event.key === 'ArrowDown' ? 40 : event.key === 'ArrowUp' ? -40 : event.key === 'PageDown' ? page : event.key === 'PageUp' ? -page : event.key === ' ' ? (event.shiftKey ? -page : page) : 0;
    var edge = event.key === 'Home' ? 'start' : event.key === 'End' ? 'end' : null;
    if ((!delta && !edge) || nestedScroll(event.composedPath(), delta || (edge === 'start' ? -1 : 1))) { return; }
    event.preventDefault();
    stopMomentum();
    request(edge ? { edge: edge } : { by: delta });
});
window.addEventListener('touchstart', function (event) {
    stopMomentum();
    touch = null;
    if (!viewport || !event.isTrusted || event.touches.length !== 1) { return; }
    var point = event.touches[0];
    touch = { x: point.clientX, y: point.clientY, time: performance.now(), velocity: 0, own: null, path: event.composedPath() };
}, { passive: true });
window.addEventListener('touchmove', function (event) {
    if (!viewport || !touch || event.defaultPrevented || event.touches.length !== 1) { touch = null; return; }
    var point = event.touches[0];
    var delta = touch.y - point.clientY;
    var horizontal = touch.x - point.clientX;
    if (touch.own === null) {
        if (Math.max(Math.abs(delta), Math.abs(horizontal)) < 4) { return; }
        touch.own = Math.abs(delta) >= Math.abs(horizontal) && !nestedScroll(touch.path, delta);
    }
    if (!touch.own || !event.cancelable) { return; }
    event.preventDefault();
    var now = performance.now();
    touch.velocity = Math.max(-4, Math.min(4, delta / Math.max(1, now - touch.time)));
    touch.y = point.clientY;
    touch.time = now;
    request({ by: delta });
}, { passive: false });
window.addEventListener('touchend', function () {
    if (!touch) { return; }
    var velocity = touch.own && performance.now() - touch.time < 80 ? touch.velocity : 0;
    touch = null;
    var last = performance.now();
    var tick = function (now) {
        momentum = 0;
        if (!viewport || Math.abs(velocity) < 0.02) { return; }
        var elapsed = Math.min(32, now - last);
        last = now;
        var decay = Math.exp(-elapsed / 180);
        request({ by: velocity * 180 * (1 - decay) });
        velocity *= decay;
        momentum = requestAnimationFrame(tick);
    };
    if (Math.abs(velocity) >= 0.02) { momentum = requestAnimationFrame(tick); }
}, { passive: true });
window.addEventListener('touchcancel', function () { touch = null; stopMomentum(); }, { passive: true });
window.addEventListener('scroll', function () {
    if (!viewport || Math.abs(window.scrollY - expected) < 1) { return; }
    // Focus, fragment links and scrollIntoView can scroll an overflow-hidden document.
    expected = window.scrollY;
    request({ to: expected });
}, { passive: true });
window.parent.postMessage({ jsonrpc: '2.0', method: methods.viewportReady }, '*');
})();`;
}

// @adecore/agent-contracts/dist/visual.js
var VISUAL_LIMITS = {
  title: 200,
  minHeight: 80,
  maxHeight: 2000,
  bytes: 16 * 1024 * 1024,
  heights: 24
};
var REPLY_COLUMN_WIDTH = 768;
var VisualHeightSchema = tuple([number2().positive(), number2().nonnegative()]);
var VisualLayoutSchema = _enum(["inline", "wide"]);
var ChatVisualSchema = object({
  id: string2().min(1),
  title: string2().min(1),
  at: number2(),
  maxHeight: number2().positive(),
  layout: VisualLayoutSchema.optional(),
  heights: array(VisualHeightSchema).optional(),
  size: number2().int().nonnegative(),
  turnId: string2().min(1).optional()
});
var ChatVisualsSchema = array(ChatVisualSchema);
var VISUAL_BRIDGE_METHODS = {
  sandboxProxyReady: "ui/notifications/sandbox-proxy-ready",
  sandboxResourceReady: "ui/notifications/sandbox-resource-ready",
  hostContextChanged: "ui/notifications/host-context-changed",
  sizeChanged: "ui/notifications/size-changed",
  openLink: "ui/open-link",
  viewportReady: "adecore/visual/viewport-ready",
  viewportChanged: "adecore/visual/viewport-changed",
  scrollRequest: "adecore/visual/scroll-request"
};
var VISUAL_THEME_VARIABLES = [
  "--background",
  "--foreground",
  "--muted",
  "--muted-foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--secondary",
  "--secondary-foreground",
  "--border",
  "--input",
  "--ring",
  "--primary",
  "--primary-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--warning",
  "--warning-foreground",
  "--success",
  "--success-foreground",
  "--info",
  "--info-foreground",
  "--code-background",
  "--code-foreground",
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--chart-6",
  "--radius",
  "--font-sans",
  "--font-mono"
];
var FONTS = {
  "--radius": "8px",
  "--font-sans": "system-ui, sans-serif",
  "--font-mono": "ui-monospace, monospace"
};
var LIGHT = {
  "--background": "#ffffff",
  "--foreground": "#18181b",
  "--muted": "#f4f4f5",
  "--muted-foreground": "#71717a",
  "--card": "#ffffff",
  "--card-foreground": "#18181b",
  "--popover": "#ffffff",
  "--popover-foreground": "#18181b",
  "--secondary": "#f4f4f5",
  "--secondary-foreground": "#18181b",
  "--border": "rgba(24, 24, 27, 0.12)",
  "--input": "rgba(24, 24, 27, 0.16)",
  "--ring": "rgba(24, 24, 27, 0.4)",
  "--primary": "#18181b",
  "--primary-foreground": "#fafafa",
  "--accent": "#f4f4f5",
  "--accent-foreground": "#18181b",
  "--destructive": "#dc2626",
  "--destructive-foreground": "#ffffff",
  "--warning": "#d97706",
  "--warning-foreground": "#ffffff",
  "--success": "#16a34a",
  "--success-foreground": "#ffffff",
  "--info": "#2563eb",
  "--info-foreground": "#ffffff",
  "--code-background": "#f4f4f5",
  "--code-foreground": "#18181b",
  "--chart-1": "#2563eb",
  "--chart-2": "#ea580c",
  "--chart-3": "#0d9488",
  "--chart-4": "#9333ea",
  "--chart-5": "#db2777",
  "--chart-6": "#ca8a04",
  ...FONTS
};
var DARK = {
  "--background": "#18181b",
  "--foreground": "#fafafa",
  "--muted": "#27272a",
  "--muted-foreground": "#a1a1aa",
  "--card": "#1f1f23",
  "--card-foreground": "#fafafa",
  "--popover": "#27272a",
  "--popover-foreground": "#fafafa",
  "--secondary": "#27272a",
  "--secondary-foreground": "#fafafa",
  "--border": "rgba(250, 250, 250, 0.12)",
  "--input": "rgba(250, 250, 250, 0.16)",
  "--ring": "rgba(250, 250, 250, 0.4)",
  "--primary": "#fafafa",
  "--primary-foreground": "#18181b",
  "--accent": "#27272a",
  "--accent-foreground": "#fafafa",
  "--destructive": "#ef4444",
  "--destructive-foreground": "#ffffff",
  "--warning": "#f59e0b",
  "--warning-foreground": "#18181b",
  "--success": "#22c55e",
  "--success-foreground": "#18181b",
  "--info": "#3b82f6",
  "--info-foreground": "#ffffff",
  "--code-background": "#27272a",
  "--code-foreground": "#fafafa",
  "--chart-1": "#60a5fa",
  "--chart-2": "#fb923c",
  "--chart-3": "#2dd4bf",
  "--chart-4": "#c084fc",
  "--chart-5": "#f472b6",
  "--chart-6": "#facc15",
  ...FONTS
};
var VISUAL_PAGE_RULES = `A visual is one self-contained HTML document of at most ${VISUAL_LIMITS.bytes / 1024 / 1024} MiB: styles in an inline <style>, code in an inline <script>, ` + "and the data it shows inlined. Public http(s) URLs load as they are, so a chart library from a CDN or an image on the web works; " + "relative paths and local files do not. Prefer inline SVG or a canvas when the drawing needs no library. A link to an http(s) page opens in the browser.";
var VISUAL_LAYOUT_GUIDE = `The page appears as a borderless frame on the thread's own background. By default it follows the reply column (up to ${REPLY_COLUMN_WIDTH}px in a chat view). ` + "Opt into the wide layout for application mockups or dashboards that need more space: the host uses the available chat pane width with side margins. " + "Both layouts shrink on narrow screens. Lay the page out at a fluid width (percentages, flex, grid) " + "with no horizontal padding on the outermost element. Draw no outer card, border, shadow or banner title: the page is part of the reply. " + "The frame takes the height of the page, so give a chart a fixed height in pixels, never one relative to the viewport.";
var VISUAL_THEME_GUIDE = `The page is themed through CSS custom properties on :root that follow the app's light and dark appearance live: ${VISUAL_THEME_VARIABLES.join(", ")}. ` + "--background is exactly what lies behind the frame, so leave the page background to it; --chart-1 to --chart-6 are a categorical series for data. " + "Use them with var() in CSS or a style attribute instead of fixed colors. A script that reads them with getComputedStyle, for a canvas or a chart library, " + "reads them again when a message with the method ui/notifications/host-context-changed arrives.";
var BASE_CSS = [
  "html{background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-text-size-adjust:100%;text-size-adjust:100%;scrollbar-width:none}",
  "html::-webkit-scrollbar{display:none}",
  "body{margin:0}"
].join(`
`);
function inlineJson(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}
var RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);
function hostPageScript() {
  const methods = { ready: VISUAL_BRIDGE_METHODS.sandboxProxyReady, resource: VISUAL_BRIDGE_METHODS.sandboxResourceReady };
  return `(function () {
if (window.parent === window) { return; }
var methods = ${inlineJson(methods)};
var written = false;
window.addEventListener('message', function (event) {
    var data = event.data;
    if (written || event.source !== window.parent || typeof data !== 'object' || data === null || data.jsonrpc !== '2.0' || data.method !== methods.resource) { return; }
    var params = data.params;
    if (typeof params !== 'object' || params === null || typeof params.html !== 'string') { return; }
    written = true;
    document.open();
    document.write(params.html);
    document.close();
    var viewport = document.createElement('script');
    viewport.textContent = ${inlineJson(visualViewportScript(VISUAL_BRIDGE_METHODS))};
    document.head.appendChild(viewport);
});
window.parent.postMessage({ jsonrpc: '2.0', method: methods.ready }, '*');
})();`;
}
var VISUAL_HOST_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><script>${hostPageScript()}</script></head><body></body></html>
`;

// @adecore/agent-contracts/dist/worktree.js
var WorktreeWorkSchema = object({
  changed: number2().int().nonnegative(),
  untracked: number2().int().nonnegative(),
  ahead: number2().int().nonnegative(),
  operation: string2().optional(),
  behind: number2().int().nonnegative().optional()
});
var WorktreeSchema = object({
  path: string2(),
  branch: string2(),
  from: object({ branch: string2().optional(), commit: string2() }).optional(),
  projectId: string2().optional(),
  nodeId: string2().optional(),
  madeAt: number2().optional(),
  missing: boolean2().optional(),
  locked: boolean2().optional(),
  work: WorktreeWorkSchema.optional()
});

// @adecore/agent-contracts/dist/chat.js
var ChatIdSchema = string2().min(1);
var ChatContextBreakdownSchema = object({
  toolOutput: number2().int().nonnegative(),
  filesRead: number2().int().nonnegative(),
  conversation: number2().int().nonnegative(),
  system: number2().int().nonnegative()
});
var ChatUsageSchema = object({
  contextTokens: number2().int().nonnegative(),
  contextWindow: number2().int().positive().nullable(),
  costUsd: number2().nonnegative(),
  turns: number2().int().nonnegative(),
  breakdown: ChatContextBreakdownSchema.optional(),
  cacheTtlMs: number2().int().positive().optional(),
  cacheExpiresAt: number2().optional(),
  contextPending: literal(true).optional()
});
var CHAT_ATTACHMENTS_MAX_BYTES = 10 * 1024 * 1024;
var CHAT_ATTACHMENT_MAX_BYTES = CHAT_ATTACHMENTS_MAX_BYTES;
var CHAT_ATTACHMENTS_MAX_COUNT = 8;
var MAX_BASE64_LENGTH = Math.ceil(CHAT_ATTACHMENT_MAX_BYTES / 3) * 4;
function paddingOf(data) {
  return data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
}
function attachmentBytes(data) {
  return Math.floor(data.length * 3 / 4) - paddingOf(data);
}
function isBase64(data) {
  return data.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(data.slice(0, data.length - paddingOf(data)));
}
var IMAGE_MIME_BY_EXTENSION = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"],
  ["gif", "image/gif"]
]);
var IMAGE_MIME_TYPES = new Set(IMAGE_MIME_BY_EXTENSION.values());
var ChatAttachmentUploadSchema = object({
  name: string2().min(1).max(255),
  mime: string2().min(1).max(255),
  data: string2().min(1).max(MAX_BASE64_LENGTH).refine(isBase64, { message: "Invalid attachment base64" }).refine((data) => attachmentBytes(data) <= CHAT_ATTACHMENT_MAX_BYTES, { message: "Attachment exceeds 10 MiB" })
});
var ChatAttachmentUploadsSchema = array(ChatAttachmentUploadSchema).max(CHAT_ATTACHMENTS_MAX_COUNT).refine((uploads) => uploads.reduce((bytes, upload) => bytes + attachmentBytes(upload.data), 0) <= CHAT_ATTACHMENTS_MAX_BYTES, {
  message: "Attachments must total at most 10 MiB per message"
});
var ChatAttachmentSchema = object({
  id: string2().min(1),
  name: string2().min(1),
  mime: string2(),
  size: number2().int().nonnegative(),
  path: string2(),
  width: number2().int().positive().optional(),
  height: number2().int().positive().optional()
});
var ChatUiChoiceOriginSchema = object({
  itemId: string2().min(1),
  blockId: string2().min(1),
  revision: string2().min(1),
  choiceId: string2().min(1),
  label: string2().min(1),
  sourceAt: number2().nonnegative(),
  older: boolean2(),
  values: record(string2(), unknown()).optional(),
  at: number2().nonnegative()
});
var ChatUiAnswerSchema = ChatUiChoiceOriginSchema.extend({
  queued: boolean2(),
  turnId: string2().min(1)
});
var ChatQuoteSourceSchema = object({ kind: literal("reply"), itemId: string2().min(1).max(256) });
var ChatTextRangeSchema = object({ from: number2().int().nonnegative(), to: number2().int().nonnegative() });
var ChatQuoteSchema = ChatTextRangeSchema.extend({
  answer: ChatTextRangeSchema.optional(),
  source: ChatQuoteSourceSchema.optional().catch(undefined)
});
var ChatQueuedMessageSchema = object({
  id: string2().min(1),
  turnId: string2().min(1).optional(),
  text: string2(),
  mentions: array(string2()).optional(),
  skills: array(string2()).optional(),
  chats: array(string2()).optional(),
  attachments: array(ChatAttachmentSchema).optional(),
  createdAt: number2(),
  uiChoice: ChatUiChoiceOriginSchema.optional(),
  quotes: array(ChatQuoteSchema).optional(),
  references: array(string2()).optional(),
  referenceNames: record(string2(), string2()).optional(),
  requestId: string2().optional(),
  steering: boolean2().optional(),
  undelivered: _enum(["unsent", "unsure"]).optional()
});
var ChatStartedTaskSchema = object({
  id: string2().min(1),
  turnId: string2().min(1),
  text: string2(),
  attachments: array(ChatAttachmentSchema).optional(),
  state: _enum(["running", "done", "stopped", "failed"])
});
var ChatBackgroundTaskSchema = object({
  id: string2().min(1),
  kind: openValues(_enum(["shell", "monitor"]), "ChatBackgroundTaskKind"),
  description: string2(),
  command: string2().nullable(),
  startedAt: number2()
});
var ChatTurnLimitSchema = object({
  kind: openValues(_enum(["usage", "overload"]), "ChatTurnLimitKind"),
  resetsAt: number2().optional()
});
var ChatFailureSchema = object({
  at: number2(),
  kind: openValues(_enum(["error", "usage", "overload"]), "ChatFailureKind")
});
var ChatGoalStatusSchema = openValues(_enum(["active", "paused", "blocked", "usage-limited", "budget-limited", "complete"]), "ChatGoalStatus");
var ChatGoalSchema = object({
  objective: string2(),
  status: ChatGoalStatusSchema,
  checks: number2().int().nonnegative().optional(),
  lastCheck: string2().optional(),
  tokensUsed: number2().int().nonnegative().optional(),
  tokenBudget: number2().int().positive().optional(),
  secondsUsed: number2().int().nonnegative().optional()
});
var ChatQuestionSchema = object({
  id: string2(),
  header: string2(),
  question: string2(),
  choices: array(object({ label: string2(), description: string2() })),
  multiSelect: boolean2()
});
var ChatRequestKindSchema = openValues(_enum(["approval", "question"]), "ChatRequestKind", { words: "strings" });
var ChatRequestApprovalSchema = object({
  toolName: string2(),
  subject: string2(),
  description: string2().nullable(),
  reason: string2().optional(),
  path: string2().optional(),
  files: number2().int().optional(),
  diff: string2().optional(),
  command: string2().optional(),
  truncated: boolean2().optional(),
  canAllowAlways: boolean2(),
  allowAlways: object({ label: string2(), description: string2() }).optional()
});
var ChatRequestSummarySchema = object({
  requestId: string2(),
  itemId: string2(),
  kind: ChatRequestKindSchema,
  createdAt: number2(),
  approval: ChatRequestApprovalSchema.optional(),
  question: object({ questions: array(ChatQuestionSchema), async: boolean2().optional() }).optional()
});
var ChatSubagentStatusSchema = _enum(["running", "done", "failed"]);
var HOST_TASK_ORIGIN = "ruimte";
var ChatSubagentSummarySchema = object({
  id: string2(),
  toolUseId: string2(),
  title: string2(),
  status: ChatSubagentStatusSchema,
  stopped: boolean2().optional(),
  origin: _enum(["native", HOST_TASK_ORIGIN]).optional(),
  childId: string2().optional(),
  parentToolUseId: string2().optional(),
  native: object({ agentId: string2() }).optional()
});
var ChatInfoSchema = object({
  chatId: ChatIdSchema,
  provider: AgentKindSchema,
  account: ProviderAccountIdSchema.optional(),
  cwd: string2(),
  workdir: string2().optional(),
  agentSessionId: string2().nullable(),
  model: string2().nullable(),
  selection: ModelSelectionSchema,
  runtimeMode: RuntimeModeSchema,
  effectiveRuntimeMode: RuntimeModeSchema.optional(),
  permissionMode: string2().optional(),
  status: AgentStatusSchema,
  running: boolean2(),
  activeTurnId: string2().nullable(),
  slashCommands: array(string2()),
  skills: array(string2()).optional(),
  queue: array(ChatQueuedMessageSchema).optional(),
  queuePaused: boolean2().optional(),
  queueHeld: object({ task: string2().min(1).optional() }).optional(),
  queueStarted: array(ChatStartedTaskSchema).optional(),
  queueStops: boolean2().optional(),
  queueAsked: object({ turnId: string2().min(1) }).optional(),
  background: array(ChatBackgroundTaskSchema).optional(),
  delegating: boolean2().optional(),
  subagents: array(ChatSubagentSummarySchema).optional(),
  usage: ChatUsageSchema,
  suggestedTitle: SuggestedTitleSchema.optional(),
  hidden: boolean2().optional(),
  forkOf: object({ chatId: ChatIdSchema, turnId: string2().min(1), at: number2() }).optional(),
  resumeAtReset: boolean2().optional(),
  limit: ChatTurnLimitSchema.optional(),
  failure: ChatFailureSchema.optional(),
  resumeAt: number2().optional(),
  requests: array(ChatRequestSummarySchema).optional(),
  goal: ChatGoalSchema.optional(),
  thinking: object({ tokens: number2().int().nonnegative() }).optional(),
  createdAt: number2()
});
var ChatSkillSourceSchema = _enum(["user", "project", "plugin"]);
var ChatSkillSchema = object({
  name: string2().min(1),
  description: string2(),
  source: ChatSkillSourceSchema
});
var SkillsListPayloadSchema = object({ chatId: ChatIdSchema });
var SkillsListResultSchema = object({ skills: array(ChatSkillSchema) });
var base = {
  id: string2().min(1),
  createdAt: number2(),
  turnId: string2().nullable()
};
var ChatUserItemSchema = object({
  ...base,
  kind: literal("user"),
  text: string2(),
  mentions: array(string2()).optional(),
  skills: array(string2()).optional(),
  chats: array(string2()).optional(),
  attachments: array(ChatAttachmentSchema).optional(),
  uiChoice: ChatUiChoiceOriginSchema.optional(),
  quotes: array(ChatQuoteSchema).optional(),
  references: array(string2()).optional(),
  referenceNames: record(string2(), string2()).optional(),
  requestId: string2().optional()
});
var ChatUiQueryReadingSchema = object({
  state: _enum(["fresh", "failed", "refused"]),
  value: unknown().optional(),
  readId: string2().optional(),
  readAt: number2().nonnegative(),
  code: string2().optional(),
  reason: string2().optional()
});
var ChatUiLinkReadingSchema = UiLinkResolutionSchema;
var ChatUiDiffReadingSchema = object({
  state: _enum(["patch", "refused"]),
  patch: string2().optional(),
  truncated: boolean2().optional(),
  code: string2().optional(),
  reason: string2().optional()
});
var ChatUiQueryStateSchema = object({
  authorChatId: string2(),
  blocks: record(string2(), object({
    revision: string2(),
    readings: record(string2(), ChatUiQueryReadingSchema),
    fallback: string2(),
    links: record(string2(), ChatUiLinkReadingSchema).optional()
  }))
});
var ChatAssistantItemSchema = object({
  ...base,
  kind: literal("assistant"),
  ui: UiBlocksSchema.optional(),
  uiAnswers: record(string2(), ChatUiAnswerSchema).optional(),
  uiQueries: ChatUiQueryStateSchema.optional(),
  phase: string2().optional(),
  text: string2(),
  streaming: boolean2(),
  parentToolUseId: string2().nullable().optional()
});
var ChatThinkingItemSchema = object({
  ...base,
  kind: literal("thinking"),
  text: string2(),
  streaming: boolean2(),
  endedAt: number2().nullable(),
  stopped: boolean2().optional()
});
var ChatToolStateSchema = _enum(["running", "done", "error"]);
var ChatToolProgressSchema = object({
  startedAt: number2().nullable(),
  description: string2().nullable(),
  output: string2().nullable()
});
var ChatFileChangeSchema = object({
  path: string2(),
  kind: _enum(["add", "update", "delete"]),
  diff: string2()
});
var ChatWorkflowPhaseSchema = object({
  index: number2().int(),
  title: string2()
});
var ChatWorkflowAgentSchema = object({
  index: number2().int(),
  label: string2(),
  phaseIndex: number2().int().nullable(),
  agentId: string2().nullable(),
  status: ChatSubagentStatusSchema,
  startedAt: number2().nullable(),
  durationMs: number2().int().nonnegative().nullable(),
  lastTool: string2().nullable(),
  lastToolSummary: string2().optional(),
  promptPreview: string2().optional(),
  resultPreview: string2().optional(),
  error: string2().optional()
});
var ChatWorkflowSchema = object({
  name: string2().nullable(),
  taskId: string2().optional(),
  phases: array(ChatWorkflowPhaseSchema),
  agents: array(ChatWorkflowAgentSchema),
  lastProgressAt: number2().optional(),
  stalledAt: number2().optional(),
  finishedAt: number2().optional()
});
var CHAT_PAYLOAD_INLINE_BYTES = 8 * 1024;
var ChatPayloadRefSchema = object({
  id: string2(),
  bytes: number2().int().nonnegative()
});
var ChatToolItemSchema = object({
  ...base,
  kind: literal("tool"),
  toolUseId: string2(),
  name: string2(),
  input: unknown(),
  output: string2().nullable(),
  state: ChatToolStateSchema,
  stopped: boolean2().optional(),
  outcomeUnknown: boolean2().optional(),
  parentToolUseId: string2().nullable(),
  progress: ChatToolProgressSchema.optional(),
  changes: array(ChatFileChangeSchema).optional(),
  workflow: ChatWorkflowSchema.optional(),
  outputRef: ChatPayloadRefSchema.optional()
});
var ChatSubagentUsageSchema = object({
  totalTokens: number2().int().nonnegative(),
  toolUses: number2().int().nonnegative(),
  durationMs: number2().int().nonnegative()
});
var ChatSubagentItemSchema = object({
  ...base,
  kind: literal("subagent"),
  toolUseId: string2(),
  description: string2(),
  subagentType: string2().nullable(),
  model: string2().optional(),
  prompt: string2().nullable(),
  background: boolean2(),
  status: ChatSubagentStatusSchema,
  stopped: boolean2().optional(),
  startedAt: number2(),
  finishedAt: number2().nullable(),
  summary: string2().nullable(),
  result: string2().nullable(),
  usage: ChatSubagentUsageSchema.nullable(),
  lastTool: string2().nullable(),
  outputFile: string2().optional(),
  itemsTruncated: boolean2(),
  native: object({ agentId: string2().optional(), threadId: string2().optional() }).optional(),
  origin: _enum(["native", HOST_TASK_ORIGIN]).optional(),
  childId: string2().optional(),
  parentToolUseId: string2().optional()
});
var ChatApprovalDecisionSchema = _enum(["pending", "allow", "allow-always", "deny", "cancelled"]);
var ChatApprovalItemSchema = object({
  ...base,
  kind: literal("approval"),
  requestId: string2(),
  toolUseId: string2().nullable(),
  toolName: string2(),
  input: unknown(),
  description: string2().nullable(),
  reason: string2().optional(),
  canAllowAlways: boolean2(),
  allowAlways: object({ label: string2(), description: string2() }).optional(),
  decision: ChatApprovalDecisionSchema
});
var ChatQuestionItemSchema = object({
  ...base,
  kind: literal("question"),
  requestId: string2(),
  questions: array(ChatQuestionSchema).min(1),
  async: boolean2().optional(),
  answers: record(string2(), string2()).nullable(),
  state: _enum(["pending", "answered", "cancelled", "dismissed"])
});
var ChatCheckpointFileSchema = object({
  path: string2(),
  kind: _enum(["add", "update", "delete"]),
  added: number2().int().nonnegative(),
  deleted: number2().int().nonnegative(),
  diff: string2(),
  omitted: _enum(["binary", "too-large"]).optional()
});
var ChatCheckpointDiffSchema = object({
  files: array(ChatCheckpointFileSchema),
  truncated: boolean2()
});
var ChatTurnItemSchema = object({
  ...base,
  kind: literal("turn"),
  state: _enum(["running", "done", "aborted", "error"]),
  origin: _enum(["user", "agent"]).optional(),
  selection: ModelSelectionSchema.optional(),
  label: string2().optional(),
  taskToolUseId: string2().optional(),
  taskFailed: literal(true).optional(),
  wakeup: boolean2().optional(),
  endedAt: number2().nullable(),
  costUsd: number2().nonnegative(),
  checkpoint: string2().optional(),
  checkpointHead: string2().optional(),
  checkpointHeadAfter: string2().optional(),
  checkpointDiff: ChatCheckpointDiffSchema.optional(),
  attempt: number2().int().positive().optional(),
  resumePending: boolean2().optional(),
  deliveryPending: boolean2().optional(),
  taskIds: array(string2()).optional(),
  messageFrom: array(string2()).optional(),
  messageHop: number2().optional(),
  native: object({ turnId: string2().optional(), lastUuid: string2().optional() }).optional(),
  checkpointAfter: string2().optional(),
  summaryFor: ChatIdSchema.optional(),
  limit: ChatTurnLimitSchema.optional(),
  checkpointDiffRef: ChatPayloadRefSchema.optional()
});
var ChatNoteMessageSchema = object({
  from: string2().min(1),
  title: string2(),
  state: _enum(["waiting", "dropped"]).optional(),
  limited: literal(true).optional(),
  text: string2()
});
var ChatNoteItemSchema = object({
  ...base,
  kind: literal("note"),
  level: _enum(["info", "warning", "error"]),
  text: string2(),
  from: ChatIdSchema.optional(),
  message: ChatNoteMessageSchema.optional(),
  said: literal(true).optional(),
  stops: string2().min(1).optional(),
  signIn: object({ account: string2().min(1) }).optional(),
  mcpServers: array(string2()).optional(),
  limit: ChatTurnLimitSchema.optional(),
  parentToolUseId: string2().optional()
});
var ChatCompactionItemSchema = object({
  ...base,
  kind: literal("compaction"),
  preTokens: number2().int().nonnegative().nullable(),
  postTokens: number2().int().nonnegative().optional()
});
var ChatSecretItemSchema = object({
  ...base,
  kind: literal("secret"),
  label: string2(),
  outcome: _enum(["saved", "declined", "timed-out", "cancelled"]),
  fields: array(string2()).optional()
});
var ChatItemSchema = openUnion(discriminatedUnion("kind", [
  ChatUserItemSchema,
  ChatAssistantItemSchema,
  ChatThinkingItemSchema,
  ChatToolItemSchema,
  ChatSubagentItemSchema,
  ChatApprovalItemSchema,
  ChatQuestionItemSchema,
  ChatTurnItemSchema,
  ChatNoteItemSchema,
  ChatCompactionItemSchema,
  ChatSecretItemSchema
]), "ChatItem", { tag: "kind", base: ["id", "createdAt", "turnId"] });
var ChatEventSchema = openUnion(discriminatedUnion("type", [
  object({ type: literal("item"), item: ChatItemSchema, historyIndex: number2().int().nonnegative().optional() }),
  object({
    type: literal("delta"),
    itemId: string2(),
    text: string2(),
    ui: UiBlocksSchema.optional(),
    uiQueries: ChatUiQueryStateSchema.optional(),
    textLength: number2().int().nonnegative().optional()
  }),
  object({ type: literal("info"), info: ChatInfoSchema, transient: literal(true).optional() }),
  object({ type: literal("reset"), info: ChatInfoSchema, items: array(ChatItemSchema) })
]), "ChatEvent", { tag: "type", base: [] });
var ChatEventEnvelopeSchema = object({
  chatId: ChatIdSchema,
  event: ChatEventSchema,
  seq: number2().int().positive().optional()
});
var ChatCreatePayloadSchema = object({
  chatId: ChatIdSchema,
  provider: AgentKindSchema.optional(),
  account: ProviderAccountIdSchema.optional(),
  cwd: string2().optional(),
  resume: string2().optional(),
  selection: ModelSelectionSchema.optional(),
  runtimeMode: RuntimeModeSchema.optional()
});
var ChatConfigurePayloadSchema = object({
  chatId: ChatIdSchema,
  account: ProviderAccountIdSchema.optional(),
  selection: ModelSelectionSchema.optional(),
  runtimeMode: RuntimeModeSchema.optional(),
  resumeAtReset: boolean2().optional()
});
var ChatPreferencesPayloadSchema = object({
  runtimeMode: RuntimeModeSchema.optional(),
  terminalRuntimeMode: RuntimeModeSchema.optional(),
  selections: partialRecord(AgentKindSchema, ModelSelectionSchema).optional(),
  accounts: partialRecord(AgentKindSchema, ProviderAccountIdSchema).optional(),
  changedAt: number2().nonnegative().optional()
});
var ChatTargetPayloadSchema = object({ chatId: ChatIdSchema });
var ChatClearPayloadSchema = ChatTargetPayloadSchema.extend({ force: boolean2().optional() });
var ChatCancelPayloadSchema = ChatTargetPayloadSchema.extend({ subagents: boolean2().optional() });
var ChatAttachPayloadSchema = ChatTargetPayloadSchema.extend({
  historyLimit: number2().int().min(1).max(100).optional(),
  since: number2().int().nonnegative().optional(),
  create: ChatCreatePayloadSchema.omit({ chatId: true }).optional()
});
var ChatHistoryPayloadSchema = ChatTargetPayloadSchema.extend({
  cursor: string2().min(1).max(128),
  limit: number2().int().min(1).max(100).optional()
});
var ChatHistoryPageSchema = object({
  start: number2().int().nonnegative(),
  cursor: string2().nullable()
});
var ChatHistoryResultSchema = object({ items: array(ChatItemSchema), history: ChatHistoryPageSchema });
var ChatSubagentPayloadSchema = ChatTargetPayloadSchema.extend({
  toolUseId: string2().min(1).max(256),
  cursor: string2().min(1).max(256).optional(),
  limit: number2().int().min(1).max(100).optional(),
  watch: boolean2().optional()
});
var ChatStopSubagentPayloadSchema = ChatTargetPayloadSchema.extend({
  toolUseId: string2().min(1).max(256)
});
var ChatGoalActionSchema = _enum(["pause", "resume", "clear"]);
var ChatGoalPayloadSchema = ChatTargetPayloadSchema.extend({ action: ChatGoalActionSchema });
var ChatStopTaskPayloadSchema = ChatTargetPayloadSchema.extend({ taskId: string2().min(1).max(256) });
var ChatSubagentPageSchema = object({
  start: number2().int().nonnegative().optional(),
  cursor: string2().nullable()
});
var ChatSubagentSourceSchema = _enum(["claude-transcript", "codex-thread"]);
var ChatSubagentResultSchema = object({
  items: array(ChatItemSchema),
  history: ChatSubagentPageSchema,
  pending: array(openUnion(union([ChatApprovalItemSchema, ChatQuestionItemSchema]), "ChatPendingRequest", { tag: "kind", base: ["id", "createdAt", "turnId"] })).optional(),
  source: ChatSubagentSourceSchema,
  context: object({ provider: AgentKindSchema, cwd: string2(), chatId: ChatIdSchema.optional() }).optional(),
  live: boolean2()
});
var ChatStatusEventSchema = object({ chatId: ChatIdSchema, info: ChatInfoSchema });
var ChatSubagentChangedEventSchema = object({ chatId: ChatIdSchema, toolUseId: string2() });
var CHAT_BOOKMARK_LIMITS = {
  name: 120,
  excerpt: 160,
  perChat: 200
};
var ChatBookmarkSchema = object({
  itemId: string2().min(1),
  name: string2().max(CHAT_BOOKMARK_LIMITS.name).optional(),
  excerpt: string2().max(CHAT_BOOKMARK_LIMITS.excerpt),
  createdAt: number2()
});
var ChatBookmarksSchema = array(ChatBookmarkSchema);
var ChatAddBookmarkPayloadSchema = ChatTargetPayloadSchema.extend({
  itemId: string2().min(1),
  name: string2().max(CHAT_BOOKMARK_LIMITS.name).optional()
});
var ChatRenameBookmarkPayloadSchema = ChatTargetPayloadSchema.extend({
  itemId: string2().min(1),
  name: string2().max(CHAT_BOOKMARK_LIMITS.name)
});
var ChatRemoveBookmarkPayloadSchema = ChatTargetPayloadSchema.extend({ itemId: string2().min(1) });
var ChatBookmarksResultSchema = object({ bookmarks: ChatBookmarksSchema });
var ChatBookmarksEventSchema = object({ chatId: ChatIdSchema, bookmarks: ChatBookmarksSchema });
var ChatRemoveVisualPayloadSchema = ChatTargetPayloadSchema.extend({ visualId: string2().min(1) });
var ChatVisualsResultSchema = object({ visuals: ChatVisualsSchema });
var ChatVisualsEventSchema = object({ chatId: ChatIdSchema, visuals: ChatVisualsSchema });
var ChatSuggestionEventSchema = object({ chatId: ChatIdSchema, suggestion: string2().min(1).nullable() });
var ChatAttachResultSchema = object({
  info: ChatInfoSchema,
  items: array(ChatItemSchema),
  history: ChatHistoryPageSchema.optional(),
  pending: array(ChatItemSchema).optional(),
  seq: number2().int().nonnegative().optional(),
  events: array(ChatEventSchema).optional(),
  bookmarks: ChatBookmarksSchema.optional(),
  visuals: ChatVisualsSchema.optional(),
  subagents: array(ChatSubagentItemSchema).optional(),
  workflows: array(ChatToolItemSchema).optional(),
  outline: array(ChatItemSchema).optional(),
  suggestion: string2().min(1).optional()
});
var ChatDeliverySchema = _enum(["steer", "queue"]);
var ChatMessageFieldsSchema = object({
  chatId: ChatIdSchema,
  text: string2(),
  delivery: ChatDeliverySchema.optional(),
  mentions: array(string2().min(1)).max(64).optional(),
  skills: array(string2().min(1)).max(16).optional(),
  chats: array(ChatIdSchema).max(16).optional(),
  quotes: array(ChatQuoteSchema).optional(),
  attachments: ChatAttachmentUploadsSchema.optional(),
  references: array(string2().min(1)).max(16).optional(),
  referenceNames: record(string2(), string2()).optional(),
  requestId: string2().min(1).max(128).optional(),
  listed: boolean2().optional()
});
var MESSAGE_CONTENT_ERROR = { message: "A message needs text or an attachment" };
function hasMessageContent(payload) {
  return payload.text.trim() !== "" || (payload.attachments?.length ?? 0) > 0;
}
var ChatSendPayloadSchema = ChatMessageFieldsSchema.refine(hasMessageContent, MESSAGE_CONTENT_ERROR);
var ChatSendResultSchema = object({ queued: boolean2(), turnId: string2().min(1).optional() });
var ChatUiChoicePayloadSchema = object({
  chatId: ChatIdSchema,
  itemId: string2().min(1).max(256),
  blockId: string2().min(1).max(256),
  revision: string2().min(1).max(128),
  choiceId: string2().min(1).max(256),
  reads: record(string2().max(128), string2().max(128)).optional(),
  values: record(string2().max(128), unknown()).optional()
});
var ChatUiQueryPayloadSchema = object({
  chatId: ChatIdSchema,
  itemId: string2().min(1).max(256),
  blockId: string2().min(1).max(256),
  revision: string2().min(1).max(128),
  query: string2().min(1).max(128),
  values: record(string2().max(128), unknown()).optional()
});
var ChatUiLinkPayloadSchema = ChatUiChoicePayloadSchema.omit({ choiceId: true }).extend({ nodeId: string2().min(1).max(256) });
var ChatUiDiffPayloadSchema = ChatUiLinkPayloadSchema.extend({});
var ChatQueuePayloadSchema = object({
  chatId: ChatIdSchema,
  messageId: string2().min(1)
});
var ChatUnqueueResultSchema = object({
  message: ChatQueuedMessageSchema.optional()
});
var ChatEditQueuedPayloadSchema = ChatMessageFieldsSchema.omit({ delivery: true, requestId: true, listed: true }).extend({ messageId: string2().min(1) }).refine(hasMessageContent, MESSAGE_CONTENT_ERROR);
var ChatEditQueuedResultSchema = object({
  message: ChatQueuedMessageSchema.nullable()
});
var ChatMoveQueuedPayloadSchema = ChatQueuePayloadSchema.extend({ after: string2().min(1).nullable() });
var ChatMoveQueuedResultSchema = object({ moved: boolean2() });
var ChatStopQueuePayloadSchema = object({
  chatId: ChatIdSchema,
  stops: boolean2(),
  seq: number2().int().nonnegative().optional()
});
var ChatApprovePayloadSchema = object({
  chatId: ChatIdSchema,
  requestId: string2().min(1),
  decision: _enum(["allow", "allow-always", "deny"]),
  message: string2().optional()
});
var ChatDismissPayloadSchema = object({
  chatId: ChatIdSchema,
  itemId: string2().min(1)
});
var ChatAnswerPayloadSchema = object({
  chatId: ChatIdSchema,
  requestId: string2().min(1),
  answers: record(string2(), string2())
});
var ChatTurnDiffPayloadSchema = object({
  chatId: ChatIdSchema,
  turnId: string2().min(1)
});
var ChatTurnDiffResultSchema = object({ diff: ChatCheckpointDiffSchema.nullable() });
var ChatToolOutputPayloadSchema = object({
  chatId: ChatIdSchema,
  itemId: string2().min(1)
});
var ChatToolOutputResultSchema = object({ output: string2().nullable() });
var ChatBackgroundOutputResultSchema = object({
  output: string2(),
  size: number2().int().nonnegative(),
  truncated: boolean2(),
  ended: boolean2()
});
var CHAT_FORK_TITLE_MAX = 120;
var ChatForkPayloadSchema = object({
  chatId: ChatIdSchema,
  turnId: string2().min(1),
  title: string2().trim().min(1).max(CHAT_FORK_TITLE_MAX).optional(),
  viewId: string2().min(1).optional(),
  asView: boolean2().optional(),
  worktree: object({ branch: string2().trim().min(1).max(CHAT_FORK_TITLE_MAX).optional() }).optional(),
  filesAfterTurn: boolean2().optional(),
  provider: AgentKindSchema.optional(),
  selection: ModelSelectionSchema.optional(),
  account: ProviderAccountIdSchema.optional()
});
var ChatForkResultSchema = object({
  info: ChatInfoSchema,
  nodeId: string2(),
  viewId: string2(),
  edgeId: string2().nullable(),
  worktree: WorktreeSchema.optional()
});
var ChatContinueOnPayloadSchema = object({
  chatId: ChatIdSchema,
  account: ProviderAccountIdSchema
});
var ChatContinueOnResultSchema = object({
  chatId: ChatIdSchema,
  fork: ChatForkResultSchema.optional()
});
var ChatSummarizePayloadSchema = object({ chatId: ChatIdSchema });
var ChatSummarizeResultSchema = object({ turnId: string2() });
var ChatForkInfoPayloadSchema = object({ chatId: ChatIdSchema, turnId: string2().min(1) });
var ChatForkInfoResultSchema = object({
  repository: boolean2(),
  branches: array(string2()),
  branch: string2().nullable(),
  filesAfterTurn: boolean2()
});
var ChatListPayloadSchema = object({
  omitCommands: boolean2().optional()
});
var ChatListResultSchema = object({
  chats: lossyItems(array(ChatInfoSchema)),
  sendsOnce: boolean2().optional()
});
var GeneratedImageInputSchema = object({
  attachment: ChatAttachmentSchema.optional(),
  revisedPrompt: string2().optional(),
  transparentBackground: boolean2().optional()
});
// packages/contracts/src/chat-search.ts
var CHAT_SEARCH_MAX_HITS = 500;
var ChatSearchPayloadSchema = object({
  projectId: string2().min(1),
  query: string2().min(1).max(256),
  searchId: string2().min(1).max(64),
  limit: number2().int().min(1).max(CHAT_SEARCH_MAX_HITS).optional()
});
var ChatSearchHitSchema = object({
  chatId: string2().min(1),
  itemId: string2().min(1),
  author: _enum(["person", "agent"]),
  snippet: string2(),
  matchStart: number2().int().nonnegative(),
  matchLength: number2().int().nonnegative(),
  createdAt: number2()
});
var ChatSearchResultSchema = object({
  hits: array(ChatSearchHitSchema),
  chats: array(object({ chatId: string2().min(1), title: string2() })),
  searched: number2().int().nonnegative(),
  failed: array(object({ chatId: string2().min(1), title: string2(), reason: string2() })),
  truncated: boolean2(),
  cancelled: boolean2()
});
var ChatSearchCancelPayloadSchema = object({ searchId: string2().min(1).max(64) });
var ChatExternalPayloadSchema = object({ projectId: string2().min(1) });
var ChatExternalSessionSchema = object({
  provider: AgentKindSchema,
  account: ProviderAccountIdSchema.optional(),
  sessionId: string2().min(1),
  title: string2(),
  updatedAt: number2(),
  cwd: string2()
});
var ChatExternalResultSchema = object({
  sessions: array(ChatExternalSessionSchema),
  failed: array(object({ provider: AgentKindSchema, reason: string2() }))
});

// @adecore/diagram/dist/protocol.js
var DiagramShapeSchema = _enum(["rect", "round", "pill", "diamond", "cylinder"]);
var DIAGRAM_SHAPES = DiagramShapeSchema.options;
var DiagramDirectionSchema = _enum(["right", "down"]);
var DiagramEdgeStyleSchema = DrawingStrokeStyleSchema;
var DiagramNodeSchema = object({
  id: string2().min(1),
  label: string2(),
  sub: string2().optional(),
  shape: DiagramShapeSchema.optional(),
  tone: DrawingColorSchema.optional(),
  pos: tuple([number2(), number2()]).optional()
});
var DiagramGroupSchema = object({
  id: string2().min(1),
  label: string2(),
  wraps: array(string2().min(1)),
  tone: DrawingColorSchema.optional()
});
var DiagramEdgeSchema = object({
  from: string2().min(1),
  to: string2().min(1),
  label: string2().optional(),
  style: DiagramEdgeStyleSchema.optional(),
  tone: DrawingColorSchema.optional()
});
var DiagramMetaSchema = object({
  title: string2(),
  direction: DiagramDirectionSchema
});
var DIAGRAM_VERSION = 1;
var DIAGRAM_LIMITS = {
  nodes: 100,
  edges: 120
};
var DiagramContentSchema = object({
  meta: DiagramMetaSchema,
  nodes: array(DiagramNodeSchema),
  groups: array(DiagramGroupSchema),
  edges: array(DiagramEdgeSchema)
});
var DiagramDocumentSchema = DiagramContentSchema.extend({
  version: literal(DIAGRAM_VERSION),
  rev: number2().int().nonnegative()
});
function diagramProblemIn(content) {
  if (content.nodes.length > DIAGRAM_LIMITS.nodes) {
    return `A diagram holds at most ${DIAGRAM_LIMITS.nodes} nodes, and this one has ${content.nodes.length}`;
  }
  if (content.edges.length > DIAGRAM_LIMITS.edges) {
    return `A diagram holds at most ${DIAGRAM_LIMITS.edges} edges, and this one has ${content.edges.length}`;
  }
  const nodes = new Set;
  for (const node of content.nodes) {
    if (nodes.has(node.id)) {
      return `Two nodes share the id "${node.id}"`;
    }
    nodes.add(node.id);
  }
  const groups = new Set;
  const groupOf = new Map;
  for (const group of content.groups) {
    if (nodes.has(group.id) || groups.has(group.id)) {
      return `The group id "${group.id}" is already taken`;
    }
    groups.add(group.id);
    for (const id of group.wraps) {
      if (!nodes.has(id)) {
        return `The group "${group.id}" wraps "${id}", which is not a node`;
      }
      const other = groupOf.get(id);
      if (other === group.id) {
        return `The group "${group.id}" wraps "${id}" twice`;
      }
      if (other !== undefined) {
        return `The node "${id}" is in two groups, "${other}" and "${group.id}"`;
      }
      groupOf.set(id, group.id);
    }
  }
  for (const edge of content.edges) {
    for (const end of [edge.from, edge.to]) {
      if (!nodes.has(end)) {
        return `The edge from "${edge.from}" to "${edge.to}" names "${end}", which is not a node`;
      }
    }
  }
  return null;
}

// packages/contracts/src/agent.ts
var SubagentStopPayloadSchema = ChatStopSubagentPayloadSchema.extend({ childId: string2().min(1).optional() });

// packages/contracts/src/device.ts
var DeviceIdSchema = string2().min(1).max(256);
var DeviceBackendIdSchema = string2().min(1).max(64);
var DeviceCoordinateSchema = number2().finite().min(0).max(1);
var DeviceFrameSizeSchema = number2().int().min(1).max(8192);
var DevicePlatformSchema = _enum(["ios", "android"]);
var DeviceKindSchema = _enum(["simulator", "physical"]);
var DeviceStateSchema = _enum(["booted", "shutdown", "transitioning"]);
var DeviceVideoFormatSchema = _enum(["jpeg", "hevc", "h264"]);
var DeviceButtonSchema = _enum(["home", "back", "swipeHome", "appSwitcher", "lock", "siri", "volumeUp", "volumeDown", "power", "playPause"]);
var DeviceToolSchema = _enum([
  "openUrl",
  "launchApp",
  "terminateApp",
  "appearance",
  "textSize",
  "liquidGlass",
  "colorFilter",
  "reduceMotion",
  "increaseContrast",
  "reduceTransparency",
  "showBorders",
  "voiceOver",
  "location",
  "clearLocation",
  "permissions",
  "push",
  "capture",
  "record",
  "clipboard",
  "keyboard",
  "statusBar",
  "battery",
  "biometrics",
  "shake",
  "memoryWarning",
  "installApp",
  "addMedia",
  "erase",
  "fold",
  "camera"
]);
var AnnouncedListSchema = array(string2().min(1).max(64)).max(64);
var DeviceCapabilitiesSchema = object({
  boot: boolean2(),
  shutdown: boolean2(),
  stream: boolean2(),
  input: boolean2(),
  screenshot: boolean2(),
  buttons: AnnouncedListSchema.optional(),
  tools: AnnouncedListSchema.optional(),
  permissions: AnnouncedListSchema.optional()
});
var DeviceReferenceSchema = object({
  platform: DevicePlatformSchema,
  kind: DeviceKindSchema,
  name: string2().min(1).max(256),
  runtime: string2().min(1).max(256)
});
var DeviceInfoSchema = object({
  deviceId: DeviceIdSchema,
  backendId: DeviceBackendIdSchema,
  ...DeviceReferenceSchema.shape,
  state: DeviceStateSchema,
  reason: string2().min(1).max(64).optional(),
  capabilities: DeviceCapabilitiesSchema
});
var DeviceUnavailableSchema = object({
  platform: DevicePlatformSchema,
  code: string2().min(1).max(64),
  message: string2().max(1024)
});
var DeviceListResultSchema = object({
  devices: array(DeviceInfoSchema),
  unavailable: array(DeviceUnavailableSchema).max(16).optional()
});
var DeviceTargetPayloadSchema = object({
  deviceId: DeviceIdSchema,
  backendId: DeviceBackendIdSchema,
  platform: DevicePlatformSchema
});
var DeviceOpenPayloadSchema = DeviceTargetPayloadSchema.extend({
  stream: _enum(["http", "events"]).optional(),
  binary: boolean2().optional(),
  formats: array(DeviceVideoFormatSchema).max(8).optional()
});
var DeviceOpenResultSchema = DeviceInfoSchema.extend({
  streamId: string2().min(1).max(256)
});
var DeviceAppearanceSchema = _enum(["light", "dark"]);
var DeviceTextSizeSchema = _enum(["small", "default", "large", "extra-large"]);
var DeviceColorFilterSchema = _enum(["none", "grayscale", "red-green", "green-red", "blue-yellow"]);
var DeviceToggleSettingSchema = _enum(["reduceMotion", "increaseContrast", "reduceTransparency", "showBorders", "voiceOver"]);
var DevicePermissionSchema = _enum([
  "camera",
  "microphone",
  "photos",
  "contacts",
  "calendar",
  "reminders",
  "location",
  "motion",
  "media-library",
  "faceid"
]);
var DeviceLiquidGlassSchema = _enum(["clear", "tinted"]);
var DevicePermissionDecisionSchema = _enum(["grant", "revoke", "reset"]);
var DeviceStatusBarSchema = _enum(["clean", "default"]);
var DeviceFoldPoseSchema = _enum(["closed", "tent", "tabletop", "book", "open"]);
var DeviceBatteryLevelSchema = number2().int().min(0).max(100);
var DeviceHingeSchema = number2().int().min(0).max(180);
var DeviceSettingsSchema = object({
  appearance: DeviceAppearanceSchema.optional(),
  textSize: DeviceTextSizeSchema.optional(),
  reduceMotion: boolean2().optional(),
  increaseContrast: boolean2().optional(),
  reduceTransparency: boolean2().optional(),
  showBorders: boolean2().optional(),
  voiceOver: boolean2().optional(),
  liquidGlass: DeviceLiquidGlassSchema.optional(),
  colorFilter: DeviceColorFilterSchema.optional(),
  statusBar: DeviceStatusBarSchema.optional(),
  battery: object({ level: DeviceBatteryLevelSchema, charging: boolean2() }).optional(),
  biometricEnrolled: boolean2().optional(),
  hinge: DeviceHingeSchema.optional(),
  panel: _enum(["cover", "inner"]).optional(),
  recording: boolean2().optional(),
  recordingEnded: boolean2().optional()
});
var DeviceDetailSchema = DeviceTargetPayloadSchema.extend({ settings: DeviceSettingsSchema });
var DevicePowerSchema = object({
  level: DeviceBatteryLevelSchema,
  plugged: boolean2(),
  charging: boolean2(),
  source: string2().min(1).max(16).optional(),
  simulated: boolean2().optional()
});
var DevicePowerResultSchema = object({ power: DevicePowerSchema.nullable() });
var DeviceActionTarget = DeviceTargetPayloadSchema.shape;
var DeviceAppIdSchema = string2().trim().min(1).max(256);
var DeviceMachinePathSchema = string2().min(1).max(4096);
var DEVICE_ADD_MEDIA_MAX = 20;
var DeviceActionPayloadSchema = discriminatedUnion("action", [
  object({ ...DeviceActionTarget, action: literal("setAppearance"), value: DeviceAppearanceSchema }),
  object({ ...DeviceActionTarget, action: literal("setTextSize"), value: DeviceTextSizeSchema }),
  object({ ...DeviceActionTarget, action: literal("setToggle"), setting: DeviceToggleSettingSchema, value: boolean2() }),
  object({ ...DeviceActionTarget, action: literal("setLiquidGlass"), value: DeviceLiquidGlassSchema }),
  object({ ...DeviceActionTarget, action: literal("setColorFilter"), value: DeviceColorFilterSchema }),
  object({
    ...DeviceActionTarget,
    action: literal("setLocation"),
    latitude: number2().finite().min(-90).max(90),
    longitude: number2().finite().min(-180).max(180)
  }),
  object({ ...DeviceActionTarget, action: literal("clearLocation") }),
  object({
    ...DeviceActionTarget,
    action: literal("setPermission"),
    appId: DeviceAppIdSchema,
    permission: DevicePermissionSchema,
    decision: DevicePermissionDecisionSchema
  }),
  object({ ...DeviceActionTarget, action: literal("openUrl"), url: string2().trim().min(1).max(2048) }),
  object({ ...DeviceActionTarget, action: literal("launchApp"), appId: DeviceAppIdSchema }),
  object({ ...DeviceActionTarget, action: literal("terminateApp"), appId: DeviceAppIdSchema }),
  object({ ...DeviceActionTarget, action: literal("sendPush"), appId: DeviceAppIdSchema, payload: string2().min(1).max(16384) }),
  object({ ...DeviceActionTarget, action: literal("setStatusBar"), value: DeviceStatusBarSchema }),
  object({ ...DeviceActionTarget, action: literal("setBattery"), level: DeviceBatteryLevelSchema, charging: boolean2() }),
  object({ ...DeviceActionTarget, action: literal("resetBattery") }),
  object({
    ...DeviceActionTarget,
    action: literal("biometric"),
    sensor: _enum(["face", "finger"]),
    event: _enum(["enroll", "unenroll", "match", "nomatch"])
  }),
  object({ ...DeviceActionTarget, action: literal("shake") }),
  object({ ...DeviceActionTarget, action: literal("memoryWarning") }),
  object({ ...DeviceActionTarget, action: literal("setAllPermissions"), appId: DeviceAppIdSchema, decision: DevicePermissionDecisionSchema }),
  object({ ...DeviceActionTarget, action: literal("installApp"), path: DeviceMachinePathSchema }),
  object({ ...DeviceActionTarget, action: literal("addMedia"), paths: array(DeviceMachinePathSchema).min(1).max(DEVICE_ADD_MEDIA_MAX) }),
  object({ ...DeviceActionTarget, action: literal("erase") }),
  object({ ...DeviceActionTarget, action: literal("setFold"), value: DeviceFoldPoseSchema }),
  object({ ...DeviceActionTarget, action: literal("setHinge"), degrees: DeviceHingeSchema }),
  object({
    ...DeviceActionTarget,
    action: literal("setCamera"),
    appId: DeviceAppIdSchema,
    source: _enum(["placeholder", "file", "off"]),
    path: DeviceMachinePathSchema.optional()
  })
]);
var DeviceCaptureResultSchema = object({
  path: DeviceMachinePathSchema,
  width: number2().int().min(1).max(32768),
  height: number2().int().min(1).max(32768)
});
var DEVICE_IMPORT_CAPTURE_MAX_BYTES = 8 * 1024 * 1024;
var DeviceImportCapturePayloadSchema = object({
  deviceId: DeviceIdSchema,
  data: string2().max(11 * 1024 * 1024)
});
var DeviceRecordPayloadSchema = DeviceTargetPayloadSchema.extend({ mode: _enum(["start", "stop"]) });
var DeviceRecordResultSchema = object({ recording: boolean2(), path: DeviceMachinePathSchema.optional() });
var DeviceClipboardPayloadSchema = DeviceTargetPayloadSchema.extend({
  text: string2().max(1048576).optional(),
  paste: boolean2().optional()
});
var DeviceClipboardResultSchema = object({ text: string2().max(1048576) });
var DevicePointerInputSchema = object({
  kind: literal("pointer"),
  phase: _enum(["down", "move", "up"]),
  x: DeviceCoordinateSchema,
  y: DeviceCoordinateSchema,
  edge: _enum(["bottom"]).optional()
});
var DeviceMultiPointerInputSchema = object({
  kind: literal("multiPointer"),
  phase: _enum(["down", "move", "up"]),
  first: object({ x: DeviceCoordinateSchema, y: DeviceCoordinateSchema }),
  second: object({ x: DeviceCoordinateSchema, y: DeviceCoordinateSchema })
});
var DeviceScrollInputSchema = object({
  kind: literal("scroll"),
  deltaX: number2().finite().min(-1e6).max(1e6),
  deltaY: number2().finite().min(-1e6).max(1e6),
  x: DeviceCoordinateSchema,
  y: DeviceCoordinateSchema
});
var DeviceButtonInputSchema = object({
  kind: literal("button"),
  button: DeviceButtonSchema
});
var DeviceRotateInputSchema = object({
  kind: literal("rotate"),
  direction: _enum(["left", "right"])
});
var DeviceKeyInputSchema = object({
  kind: literal("key"),
  phase: _enum(["down", "up"]),
  usage: number2().int().min(1).max(65535)
});
var DeviceInputSchema = discriminatedUnion("kind", [
  DevicePointerInputSchema,
  DeviceMultiPointerInputSchema,
  DeviceScrollInputSchema,
  DeviceButtonInputSchema,
  DeviceRotateInputSchema,
  DeviceKeyInputSchema
]);
var DeviceInputPayloadSchema = DeviceTargetPayloadSchema.extend({ input: DeviceInputSchema });
var DeviceFrameSchema = object({
  deviceId: DeviceIdSchema,
  backendId: DeviceBackendIdSchema,
  platform: DevicePlatformSchema,
  sequence: number2().int().min(0).max(4294967295),
  width: DeviceFrameSizeSchema,
  height: DeviceFrameSizeSchema,
  format: DeviceVideoFormatSchema.optional(),
  keyFrame: boolean2().optional(),
  data: string2().max(11 * 1024 * 1024)
});
var DeviceAgentStepSchema = object({
  kind: string2().min(1).max(32),
  target: string2().min(1).max(256).optional(),
  description: string2().min(1).max(300),
  x: DeviceCoordinateSchema.optional(),
  y: DeviceCoordinateSchema.optional(),
  seq: number2().int().min(0)
});
var DeviceOperatedStateSchema = _enum(["running", "paused", "takenOver", "ended"]);
var DeviceOperatedSchema = object({
  backendId: DeviceBackendIdSchema,
  deviceId: DeviceIdSchema,
  nodeId: string2().min(1).nullable(),
  state: DeviceOperatedStateSchema,
  step: DeviceAgentStepSchema.nullable()
});
var DeviceOperationsResultSchema = object({ devices: array(DeviceOperatedSchema) });
var DeviceControlModeSchema = _enum(["pause", "resume", "takeOver"]);
var DeviceControlPayloadSchema = object({
  backendId: DeviceBackendIdSchema,
  deviceId: DeviceIdSchema,
  mode: DeviceControlModeSchema
});

// packages/contracts/src/bytes.ts
var ARCHIVE_ENTRY_PATH_MAX = 4096;
var ByteResourceSchema = discriminatedUnion("kind", [
  object({ kind: literal("attachment"), chatId: string2().min(1), attachmentId: string2().min(1) }),
  object({ kind: literal("projectIcon"), projectId: string2().min(1), theme: _enum(["light", "dark"]) }),
  object({ kind: literal("file"), path: string2().min(1), entry: string2().min(1).max(ARCHIVE_ENTRY_PATH_MAX).optional() }),
  object({ kind: literal("bundle"), bundleId: string2().min(1).max(64) }),
  object({
    kind: literal("artifact"),
    artifactId: string2().min(1).max(64),
    versionId: string2().min(1).max(64),
    file: number2().int().nonnegative().max(1024)
  }),
  object({ kind: literal("designPage"), pageId: string2().min(1).max(64) }),
  object({
    kind: literal("viewIcon"),
    projectId: string2().min(1),
    viewId: string2().min(1),
    theme: _enum(["light", "dark"]),
    version: string2().regex(/^[0-9a-f]{64}$/)
  })
]);
var BYTES_CHUNK_MAX = 256 * 1024;
var BUNDLE_MAX_BYTES = 256 * 1024 * 1024;
var BYTES_READ_MAX_BYTES = 32 * 1024 * 1024;
var CHAT_MODEL_MAX_BYTES = 50 * 1024 * 1024;
var BytesEncodingSchema = literal("deflate-raw");
var BytesReadPayloadSchema = object({
  resource: ByteResourceSchema,
  offset: number2().int().nonnegative(),
  length: number2().int().positive().max(BYTES_CHUNK_MAX),
  binary: boolean2().optional(),
  acceptEncoding: BytesEncodingSchema.optional()
});
var BytesReadResultSchema = object({
  mime: string2().min(1),
  size: number2().int().nonnegative(),
  version: string2().min(1),
  offset: number2().int().nonnegative(),
  data: string2(),
  language: string2().optional()
});
var BytesReadHeaderSchema = BytesReadResultSchema.omit({ data: true });
var BytesReplyHeaderSchema = BytesReadHeaderSchema.extend({
  encoding: BytesEncodingSchema.optional(),
  yields: literal(true).optional()
});
var BytesReplyHeadSchema = object({ id: string2().min(1), result: BytesReplyHeaderSchema });
var COMPRESSIBLE_MIME = new Set([
  "model/gltf-binary",
  "model/stl",
  "image/svg+xml",
  "application/json",
  "application/javascript",
  "application/ecmascript",
  "application/xml",
  "application/xhtml+xml",
  "application/sql",
  "application/graphql",
  "application/x-yaml",
  "application/toml"
]);
var BYTES_REPLY_MAX_BYTES = BYTES_CHUNK_MAX + 16 * 1024;

// packages/contracts/src/git.ts
var WorktreeTestsSchema = object({
  pending: object({ state: _enum(["running", "waiting", "approval"]), launchId: string2(), name: string2() }).optional(),
  result: object({
    launchId: string2(),
    name: string2(),
    exitCode: number2().int(),
    endedAt: number2(),
    commit: string2(),
    changed: boolean2(),
    commitsSince: number2().int().positive().optional()
  }).optional()
});
var WorktreeSizeSchema = object({
  files: number2().int().nonnegative(),
  added: number2().int().nonnegative(),
  deleted: number2().int().nonnegative()
});
var WorktreeSchema3 = WorktreeSchema.extend({
  tests: WorktreeTestsSchema.optional(),
  size: WorktreeSizeSchema.optional(),
  port: number2().int().optional()
});
var WorktreeAddPayloadSchema = object({
  repo: string2().min(1),
  branch: string2().min(1),
  projectId: string2().optional(),
  base: string2().min(1).optional(),
  port: number2().int().min(1).max(65535).optional()
});
var UncopiedFileSchema = object({ path: string2(), message: string2() });
var WorktreeAddResultSchema = object({
  worktree: WorktreeSchema3,
  created: boolean2(),
  skipped: array(string2()).optional(),
  uncopied: array(UncopiedFileSchema).optional()
});
var WorktreeListPayloadSchema = object({
  repo: string2().min(1),
  inspect: boolean2().optional(),
  paths: array(string2()).optional()
});
var WorktreeListResultSchema = object({
  worktrees: array(WorktreeSchema3)
});
var WorktreeRemovePayloadSchema = object({
  repo: string2().min(1),
  path: string2().min(1),
  force: boolean2().optional(),
  keepBranch: boolean2().optional(),
  stopAgent: boolean2().optional()
});
var WorktreeRemoveResultSchema = object({
  branchDeleted: boolean2().optional(),
  branchCommit: string2().optional()
});
var GitWorktreesEventSchema = object({
  repo: string2()
});
var WorktreeSetsPayloadSchema = object({
  folder: string2().min(1),
  loose: boolean2().optional()
});
var WorktreeSetMemberSchema = object({
  label: string2(),
  main: string2(),
  path: string2(),
  missing: boolean2().optional(),
  work: WorktreeWorkSchema.optional(),
  tests: WorktreeTestsSchema.optional(),
  size: WorktreeSizeSchema.optional()
});
var WorktreeSetLooseSchema = object({
  files: number2().int().nonnegative(),
  unreadable: array(string2())
});
var WorktreeSetSchema = object({
  path: string2(),
  branch: string2(),
  nodeId: string2().optional(),
  projectId: string2().optional(),
  members: array(WorktreeSetMemberSchema),
  skipped: array(string2()),
  loose: WorktreeSetLooseSchema.optional()
});
var WorktreeSetsResultSchema = object({
  sets: array(WorktreeSetSchema)
});
var WorktreeSetRemovePayloadSchema = object({
  folder: string2().min(1),
  path: string2().min(1),
  force: boolean2().optional(),
  stopAgent: boolean2().optional()
});
var GitFileStateSchema = _enum(["staged", "unstaged", "untracked", "conflicted"]);
var GitFileSchema = object({
  path: string2(),
  oldPath: string2().optional(),
  state: GitFileStateSchema,
  status: string2(),
  added: number2().int().nonnegative(),
  deleted: number2().int().nonnegative(),
  binary: boolean2()
});
var GitOperationSchema = _enum(["merge", "rebase", "cherry-pick", "revert"]);
var GIT_STATUS_MAX_FILES = 5000;
var GitStatusSchema = object({
  repo: boolean2(),
  operation: GitOperationSchema.optional(),
  root: string2().nullable(),
  worktree: boolean2().optional(),
  branch: string2().nullable(),
  detached: boolean2(),
  upstream: string2().nullable(),
  ahead: number2().int().nonnegative(),
  behind: number2().int().nonnegative(),
  base: string2().nullable(),
  mergeBase: string2().nullable(),
  files: array(GitFileSchema).max(GIT_STATUS_MAX_FILES),
  truncated: boolean2(),
  live: boolean2()
});
var GitCwdPayloadSchema = object({
  cwd: string2().min(1)
});
var gitWithin = string2().min(1).optional();
var GitStatusPayloadSchema = GitCwdPayloadSchema.extend({ within: gitWithin });
var GitWatchPayloadSchema = GitCwdPayloadSchema.extend({
  status: boolean2().optional()
});
var GitWatchResultSchema = object({
  status: GitStatusSchema.optional()
});
var GitRepoKindSchema = _enum(["root", "submodule", "nested"]);
var GitRepoSchema = object({
  path: string2(),
  label: string2(),
  name: string2().optional(),
  kind: GitRepoKindSchema,
  outside: boolean2().optional()
});
var GitReposPayloadSchema = object({
  folder: string2().min(1),
  fresh: boolean2().optional()
});
var GitReposResultSchema = object({
  repos: array(GitRepoSchema),
  truncated: boolean2()
});
var GitStatusEventSchema = object({
  cwd: string2(),
  status: GitStatusSchema
});
var GitChangedEventSchema = object({
  cwd: string2(),
  changedPaths: array(string2()).optional()
});
var GitDiffScopeSchema = _enum(["worktree", "base", "commit"]);
var GitDiffPayloadSchema = object({
  cwd: string2().min(1),
  path: string2().min(1).optional(),
  scope: GitDiffScopeSchema,
  commit: string2().min(1).optional(),
  staged: boolean2().optional(),
  ignoreWhitespace: boolean2().optional(),
  base: string2().min(1).optional(),
  omitNewText: boolean2().optional(),
  within: gitWithin
});
var GitDiffFileSchema = object({
  path: string2(),
  diff: string2(),
  added: number2().int().nonnegative(),
  deleted: number2().int().nonnegative(),
  binary: boolean2(),
  omitted: _enum(["binary", "too-large"]).optional(),
  kind: _enum(["add", "update", "delete"]).optional()
});
var GitCommitSchema = object({
  hash: string2(),
  shortHash: string2(),
  subject: string2(),
  author: string2(),
  at: number2().int(),
  committedAt: number2().int().optional(),
  refs: array(string2()),
  authorEmail: string2().optional(),
  remoteRefs: array(string2()).optional(),
  body: string2().optional()
});
var GitDiffResultSchema = GitDiffFileSchema.extend({
  files: array(GitDiffFileSchema).optional(),
  truncated: boolean2().optional(),
  commit: GitCommitSchema.optional(),
  oldPath: string2().optional(),
  oldText: string2().optional(),
  newText: string2().optional(),
  newTextOmitted: boolean2().optional(),
  newTextCheck: string2().optional()
});
var GitBlamePayloadSchema = object({
  cwd: string2().min(1),
  path: string2().min(1)
});
var GitBlameCommitSchema = object({
  hash: string2(),
  shortHash: string2(),
  author: string2(),
  email: string2(),
  at: number2().int(),
  summary: string2()
});
var GitBlameResultSchema = object({
  commits: array(GitBlameCommitSchema),
  lines: array(number2().int()),
  omitted: _enum(["untracked", "too-large"]).optional()
});
var GitIdentityPayloadSchema = object({
  paths: array(string2().min(1)).max(50)
});
var GIT_IDENTITY_MAX_COMMITS = 50;
var GitIdentitySchema = object({
  path: string2(),
  rootCommits: array(string2()).max(GIT_IDENTITY_MAX_COMMITS),
  remoteUrl: string2().optional(),
  branch: string2().optional(),
  heads: array(string2()).max(GIT_IDENTITY_MAX_COMMITS)
});
var GitIdentityMissSchema = object({
  path: string2(),
  error: _enum(["not-a-repository", "timed-out"])
});
var GitIdentityResultSchema = object({
  identities: array(union([GitIdentitySchema, GitIdentityMissSchema]))
});
var GitStagePayloadSchema = object({
  cwd: string2().min(1),
  paths: array(string2().min(1)).min(1),
  staged: boolean2()
});
var GitDiscardPayloadSchema = object({
  cwd: string2().min(1),
  paths: array(string2().min(1)).min(1)
});
var GitDiscardResultSchema = object({
  stash: string2().nullable()
});
var GitRefSchema = object({
  name: string2(),
  fullName: string2().optional(),
  kind: _enum(["local", "remote"]),
  current: boolean2(),
  isDefault: boolean2(),
  worktree: string2().optional(),
  commit: string2().optional(),
  at: number2().int()
});
var GitRefCommitPayloadSchema = object({
  cwd: string2().min(1),
  ref: string2().min(1)
});
var GitRefCommitResultSchema = object({
  commit: string2(),
  subject: string2()
});
var GitStashSchema = object({
  ref: string2(),
  message: string2()
});
var GitRefsResultSchema = object({
  refs: array(GitRefSchema),
  current: string2().nullable(),
  stashes: array(GitStashSchema)
});
var GitLogPayloadSchema = object({
  cwd: string2().min(1),
  limit: number2().int().positive().max(200).optional(),
  cursor: string2().optional(),
  within: gitWithin,
  withBody: boolean2().optional()
});
var GitLogResultSchema = object({
  commits: array(GitCommitSchema),
  cursor: string2().nullable()
});
var GIT_FIND_COMMITS_MAX = 100;
var GitFindCommitsPayloadSchema = object({
  cwd: string2().min(1),
  folder: string2().min(1).optional(),
  hashes: array(string2().regex(/^[0-9a-f]{7,64}$/)).min(1).max(GIT_FIND_COMMITS_MAX)
});
var GitFoundCommitSchema = object({
  hash: string2(),
  sha: string2(),
  subject: string2(),
  cwd: string2()
});
var GitFindCommitsResultSchema = object({
  commits: array(GitFoundCommitSchema)
});
var GitAuthorsResultSchema = object({
  authors: array(object({
    email: string2(),
    id: number2().int().positive()
  })).max(100)
});
var GitActionKindSchema = _enum([
  "fetch",
  "pull",
  "push",
  "publish",
  "force-push",
  "sync",
  "checkout",
  "create-branch",
  "rename-branch",
  "delete-branch",
  "merge",
  "rebase",
  "stash",
  "stash-pop",
  "commit",
  "commit-push"
]);
var GitActionPayloadSchema = object({
  cwd: string2().min(1),
  actionId: string2().min(1),
  kind: GitActionKindSchema,
  ref: string2().min(1).optional(),
  name: string2().min(1).optional(),
  subject: string2().optional(),
  body: string2().optional(),
  stageAll: boolean2().optional(),
  stash: boolean2().optional(),
  force: boolean2().optional(),
  strategy: _enum(["merge", "rebase"]).optional(),
  amend: boolean2().optional()
});
var GitActionResultSchema = object({
  actionId: string2(),
  summary: string2(),
  output: string2(),
  commit: object({ hash: string2(), subject: string2() }).optional(),
  conflicts: array(string2()).optional()
});
var GitActionPhaseSchema = _enum(["start", "fetch", "stage", "commit", "push", "pull", "branch", "stash", "merge", "rebase", "done", "failed"]);
var GitProgressEventSchema = object({
  cwd: string2(),
  actionId: string2(),
  phase: GitActionPhaseSchema,
  line: string2()
});
var GitCancelPayloadSchema = object({
  actionId: string2().min(1)
});
var GitClonePayloadSchema = object({
  actionId: string2().min(1),
  url: string2().min(1).max(2048),
  path: string2().min(1).max(4096)
});
var GitCloneResultSchema = object({
  path: string2(),
  output: string2()
});
var IGNORED_COPY_MAX_BYTES = 1024 * 1024;
var GitIgnoredFilesResultSchema = object({
  root: string2(),
  prefix: string2(),
  files: array(object({
    path: string2(),
    size: number2(),
    link: boolean2(),
    mode: number2().int().optional()
  })),
  truncated: boolean2()
});
var WorktreeFilesChoiceSchema = object({
  files: array(string2().min(1).max(4096)).max(2000),
  peers: boolean2()
});
var WorktreeFilesPayloadSchema = object({ projectId: string2().min(1) });
var WorktreeFilesResultSchema = object({
  choice: WorktreeFilesChoiceSchema.nullable(),
  files: array(object({ path: string2(), size: number2(), link: boolean2() })),
  truncated: boolean2()
});
var WorktreeFilesSavePayloadSchema = WorktreeFilesChoiceSchema.extend({ projectId: string2().min(1) });
var WorktreeFilesCopyPayloadSchema = object({ projectId: string2().min(1), path: string2().min(1) });
var WorktreeFilesCopyResultSchema = object({ uncopied: array(UncopiedFileSchema) });
var WorktreePortSettingsSchema = object({
  on: boolean2(),
  variable: string2().max(64).regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
});
var WorktreePortPayloadSchema = object({
  projectId: string2().min(1),
  port: number2().int().min(1).max(65535).optional()
});
var WorktreePortTakenSchema = object({
  by: _enum(["launch", "worktree", "ruimte", "other"]),
  name: string2().optional()
});
var WorktreePortResultSchema = WorktreePortSettingsSchema.extend({
  port: number2().int(),
  taken: WorktreePortTakenSchema.optional()
});
var WorktreePortSavePayloadSchema = WorktreePortSettingsSchema.extend({ projectId: string2().min(1) });
var GitCapabilitiesResultSchema = object({
  gh: boolean2(),
  messageProvider: AgentKindSchema.nullable(),
  amend: boolean2().optional()
});
var GitSuggestMessagePayloadSchema = object({
  cwd: string2().min(1),
  actionId: string2().min(1),
  provider: AgentKindSchema.optional()
});
var GitSuggestMessageResultSchema = object({
  subject: string2(),
  body: string2()
});
var GitConflictKindSchema = _enum(["text", "binary", "deleted-by-us", "deleted-by-them", "submodule"]);
var GitConflictFileSchema = object({
  path: string2(),
  kind: GitConflictKindSchema
});
var GitConflictsResultSchema = object({
  operation: GitOperationSchema.nullable(),
  ours: string2(),
  theirs: string2(),
  files: array(GitConflictFileSchema)
});
var GitConflictPayloadSchema = object({
  cwd: string2().min(1),
  path: string2().min(1)
});
var GitConflictResultSchema = object({
  path: string2(),
  kind: GitConflictKindSchema,
  base: string2().nullable(),
  ours: string2().nullable(),
  theirs: string2().nullable(),
  hash: string2(),
  omitted: _enum(["binary", "too-large"]).optional()
});
var GitResolvePayloadSchema = object({
  cwd: string2().min(1),
  path: string2().min(1),
  content: string2().optional(),
  take: _enum(["ours", "theirs", "delete"]).optional(),
  hash: string2().optional()
});
var GitResolveResultSchema = object({
  remaining: number2().int().nonnegative()
});
var GitOperationPayloadSchema = object({
  cwd: string2().min(1),
  actionId: string2().min(1),
  action: _enum(["continue", "abort"])
});
var GitResolveBlockSchema = object({
  index: number2().int().nonnegative(),
  fingerprint: string2(),
  lines: array(string2())
});
var GitResolveAiPayloadSchema = object({
  cwd: string2().min(1),
  path: string2().min(1),
  actionId: string2().min(1),
  provider: AgentKindSchema.optional()
});
var GitResolveAiResultSchema = object({
  blocks: array(GitResolveBlockSchema),
  note: string2().optional()
});
var WorktreeMergeStrategySchema = _enum(["merge", "squash", "rebase"]);
var WorktreeMergePayloadSchema = object({
  repo: string2().min(1),
  path: string2().min(1),
  actionId: string2().min(1),
  strategy: WorktreeMergeStrategySchema,
  commitFirst: boolean2().optional(),
  subject: string2().optional(),
  body: string2().optional(),
  remove: boolean2().optional(),
  stopAgent: boolean2().optional(),
  into: string2().min(1).optional()
});
var WorktreeMergeResultSchema = GitActionResultSchema.extend({
  cwd: string2().optional(),
  into: string2().optional(),
  removed: boolean2().optional(),
  branchDeleted: boolean2().optional(),
  kept: string2().optional()
});
var MERGE_PROPOSAL_STRATEGIES = ["merge", "squash", "rebase"];
var MergeProposalStrategySchema = _enum(MERGE_PROPOSAL_STRATEGIES);
var MergeHookSchema = object({
  name: string2().min(1).max(256),
  events: array(string2().min(1).max(64)).min(1).max(32),
  path: string2().max(4096).optional(),
  command: string2().max(4096).optional()
});
var MergeProposalSchema = object({
  proposalId: string2().min(1).max(64),
  chatId: string2().min(1),
  branch: string2().min(1),
  into: string2().min(1),
  target: string2().min(1),
  strategy: MergeProposalStrategySchema,
  hooks: array(MergeHookSchema).max(64),
  stale: boolean2(),
  createdAt: number2(),
  expiresAt: number2(),
  worktree: object({
    path: string2().min(1),
    base: string2().optional(),
    size: WorktreeSizeSchema.optional(),
    tests: WorktreeTestsSchema.optional()
  }).optional()
});
var MergeProposalsSchema = object({ proposals: array(MergeProposalSchema).max(100) });
var MergeProposalAnswerPayloadSchema = object({ proposalId: MergeProposalSchema.shape.proposalId });
var MergeProposalAnswerResultSchema = object({ accepted: boolean2() });
var GitBundlePayloadSchema = object({
  path: string2().min(1),
  from: _enum(["files", "head", "branch"]),
  branch: string2().min(1).optional(),
  haves: array(string2().min(1).max(64)).max(200),
  name: string2().min(1).max(120)
});
var GitBundleResultSchema = object({
  bundleId: string2().min(1).max(64),
  size: number2().int().nonnegative(),
  sha256: string2().length(64),
  commit: string2().min(1),
  base: string2().nullable(),
  untrusted: boolean2().optional()
});
var GitBundlePutPayloadSchema = object({
  bundleId: string2().min(1).max(64),
  offset: number2().int().nonnegative(),
  data: string2().max(Math.ceil(BYTES_CHUNK_MAX * 4 / 3) + 4),
  total: number2().int().positive().optional()
});
var GitBundlePutResultSchema = object({ received: number2().int().nonnegative() });
var GitFetchBundlePayloadSchema = object({
  projectId: string2().min(1),
  bundleId: string2().min(1).max(64),
  sha256: string2().length(64),
  branch: string2().min(1).max(200),
  into: _enum(["worktree", "remote-ref"]),
  machine: string2().min(1).max(120).optional(),
  untrusted: boolean2().optional()
});
var GitFetchBundleResultSchema = object({
  path: string2().optional(),
  branch: string2(),
  commit: string2(),
  uncopied: array(UncopiedFileSchema).optional()
});
var GitCompareModeSchema = _enum(["merge-base", "tips"]);
var CommitOidSchema = string2().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
var CompareRefSchema = string2().min(1).max(1024).regex(/^[^\0]+$/);
var GitComparePageSchema = object({
  commits: array(GitCommitSchema).max(100),
  next: number2().int().nonnegative().nullable()
});
var GitComparePayloadSchema = object({
  cwd: string2().min(1),
  from: CompareRefSchema,
  to: CompareRefSchema,
  mode: GitCompareModeSchema.default("merge-base")
});
var GitCompareResultSchema = object({
  from: CompareRefSchema,
  to: CompareRefSchema,
  fromCommit: CommitOidSchema,
  toCommit: CommitOidSchema,
  baseCommit: CommitOidSchema,
  mode: GitCompareModeSchema,
  diff: GitDiffResultSchema,
  left: GitComparePageSchema,
  right: GitComparePageSchema
});
var GitCompareCommitsPayloadSchema = object({
  cwd: string2().min(1),
  fromCommit: CommitOidSchema,
  toCommit: CommitOidSchema,
  side: _enum(["left", "right"]),
  skip: number2().int().min(0).max(1e6).default(0),
  limit: number2().int().min(1).max(100).default(30)
});
var GIT_BLOB_MAX_BYTES = 512 * 1024;
var GitBlobPayloadSchema = object({
  cwd: string2().min(1),
  commit: CommitOidSchema,
  path: string2().min(1).max(4096)
});
var GitBlobResultSchema = object({
  commit: CommitOidSchema,
  path: string2(),
  text: string2().max(GIT_BLOB_MAX_BYTES).optional(),
  omitted: _enum(["missing", "binary", "too-large", "gitlink", "not-file"]).optional(),
  symlink: boolean2().optional(),
  language: string2().optional()
});
var GitWorkingAgentsPayloadSchema = object({
  paths: array(string2().min(1)).max(100)
});
var GitWorkingAgentSchema = object({
  nodeId: string2(),
  title: string2()
});
var GitWorkingAgentsResultSchema = object({
  agents: array(GitWorkingAgentSchema)
});

// packages/contracts/src/node-accents.ts
var NODE_ACCENT_NAMES = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose"
];
var NODE_ACCENT_COLORS = {
  red: "#e7000b",
  orange: "#f54900",
  amber: "#e17100",
  yellow: "#d08700",
  lime: "#5ea500",
  green: "#00a63e",
  emerald: "#009966",
  teal: "#009689",
  cyan: "#0092b8",
  sky: "#0084d1",
  blue: "#155dfc",
  indigo: "#4f39f6",
  violet: "#7f22fe",
  purple: "#9810fa",
  fuchsia: "#c800de",
  pink: "#e60076",
  rose: "#ec003f"
};

// packages/contracts/src/project-icons.ts
var PROJECT_ICON_NAMES = [
  "box",
  "boxes",
  "package",
  "layers",
  "code",
  "terminal",
  "cpu",
  "circuit-board",
  "memory-stick",
  "pc-case",
  "laptop",
  "monitor",
  "smartphone",
  "tablet",
  "webcam",
  "printer",
  "hard-drive",
  "usb",
  "database",
  "server",
  "container",
  "network",
  "router",
  "ethernet-port",
  "cable",
  "plug",
  "wifi",
  "radio-tower",
  "satellite-dish",
  "cloud",
  "globe",
  "rocket",
  "zap",
  "flame",
  "sparkles",
  "star",
  "heart",
  "flag",
  "bookmark",
  "folder",
  "file-text",
  "book",
  "puzzle",
  "palette",
  "brush",
  "camera",
  "music",
  "video",
  "gamepad-2",
  "bot",
  "brain",
  "beaker",
  "wrench",
  "hammer",
  "shield",
  "key",
  "compass",
  "map",
  "leaf",
  "coffee",
  "pin",
  "target",
  "lightbulb",
  "archive",
  "inbox",
  "house",
  "briefcase",
  "code-xml",
  "braces",
  "square-terminal",
  "file-code",
  "binary",
  "regex",
  "variable",
  "blocks",
  "component",
  "git-branch",
  "git-merge",
  "git-pull-request",
  "git-fork",
  "bug",
  "test-tube-diagonal",
  "flask-conical",
  "workflow",
  "webhook",
  "bot-message-square",
  "brain-circuit",
  "wand-sparkles",
  "messages-square",
  "scan-eye",
  "audio-waveform",
  "app-window",
  "layout-dashboard",
  "layout-template",
  "panels-top-left",
  "mouse-pointer-click",
  "shopping-cart",
  "store",
  "mail",
  "server-cog",
  "cloud-cog",
  "gauge",
  "activity",
  "scroll-text",
  "bell",
  "lock",
  "fingerprint-pattern",
  "chart-line",
  "chart-column",
  "chart-pie",
  "table",
  "sheet",
  "calculator",
  "sigma",
  "atom",
  "dna",
  "telescope",
  "orbit",
  "microchip",
  "keyboard",
  "mouse",
  "headphones",
  "watch",
  "battery",
  "bluetooth",
  "thermometer",
  "pen-tool",
  "pencil-ruler",
  "shapes",
  "frame",
  "swatch-book",
  "type",
  "image",
  "film",
  "clapperboard",
  "mic",
  "notebook",
  "notebook-pen",
  "library-big",
  "newspaper",
  "graduation-cap",
  "languages",
  "quote",
  "presentation",
  "megaphone",
  "list-todo",
  "square-kanban",
  "clipboard-list",
  "calendar",
  "milestone",
  "trophy",
  "hourglass",
  "timer",
  "users",
  "handshake",
  "wallet",
  "sprout",
  "trees",
  "mountain",
  "sun",
  "moon",
  "plane",
  "ship",
  "anchor",
  "life-buoy",
  "pizza",
  "gift",
  "dumbbell",
  "bike",
  "paw-print",
  "tag",
  "link",
  "eye",
  "search",
  "hash",
  "crown",
  "gem",
  "award",
  "face-slightly-smiling",
  "thumbs-up",
  "clock",
  "clover",
  "command",
  "parentheses",
  "asterisk",
  "file-braces",
  "file-diff",
  "folder-git-2",
  "git-commit-horizontal",
  "git-compare",
  "combine",
  "refresh-cw",
  "toggle-right",
  "construction",
  "message-circle",
  "speech",
  "brain-cog",
  "waypoints",
  "route",
  "split",
  "scan-text",
  "drama",
  "shopping-bag",
  "credit-card",
  "qr-code",
  "rss",
  "at-sign",
  "send",
  "share-2",
  "text-cursor-input",
  "monitor-smartphone",
  "user-round",
  "person-wheelchair-mobility",
  "cookie",
  "database-backup",
  "server-crash",
  "cloud-upload",
  "logs",
  "radar",
  "siren",
  "triangle-exclamation-point",
  "shield-check",
  "key-round",
  "globe-lock",
  "vault",
  "power",
  "chart-area",
  "chart-scatter",
  "chart-network",
  "chart-candlestick",
  "trending-up",
  "percent",
  "funnel",
  "pi",
  "infinity",
  "microscope",
  "magnet",
  "binoculars",
  "tv",
  "speaker",
  "joystick",
  "nfc",
  "cctv",
  "drone",
  "fan",
  "solar-panel",
  "plug-zap",
  "battery-charging",
  "pipette",
  "contrast",
  "blend",
  "spline",
  "vector-square",
  "ruler",
  "crop",
  "paint-roller",
  "stamp",
  "images",
  "aperture",
  "projector",
  "mic-signal",
  "radio",
  "volume-2",
  "disc-3",
  "piano",
  "guitar",
  "drum",
  "cassette-tape",
  "pen",
  "feather",
  "highlighter",
  "sticky-note",
  "book-open",
  "scroll",
  "text-initial",
  "signature",
  "school",
  "lectern",
  "list-checks",
  "clipboard-check",
  "calendar-check",
  "alarm-clock",
  "map-pin",
  "repeat",
  "goal",
  "vote",
  "contact",
  "banknote",
  "coins",
  "receipt",
  "piggy-bank",
  "hand-coins",
  "landmark",
  "building-complex",
  "factory",
  "warehouse",
  "truck",
  "scale",
  "gavel",
  "id-card",
  "hard-hat",
  "dices",
  "swords",
  "chess-knight",
  "spade",
  "ghost",
  "skull",
  "castle",
  "toy-brick",
  "volleyball",
  "ferris-wheel",
  "party-popper",
  "ticket",
  "sofa",
  "lamp",
  "bed-double",
  "bath",
  "door-open",
  "refrigerator",
  "washing-machine",
  "heater",
  "toolbox",
  "shovel",
  "heart-pulse",
  "stethoscope",
  "pill",
  "syringe",
  "hospital",
  "baby",
  "person-arms-spread",
  "footprints",
  "utensils",
  "chef-hat",
  "cooking-pot",
  "soup",
  "salad",
  "sandwich",
  "croissant",
  "cake-slice",
  "ice-cream-cone",
  "apple",
  "cherry",
  "carrot",
  "wheat",
  "egg",
  "beer",
  "wine",
  "car",
  "bus",
  "train-front",
  "motorbike",
  "sailboat",
  "caravan",
  "helicopter",
  "tent",
  "luggage",
  "backpack",
  "hotel",
  "fuel",
  "earth",
  "flower-2",
  "tree-pine",
  "tree-palm",
  "waves-horizontal",
  "volcano",
  "snowflake",
  "cloud-sun",
  "cloud-lightning",
  "wind",
  "droplets",
  "umbrella",
  "rainbow",
  "cat",
  "dog",
  "bird",
  "fish",
  "rabbit",
  "turtle",
  "squirrel",
  "snail"
];
function isProjectIconName(value) {
  return PROJECT_ICON_NAMES.includes(value);
}

// packages/contracts/src/project.ts
var ProjectIdSchema = string2().min(1);
var NodeKindSchema = _enum(["terminal", "chat", "browser", "device", "group", "note", "drawing", "diagram", "file", "artifact", "routine", "design"]);
var UNKNOWN_KIND = "unknown";
var KNOWN_NODE_KINDS = new Set(NodeKindSchema.options);
var UNKNOWN_NODE_SIZE = { w: 320, h: 200 };
var RawEntrySchema = record(string2(), unknown());
function keepingUnknown(schema) {
  return schema.loose();
}
function pickKeepingUnknown(schema, mask, extra) {
  const kept = new Set([...Object.keys(mask), ...Object.keys(extra ?? {})]);
  const dropped = Object.keys(schema.shape).filter((key) => !kept.has(key));
  return schema.pick(mask).extend(extra ?? {}).loose().overwrite((value) => {
    const rest = { ...value };
    for (const key of dropped) {
      delete rest[key];
    }
    return rest;
  });
}
function finiteOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function positiveOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
function unknownNodeFrameOf(raw) {
  return {
    id: raw.id,
    title: typeof raw.title === "string" ? raw.title : String(raw.kind),
    x: finiteOr(raw.x, 0),
    y: finiteOr(raw.y, 0),
    w: positiveOr(raw.w, UNKNOWN_NODE_SIZE.w),
    h: positiveOr(raw.h, UNKNOWN_NODE_SIZE.h)
  };
}
var UNKNOWN_NODE_WRITABLE = ["id", "x", "y", "w", "h"];
function readEntry(value, known, stored, wrap) {
  if (!isRecord(value)) {
    return value;
  }
  const entry = value.kind === UNKNOWN_KIND && isRecord(value.raw) ? stored(value) : value;
  if (!isRecord(entry) || typeof entry.kind !== "string" || entry.kind === "" || entry.kind === UNKNOWN_KIND || known.has(entry.kind)) {
    return entry;
  }
  if (typeof entry.id !== "string" || entry.id === "") {
    return entry;
  }
  return wrap(entry);
}
var NodeTitleSourceSchema = _enum(["auto", "user"]);
var ProjectNodeSchema = keepingUnknown(object({
  id: string2().min(1),
  kind: union([NodeKindSchema, literal(UNKNOWN_KIND)]),
  title: string2(),
  titleSource: NodeTitleSourceSchema.optional(),
  x: number2(),
  y: number2(),
  w: number2().positive(),
  h: number2().positive(),
  accent: string2().optional(),
  cwd: string2().optional(),
  command: string2().optional(),
  resume: string2().optional(),
  provider: AgentKindSchema.optional(),
  account: ProviderAccountIdSchema.optional(),
  providerFixed: boolean2().optional(),
  runtimeMode: RuntimeModeSchema.optional(),
  url: string2().optional(),
  browserOwner: string2().min(1).optional(),
  device: DeviceReferenceSchema.optional(),
  collapsed: boolean2().optional(),
  memberIds: array(string2()).optional(),
  membersListed: boolean2().optional(),
  expandedHeight: number2().positive().optional(),
  worktree: object({ path: string2(), branch: string2() }).optional(),
  body: string2().optional(),
  color: string2().optional(),
  viewId: string2().optional(),
  path: string2().optional(),
  raw: RawEntrySchema.optional(),
  machine: string2().min(1).optional(),
  artifact: object({ id: string2().min(1).max(64), version: string2().min(1).max(64).optional() }).optional(),
  routine: string2().min(1).max(64).optional(),
  chats: array(RawEntrySchema).optional(),
  accentStrength: string2().optional()
}));
function storedNodeOf(node) {
  if (node.kind !== UNKNOWN_KIND || !node.raw) {
    return node;
  }
  const read = unknownNodeFrameOf(node.raw);
  const stored = { ...node.raw };
  for (const key of UNKNOWN_NODE_WRITABLE) {
    if (node[key] !== read[key]) {
      stored[key] = node[key];
    }
  }
  return stored;
}
var CanvasNodeSchema = preprocess((value) => readEntry(value, KNOWN_NODE_KINDS, (entry) => storedNodeOf(entry), (raw) => ({ ...unknownNodeFrameOf(raw), kind: UNKNOWN_KIND, raw })), ProjectNodeSchema);
var ProjectTextSchema = keepingUnknown(object({
  id: string2().min(1),
  x: number2(),
  y: number2(),
  text: string2(),
  size: number2().positive(),
  font: DrawingFontSchema.optional(),
  bold: boolean2().optional(),
  italic: boolean2().optional(),
  underline: boolean2().optional(),
  strikethrough: boolean2().optional(),
  align: _enum(["left", "center", "right"]).optional(),
  maxWidth: number2().positive().optional(),
  color: string2().optional()
}));
var LINE_STYLE_SCHEMAS = {
  stroke: _enum(["ink", "muted", "accent", ...NODE_ACCENT_NAMES]),
  strokeWidth: DrawingStrokeWidthSchema,
  strokeStyle: DrawingStrokeStyleSchema
};
var LINE_STYLE_DEFAULTS = { stroke: "ink", strokeWidth: 2, strokeStyle: "solid" };
var LINE_STYLE_KEYS = Object.keys(LINE_STYLE_SCHEMAS);
function isReadableLineStyle(key, value) {
  return LINE_STYLE_SCHEMAS[key].safeParse(value).success;
}
var ProjectCanvasLineObjectSchema = keepingUnknown(object({
  id: string2().min(1),
  x: number2().finite(),
  y: number2().finite(),
  endX: number2().finite(),
  endY: number2().finite(),
  ...LINE_STYLE_SCHEMAS,
  arrowStart: boolean2().optional(),
  arrowEnd: boolean2().optional(),
  raw: RawEntrySchema.optional()
}));
function storedLineOf(line) {
  const { raw, ...read } = line;
  if (!raw) {
    return line;
  }
  const stored = { ...raw };
  for (const key of Object.keys(stored)) {
    if (!(key in read)) {
      delete stored[key];
    }
  }
  for (const [key, value] of Object.entries(read)) {
    const kept = LINE_STYLE_KEYS.includes(key) && !isReadableLineStyle(key, raw[key]) && value === LINE_STYLE_DEFAULTS[key];
    stored[key] = kept ? raw[key] : value;
  }
  return stored;
}
function readLine(value) {
  if (!isRecord(value)) {
    return value;
  }
  const entry = isRecord(value.raw) ? storedLineOf(value) : value;
  const unreadable = LINE_STYLE_KEYS.filter((key) => !isReadableLineStyle(key, entry[key]));
  if (unreadable.length === 0) {
    return entry;
  }
  return { ...entry, ...Object.fromEntries(unreadable.map((key) => [key, LINE_STYLE_DEFAULTS[key]])), raw: entry };
}
var ProjectCanvasLineSchema = preprocess(readLine, ProjectCanvasLineObjectSchema);
var NodeSideSchema = _enum(["top", "right", "bottom", "left"]);
var ProjectEdgeSchema = looseObject({
  id: string2().min(1),
  from: string2().min(1),
  to: string2().min(1),
  label: string2().optional(),
  fromSide: NodeSideSchema.optional(),
  toSide: NodeSideSchema.optional(),
  role: string2().optional()
});
var EDGE_ROLES = ["context", "target", "origin"];
var EdgeRoleSchema = _enum(EDGE_ROLES);
var KNOWN_EDGE_ROLES = new Set(EDGE_ROLES);
var ProjectLayoutSchema = keepingUnknown(object({
  name: string2().min(1),
  nodes: record(string2(), keepingUnknown(object({ x: number2(), y: number2(), w: number2().positive(), h: number2().positive() }))),
  texts: record(string2(), keepingUnknown(object({ x: number2(), y: number2() })))
}));
var ProjectIconNameSchema = string2().min(1).max(64);
var ProjectIconChoiceSchema = object({ kind: literal("lucide"), value: ProjectIconNameSchema });
var ViewImageVariantSchema = object({
  digest: string2().regex(/^[0-9a-f]{64}$/),
  ext: string2().regex(/^[a-z0-9]{1,8}$/)
});
var ViewImageSchema = object({
  light: ViewImageVariantSchema,
  dark: ViewImageVariantSchema.optional()
});
var ProjectIconSchema = discriminatedUnion("kind", [
  ProjectIconChoiceSchema,
  object({ kind: literal("image"), value: string2(), version: string2() }),
  object({ kind: literal("initial"), value: string2() })
]);
function initialIconOf(name) {
  return { kind: "initial", value: [...name.trim()][0]?.toUpperCase() ?? "?" };
}
var ProjectNameSourceSchema = _enum(["chosen", "folder"]);
var CreatedBySchema = string2().min(1).optional();
var VIEW_ICON_IMAGE = { iconImage: ViewImageSchema.optional() };
var ViewBaseSchema = keepingUnknown(object({
  id: string2().min(1),
  name: string2().min(1),
  titleSource: NodeTitleSourceSchema.optional(),
  icon: ProjectIconChoiceSchema.optional(),
  createdBy: CreatedBySchema
}));
var STANDALONE_FIELDS = {
  cwd: true,
  command: true,
  resume: true,
  provider: true,
  account: true,
  providerFixed: true,
  runtimeMode: true,
  accent: true,
  artifact: true,
  accentStrength: true
};
var STANDALONE_KEYS = Object.keys(STANDALONE_FIELDS);
var StandaloneNodeSchema = pickKeepingUnknown(ProjectNodeSchema, STANDALONE_FIELDS);
var ProjectCanvasViewSchema = ViewBaseSchema.extend({
  kind: literal("canvas"),
  nodes: array(CanvasNodeSchema),
  texts: array(ProjectTextSchema),
  edges: array(ProjectEdgeSchema),
  layouts: array(ProjectLayoutSchema).default([]),
  lines: array(ProjectCanvasLineSchema).optional(),
  hidden: boolean2().optional(),
  ...VIEW_ICON_IMAGE
});
var ProjectSeparatorViewSchema = keepingUnknown(object({
  kind: literal("separator"),
  id: string2().min(1),
  name: string2().min(1).optional(),
  createdBy: CreatedBySchema
}));
var ProjectSubheaderViewSchema = keepingUnknown(object({
  kind: literal("subheader"),
  id: string2().min(1),
  name: string2().min(1),
  createdBy: CreatedBySchema
}));
var ProjectChatViewSchema = ViewBaseSchema.extend({
  kind: literal("chat"),
  node: StandaloneNodeSchema,
  empty: boolean2().optional(),
  hidden: boolean2().optional(),
  drawnBy: string2().min(1).optional(),
  ...VIEW_ICON_IMAGE
});
var DesignChatSchema = keepingUnknown(object({ id: string2().min(1), name: string2().min(1), node: StandaloneNodeSchema, titleSource: NodeTitleSourceSchema.optional() }));
function hasUnsafeCharacter(path) {
  return [...path].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || character === "`" || character === "\\";
  });
}
function isDesignPath(path) {
  if (path === "" || hasUnsafeCharacter(path) || /^[a-z]:/i.test(path)) {
    return false;
  }
  if (!path.includes("/")) {
    return !path.startsWith(".");
  }
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}
var ProjectDesignPathSchema = string2().min(1).refine(isDesignPath, "must name a folder of its own");
var ProjectDesignViewSchema = ViewBaseSchema.extend({
  kind: literal("design"),
  node: StandaloneNodeSchema,
  path: ProjectDesignPathSchema,
  chats: array(RawEntrySchema).optional(),
  ...VIEW_ICON_IMAGE
});
var ProjectTerminalViewSchema = ViewBaseSchema.extend({
  kind: literal("terminal"),
  node: StandaloneNodeSchema,
  ...VIEW_ICON_IMAGE
});
var ProjectBrowserViewSchema = ViewBaseSchema.extend({
  kind: literal("browser"),
  url: string2(),
  browserOwner: string2().min(1).optional(),
  ...VIEW_ICON_IMAGE
});
var ProjectDeviceViewSchema = ViewBaseSchema.extend({
  kind: literal("device"),
  device: DeviceReferenceSchema,
  ...VIEW_ICON_IMAGE
});
var ProjectDrawingViewSchema = ViewBaseSchema.extend({
  kind: literal("drawing"),
  ...VIEW_ICON_IMAGE
});
var ProjectDiagramViewSchema = ViewBaseSchema.extend({
  kind: literal("diagram"),
  ...VIEW_ICON_IMAGE
});
var ProjectFileViewSchema = ViewBaseSchema.extend({
  kind: literal("file"),
  path: string2().min(1),
  ...VIEW_ICON_IMAGE
});
var ProjectTableKindSchema = _enum(["table", "view"]);
var ProjectDatabaseViewSchema = ViewBaseSchema.extend({
  kind: literal("database"),
  connectionId: string2().min(1),
  schema: string2(),
  table: string2().min(1),
  mode: _enum(["data", "structure"]),
  where: string2().min(1).optional(),
  tableKind: ProjectTableKindSchema.optional(),
  ...VIEW_ICON_IMAGE
});
var ProjectArtifactViewSchema = ViewBaseSchema.extend({
  kind: literal("artifact"),
  node: StandaloneNodeSchema,
  ...VIEW_ICON_IMAGE
});
var KNOWN_VIEW_SCHEMAS = [
  ProjectCanvasViewSchema,
  ProjectChatViewSchema,
  ProjectTerminalViewSchema,
  ProjectBrowserViewSchema,
  ProjectDeviceViewSchema,
  ProjectDrawingViewSchema,
  ProjectDiagramViewSchema,
  ProjectFileViewSchema,
  ProjectDatabaseViewSchema,
  ProjectSeparatorViewSchema,
  ProjectSubheaderViewSchema,
  ProjectArtifactViewSchema,
  ProjectDesignViewSchema
];
var PROJECT_VIEW_KINDS = KNOWN_VIEW_SCHEMAS.map((schema) => schema.shape.kind.value);
var KNOWN_VIEW_KINDS = new Set(PROJECT_VIEW_KINDS);
var ProjectUnknownViewSchema = object({
  kind: literal(UNKNOWN_KIND),
  id: string2().min(1),
  name: string2().min(1),
  createdBy: CreatedBySchema,
  raw: RawEntrySchema
});
function unknownViewOf(raw) {
  return {
    kind: UNKNOWN_KIND,
    id: raw.id,
    name: typeof raw.name === "string" && raw.name !== "" ? raw.name : raw.kind,
    ...typeof raw.createdBy === "string" && raw.createdBy !== "" ? { createdBy: raw.createdBy } : {},
    raw
  };
}
function viewEntryOf(value) {
  const entry = readEntry(value, KNOWN_VIEW_KINDS, (stored) => stored.raw, unknownViewOf);
  if (!isRecord(entry) || entry.kind !== "design" || typeof entry.path !== "string" || isDesignPath(entry.path)) {
    return entry;
  }
  return typeof entry.id === "string" && entry.id !== "" ? unknownViewOf(entry) : entry;
}
var ProjectViewSchema = preprocess(viewEntryOf, discriminatedUnion("kind", [...KNOWN_VIEW_SCHEMAS, ProjectUnknownViewSchema]));
var ProjectFlagsSchema = record(string2().min(1), string2().min(1));
var SqlBindingSchema = object({
  connectionId: string2().min(1).nullable(),
  database: string2().min(1).optional()
});
var ProjectSqlSchema = object({
  default: SqlBindingSchema.optional(),
  files: record(string2().min(1), SqlBindingSchema).optional()
});
var ProjectAccountsSchema = record(string2().min(1), object({
  default: string2().min(1).optional(),
  off: array(string2().min(1)).optional()
}));
var ProjectContentSchema = object({
  name: string2().min(1),
  color: string2(),
  icon: ProjectIconChoiceSchema.optional(),
  views: array(ProjectViewSchema),
  flags: ProjectFlagsSchema.optional(),
  sql: ProjectSqlSchema.optional(),
  accounts: ProjectAccountsSchema.optional()
});
var SharedViewIdsSchema = array(string2()).optional();
var PROJECT_VERSION = 3;
var ProjectDocumentSchema = ProjectContentSchema.extend({
  version: literal(PROJECT_VERSION),
  rev: number2().int().nonnegative(),
  shared: SharedViewIdsSchema
});
var ProjectSharedFileSchema = object({
  version: literal(PROJECT_VERSION),
  name: string2().min(1),
  color: string2(),
  icon: ProjectIconChoiceSchema.optional(),
  views: array(ProjectViewSchema)
});
var ProjectNodeOverlaySchema = pickKeepingUnknown(ProjectNodeSchema, {
  cwd: true,
  resume: true,
  account: true,
  runtimeMode: true,
  worktree: true,
  path: true,
  artifact: true
}, {
  title: string2().optional(),
  name: string2().min(1).optional()
});
var PROJECT_PRIVATE_VERSION = 1;
var ProjectPrivateFileSchema = object({
  version: literal(PROJECT_PRIVATE_VERSION),
  rev: number2().int().nonnegative(),
  views: array(ProjectViewSchema),
  order: array(string2()),
  overlay: record(string2(), ProjectNodeOverlaySchema).default({}),
  overlayFields: array(string2().min(1)).optional(),
  flags: ProjectFlagsSchema.optional(),
  sql: ProjectSqlSchema.optional(),
  accounts: ProjectAccountsSchema.optional()
});
var ProjectDocumentV2Schema = object({
  version: literal(2),
  rev: number2().int().nonnegative(),
  name: string2().min(1),
  color: string2(),
  icon: ProjectIconChoiceSchema.optional(),
  views: array(ProjectViewSchema).min(1)
});
var ProjectDocumentV1Schema = object({
  version: literal(1),
  rev: number2().int().nonnegative(),
  name: string2().min(1),
  color: string2(),
  icon: ProjectIconChoiceSchema.optional(),
  nodes: array(CanvasNodeSchema),
  texts: array(ProjectTextSchema),
  edges: array(ProjectEdgeSchema),
  layouts: array(ProjectLayoutSchema).default([])
});
var ProjectPanelKindSchema = _enum(["files", "git", "processes", "devices"]);
var ProjectFileTabViewSchema = object({
  kind: literal("diff"),
  cwd: string2().min(1),
  scope: GitDiffScopeSchema,
  staged: boolean2(),
  commit: string2().min(1).optional(),
  base: string2().min(1).optional()
});
var ProjectConsoleBindingSchema = object({
  connectionId: string2().min(1),
  schema: string2().min(1).optional()
});
var ProjectFileTabSchema = object({
  path: string2().min(1),
  pinned: boolean2(),
  view: ProjectFileTabViewSchema.optional(),
  console: ProjectConsoleBindingSchema.optional()
});
var ProjectDatabaseTabFields = {
  id: string2().min(1),
  pinned: boolean2(),
  connectionId: string2().min(1),
  schema: string2().min(1)
};
var ProjectStripTabSchema = discriminatedUnion("kind", [
  ProjectFileTabSchema.extend({ kind: literal("file") }),
  object({
    kind: literal("table"),
    ...ProjectDatabaseTabFields,
    table: string2().min(1),
    where: string2().min(1).optional(),
    tableKind: ProjectTableKindSchema.optional()
  }),
  object({ kind: literal("structure"), ...ProjectDatabaseTabFields, table: string2().min(1), tableKind: ProjectTableKindSchema.optional() }),
  object({ kind: literal("designer"), ...ProjectDatabaseTabFields, table: string2().min(1).optional() }),
  object({ kind: literal("artifact"), artifactId: string2().min(1), title: string2(), pinned: boolean2(), machineId: string2().min(1).optional() })
]);
var ProjectPanelsSchema = object({
  panel: object({ open: boolean2(), kind: ProjectPanelKindSchema }).optional(),
  launchesPanel: boolean2().optional(),
  databasesPanel: boolean2().optional(),
  extensionPanel: string2().min(1).optional(),
  panelWidth: number2().int().positive().optional(),
  plan: object({ chatId: string2().min(1), planId: string2().min(1), dismissed: boolean2() }).optional(),
  planWidth: number2().int().positive().optional(),
  tabs: array(ProjectFileTabSchema).optional(),
  activeTab: string2().nullable().optional(),
  strip: array(unknown()).optional(),
  expandedDirs: array(string2()).optional(),
  databases: object({ tabs: array(unknown()), activeTab: string2().nullable().optional() }).optional(),
  sidebarExpanded: array(string2()).optional(),
  favicons: record(string2(), string2()).optional(),
  git: object({
    scope: GitDiffScopeSchema,
    collapsedDirs: array(string2()).optional(),
    logHeight: number2().int().positive().optional(),
    hiddenRepos: array(string2()).optional()
  }).optional(),
  outputPanel: boolean2().optional()
});
var CameraSchema = object({ x: number2(), y: number2(), zoom: number2().positive() });
var ViewCameraSchema = object({
  center: object({ x: number2(), y: number2() }),
  zoom: number2().positive()
});
var StoredViewCameraSchema = union([ViewCameraSchema, CameraSchema.transform(() => null)]).nullable();
var ViewLocksSchema = object({
  pan: boolean2(),
  zoom: boolean2(),
  move: boolean2(),
  resize: boolean2()
});
var ProjectViewLocalSchema = object({
  camera: StoredViewCameraSchema,
  focusedNodeId: string2().nullable(),
  locks: ViewLocksSchema.optional()
});
var SplitCellSchema = object({
  viewId: string2().min(1),
  tabs: array(string2().min(1)).min(1).optional(),
  size: number2().positive()
});
var SplitColumnSchema = object({
  cells: array(SplitCellSchema).min(1),
  size: number2().positive()
});
var SplitLayoutSchema = object({
  columns: array(SplitColumnSchema).min(1),
  focus: object({ column: number2().int().nonnegative(), cell: number2().int().nonnegative() })
});
var ProjectLocalSchema = object({
  activeViewId: string2().nullable(),
  views: record(string2(), ProjectViewLocalSchema),
  panels: ProjectPanelsSchema.optional(),
  layout: SplitLayoutSchema.optional(),
  emptyLayout: boolean2().optional()
});
var ProjectLocalV1Schema = object({
  camera: CameraSchema.nullable(),
  focusedNodeId: string2().nullable(),
  panels: ProjectPanelsSchema.optional()
});
var ProjectSummarySchema = object({
  projectId: ProjectIdSchema,
  name: string2(),
  color: string2(),
  folder: string2().min(1),
  lastOpenedAt: number2(),
  closedAt: number2().nullish(),
  available: boolean2(),
  icon: ProjectIconSchema,
  nameSource: ProjectNameSourceSchema,
  scratch: boolean2().optional()
}).overwrite((summary) => summary.icon.kind === "lucide" && !isProjectIconName(summary.icon.value) ? { ...summary, icon: initialIconOf(summary.name) } : summary);
var ProjectListResultSchema = object({
  projects: array(ProjectSummarySchema)
});
var ProjectReferablesResultSchema = object({
  projects: array(object({
    project: ProjectSummarySchema,
    items: array(object({
      id: string2(),
      name: string2(),
      kind: string2(),
      canvas: object({ id: string2(), name: string2() }).optional()
    }))
  }))
});
var ProjectOpenPayloadSchema = object({
  projectId: ProjectIdSchema.optional(),
  folder: string2().min(1).optional(),
  name: string2().optional(),
  color: string2().optional(),
  createFolder: boolean2().optional()
}).refine((payload) => Boolean(payload.projectId || payload.folder), { message: "A project id or folder is required" });
var ProjectOpenResultSchema = object({
  summary: ProjectSummarySchema,
  document: ProjectDocumentSchema,
  local: ProjectLocalSchema
});
var ProjectSavePayloadSchema = object({
  projectId: ProjectIdSchema,
  baseRev: number2().int().nonnegative(),
  content: ProjectContentSchema,
  shared: SharedViewIdsSchema
});
var ProjectNewChatPayloadSchema = object({
  provider: AgentKindSchema.optional(),
  account: ProviderAccountIdSchema.optional()
});
var ProjectNewChatResultSchema = object({
  summary: ProjectSummarySchema,
  viewId: string2().min(1)
});
var ProjectNewInlineChatPayloadSchema = object({
  projectId: ProjectIdSchema,
  path: string2().min(1),
  provider: AgentKindSchema,
  model: string2().min(1).optional(),
  account: ProviderAccountIdSchema.optional()
});
var ProjectNewInlineChatResultSchema = object({
  chatId: string2().min(1),
  viewId: string2().min(1)
});
var ProjectInlineChatTargetPayloadSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1)
});
var ProjectSaveResultSchema = object({
  rev: number2().int().nonnegative()
});
var ProjectSaveLocalPayloadSchema = object({
  projectId: ProjectIdSchema,
  local: ProjectLocalSchema
});
var ProjectTargetPayloadSchema = object({ projectId: ProjectIdSchema });
var ProjectClosingResultSchema = object({
  sessions: number2(),
  otherClients: number2()
});
var ProjectCloseResultSchema = object({
  ended: number2().optional(),
  otherClients: number2().optional()
});
var ProjectDeletePayloadSchema = object({
  projectId: ProjectIdSchema,
  removeFiles: boolean2()
});
var ProjectChangedEventSchema = object({
  projectId: ProjectIdSchema,
  document: ProjectDocumentSchema
});
var ProjectShowViewEventSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1),
  by: string2().min(1)
});
var ProjectAgentAskEventSchema = object({
  projectId: ProjectIdSchema,
  fromProjectId: ProjectIdSchema,
  by: string2().min(1)
});
var ProjectAgentFolderEventSchema = object({
  folder: string2().min(1),
  fromProjectId: ProjectIdSchema,
  by: string2().min(1)
});
var ICON_MAX_BYTES = 256 * 1024;
var ProjectSetIconPayloadSchema = object({
  projectId: ProjectIdSchema,
  image: object({
    mime: string2().min(1),
    base64: string2()
  }).nullable()
});
var ProjectSetViewImagePayloadSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1),
  rev: number2().int().nonnegative(),
  variant: _enum(["light", "dark"]),
  image: union([
    object({ mime: string2().min(1), base64: string2() }),
    object({
      restore: ViewImageSchema.nullable(),
      expect: object({ image: ViewImageSchema.nullable(), icon: ProjectIconChoiceSchema.nullable() }),
      icon: ProjectIconChoiceSchema.nullable().optional()
    }),
    _null3()
  ])
});
var ProjectSetViewImageResultSchema = object({
  rev: number2().int().nonnegative(),
  image: ViewImageSchema.nullable(),
  previous: object({ image: ViewImageSchema.nullable(), icon: ProjectIconChoiceSchema.nullable() }).optional()
});
var ProjectColorSchema = string2().regex(/^#[0-9a-fA-F]{6}$/);
var ProjectSetIdentityPayloadSchema = object({
  projectId: ProjectIdSchema,
  name: string2().min(1).optional(),
  icon: ProjectIconChoiceSchema.nullable().optional(),
  color: ProjectColorSchema.optional()
});
var ProjectSummaryResultSchema = object({
  summary: ProjectSummarySchema
});
var ProjectSetAccountsPayloadSchema = object({
  projectId: ProjectIdSchema,
  kind: string2().min(1),
  default: string2().min(1).nullable(),
  off: array(string2().min(1)),
  seen: object({ default: string2().min(1).optional(), off: array(string2().min(1)).optional() }).optional()
});
var ProjectSetAccountsResultSchema = object({
  accounts: ProjectAccountsSchema
});
var ProjectListChangedEventSchema = object({ projectId: string2().min(1) });
var ProjectFoldersPayloadSchema = object({ projectId: string2().min(1) });
var ProjectFoldersResultSchema = object({
  folders: array(string2()),
  suggestions: array(string2())
});
var ProjectFolderPayloadSchema = object({
  projectId: string2().min(1),
  path: string2().min(1)
});
var ProjectFolderChangeResultSchema = object({ folders: array(string2()) });
var ProjectFoldersChangedEventSchema = object({
  projectId: string2().min(1),
  folders: array(string2())
});

// packages/contracts/src/drawing-host.ts
var DrawingTargetPayloadSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1)
});
var DrawingOpenResultSchema = object({
  document: DrawingDocumentSchema
});
var DrawingSavePayloadSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1),
  baseRev: number2().int().nonnegative(),
  content: DrawingContentSchema
});
var DrawingCopyPayloadSchema = object({
  projectId: ProjectIdSchema,
  from: string2().min(1),
  to: string2().min(1)
});
var DrawingChangedEventSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1),
  document: DrawingDocumentSchema
});

// packages/contracts/src/render.ts
var RenderBoundsSchema = object({ x: number2(), y: number2(), w: number2().nonnegative(), h: number2().nonnegative() });
var RenderColorSchema = object({ tone: DrawingColorSchema, palette: _enum(["ink", "paper", "edge"]) });
var RenderPathSchema = object({
  d: string2(),
  stroke: RenderColorSchema.nullable(),
  fill: RenderColorSchema.nullable(),
  strokeWidth: number2().nonnegative(),
  dash: array(number2().nonnegative()).nullable()
});
var RenderTextSchema = object({
  text: string2(),
  x: number2(),
  y: number2(),
  size: number2().positive(),
  bold: boolean2(),
  align: DrawingAlignSchema,
  font: DrawingFontSchema,
  color: RenderColorSchema
});
var RenderElementSchema = object({
  id: string2(),
  x: number2(),
  y: number2(),
  angle: number2(),
  centerX: number2(),
  centerY: number2(),
  paths: array(RenderPathSchema),
  text: array(RenderTextSchema)
});
var RenderSceneResultSchema = object({
  rev: number2().int().nonnegative(),
  bounds: RenderBoundsSchema,
  elements: array(RenderElementSchema)
});

// packages/contracts/src/diagram-host.ts
var DiagramTargetPayloadSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1)
});
var DiagramOpenResultSchema = object({
  document: DiagramDocumentSchema
});
var DiagramSavePayloadSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1),
  baseRev: number2().int().nonnegative(),
  content: DiagramContentSchema
});
var DiagramCopyPayloadSchema = object({
  projectId: ProjectIdSchema,
  from: string2().min(1),
  to: string2().min(1)
});
var DiagramChangedEventSchema = object({
  projectId: ProjectIdSchema,
  viewId: string2().min(1),
  document: DiagramDocumentSchema
});

// packages/contracts/src/artifact.ts
var ARTIFACT_KINDS = ["report", "image", "build", "export", "recording", "page"];
var KnownArtifactKindSchema = _enum(ARTIFACT_KINDS);
var ArtifactKindSchema = string2().min(1).max(32).regex(/^[a-z][a-z0-9-]*$/);
var ARTIFACT_LIMITS = {
  versionBytes: 2 * 1024 * 1024 * 1024,
  filesPerVersion: 64,
  titleLength: 200,
  fileNameLength: 255,
  uploadChunkBytes: 8 * 1024 * 1024
};
var ArtifactIdSchema = string2().min(1).max(64);
var ArtifactVersionIdSchema = string2().min(1).max(64);
var Sha256Schema = string2().min(1).max(128);
var ARTIFACT_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
var ArtifactKeySchema = string2().regex(ARTIFACT_KEY_PATTERN);
var ArtifactRequestIdSchema = string2().regex(/^[A-Za-z0-9_-]{1,64}$/);
var ArtifactFileSchema = object({
  name: string2().min(1).max(ARTIFACT_LIMITS.fileNameLength),
  mime: string2().min(1),
  size: number2().int().nonnegative(),
  sha256: Sha256Schema
});
var ArtifactProvenanceSchema = object({
  maker: _enum(["agent", "person", "routine"]),
  machineId: string2().min(1),
  chatId: string2().min(1).optional(),
  turnId: string2().min(1).optional(),
  taskId: string2().min(1).optional(),
  nodeId: string2().min(1).optional(),
  launchId: string2().min(1).optional(),
  routineId: string2().min(1).optional(),
  runId: string2().min(1).optional(),
  agent: string2().min(1).max(64).optional(),
  model: string2().min(1).max(200).optional()
});
var ArtifactOriginSchema = object({
  machineId: string2().min(1),
  artifactId: ArtifactIdSchema,
  versionId: ArtifactVersionIdSchema,
  provenance: ArtifactProvenanceSchema,
  hashes: array(Sha256Schema)
});
var ArtifactVersionSchema = object({
  versionId: ArtifactVersionIdSchema,
  number: number2().int().positive(),
  createdAt: number2().int().nonnegative(),
  files: array(ArtifactFileSchema).min(1).max(ARTIFACT_LIMITS.filesPerVersion),
  bytes: number2().int().nonnegative(),
  provenance: ArtifactProvenanceSchema,
  copiedTo: array(string2().min(1)),
  origin: ArtifactOriginSchema.optional()
});
var ArtifactSchema = object({
  artifactId: ArtifactIdSchema,
  projectId: string2().min(1),
  projectName: string2(),
  title: string2().min(1).max(ARTIFACT_LIMITS.titleLength),
  kind: ArtifactKindSchema,
  key: ArtifactKeySchema.optional(),
  createdAt: number2().int().nonnegative()
});
var ArtifactSummarySchema = ArtifactSchema.extend({
  latest: ArtifactVersionSchema,
  versionCount: number2().int().positive(),
  totalBytes: number2().int().nonnegative(),
  chatIds: array(string2().min(1)).optional()
});
var ArtifactListPayloadSchema = object({ projectId: string2().min(1).optional(), chatId: string2().min(1).optional() });
var ArtifactListResultSchema = object({
  artifacts: array(ArtifactSummarySchema),
  elsewhere: array(ArtifactSummarySchema).optional()
});
var ArtifactGetPayloadSchema = object({ artifactId: ArtifactIdSchema });
var ArtifactGetResultSchema = object({
  artifact: ArtifactSchema,
  versions: array(ArtifactVersionSchema).min(1),
  chatPresent: boolean2()
});
var ArtifactChangedEventSchema = object({
  artifactId: ArtifactIdSchema,
  projectId: string2().min(1),
  removed: boolean2().optional()
});
var ArtifactSaveSourceSchema = discriminatedUnion("kind", [
  object({ kind: literal("visual"), chatId: string2().min(1), visualId: string2().min(1) }),
  object({ kind: literal("attachment"), chatId: string2().min(1), attachmentId: string2().min(1) }),
  object({ kind: literal("image"), chatId: string2().min(1), path: string2().min(1).max(4096) })
]);
var ArtifactSavePayloadSchema = object({
  projectId: string2().min(1),
  title: string2().trim().min(1).max(ARTIFACT_LIMITS.titleLength).optional(),
  kind: KnownArtifactKindSchema.optional(),
  key: ArtifactKeySchema.optional(),
  requestId: ArtifactRequestIdSchema,
  source: ArtifactSaveSourceSchema
});
var ArtifactSaveResultSchema = object({ artifactId: ArtifactIdSchema, versionId: ArtifactVersionIdSchema });
var ArtifactSaveFolderPayloadSchema = object({
  projectId: string2().min(1),
  path: string2().min(1).max(4096),
  title: string2().trim().min(1).max(ARTIFACT_LIMITS.titleLength),
  kind: KnownArtifactKindSchema.optional(),
  key: ArtifactKeySchema.optional(),
  requestId: ArtifactRequestIdSchema
});
var ArtifactCopyToProjectPayloadSchema = object({
  artifactId: ArtifactIdSchema,
  versionId: ArtifactVersionIdSchema,
  projectId: string2().min(1),
  path: string2().min(1).max(4096)
});
var ArtifactCopyToProjectResultSchema = object({ paths: array(string2().min(1)) });
var ArtifactProjectStorageSchema = object({
  projectId: string2().min(1),
  projectName: string2(),
  artifacts: number2().int().nonnegative(),
  versions: number2().int().nonnegative(),
  bytes: number2().int().nonnegative()
});
var ArtifactStorageResultSchema = object({
  projects: array(ArtifactProjectStorageSchema),
  total: object({ artifacts: number2().int().nonnegative(), versions: number2().int().nonnegative(), bytes: number2().int().nonnegative() }),
  disk: object({ free: number2().int().nonnegative(), size: number2().int().nonnegative() }).nullable()
});
var ArtifactVersionRefSchema = object({ artifactId: ArtifactIdSchema, versionId: ArtifactVersionIdSchema });
var ArtifactCleanupPayloadSchema = discriminatedUnion("mode", [
  object({ mode: literal("preview") }),
  object({ mode: literal("confirm"), versions: array(ArtifactVersionRefSchema).min(1).max(1e4) })
]);
var ArtifactCleanupProposalSchema = object({
  id: string2().min(1),
  artifactId: ArtifactIdSchema,
  title: string2(),
  versions: array(object({
    versionId: ArtifactVersionIdSchema,
    number: number2().int().positive(),
    createdAt: number2().int().nonnegative(),
    bytes: number2().int().nonnegative()
  })),
  bytes: number2().int().nonnegative()
});
var ArtifactImportFromPayloadSchema = object({
  machineId: string2().min(1).max(256),
  artifactId: ArtifactIdSchema,
  versionId: ArtifactVersionIdSchema,
  projectId: string2().min(1)
});
var ArtifactRemovePayloadSchema = object({
  artifactId: ArtifactIdSchema,
  versionIds: array(ArtifactVersionIdSchema).min(1).max(1e4).optional()
});
var ArtifactRemoveResultSchema = object({
  removed: number2().int().nonnegative(),
  freedBytes: number2().int().nonnegative()
});
var ArtifactRemoveManyPayloadSchema = object({
  artifactIds: array(ArtifactIdSchema).min(1).max(1e4)
});
var ArtifactRemoveManyResultSchema = object({
  artifacts: number2().int().nonnegative(),
  removed: number2().int().nonnegative(),
  freedBytes: number2().int().nonnegative()
});
var ArtifactCleanupResultSchema = object({
  proposals: array(ArtifactCleanupProposalSchema).optional(),
  removed: number2().int().nonnegative().optional(),
  freedBytes: number2().int().nonnegative().optional()
});

// packages/contracts/src/routine-cron.ts
var CRON_MIN_GAP = 15;
var MACROS = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *"
};
var FIELDS = [
  { field: "minute", min: 0, max: 59 },
  { field: "hour", min: 0, max: 23 },
  { field: "dayOfMonth", min: 1, max: 31 },
  { field: "month", min: 1, max: 12, names: ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] },
  { field: "dayOfWeek", min: 0, max: 7, names: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] }
];
var DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function valueOf(text, spec) {
  if (/^\d{1,2}$/.test(text)) {
    const value = Number(text);
    return value >= spec.min && value <= spec.max ? value : null;
  }
  const index = spec.names?.indexOf(text.toLowerCase()) ?? -1;
  return index < 0 ? null : spec.min + index;
}
function partValues(part, spec) {
  const [range, stepText, ...rest] = part.split("/");
  if (range === undefined || rest.length > 0) {
    return null;
  }
  let step = 1;
  if (stepText !== undefined) {
    if (!/^\d{1,2}$/.test(stepText) || Number(stepText) < 1) {
      return null;
    }
    step = Number(stepText);
  }
  let first;
  let last;
  if (range === "*") {
    first = spec.min;
    last = spec.max;
  } else {
    const [fromText, toText, ...more] = range.split("-");
    if (fromText === undefined || more.length > 0) {
      return null;
    }
    first = valueOf(fromText, spec);
    last = toText !== undefined ? valueOf(toText, spec) : stepText !== undefined ? spec.max : first;
  }
  if (first === null || last === null || first > last) {
    return null;
  }
  const values = [];
  for (let value = first;value <= last; value += step) {
    values.push(value);
  }
  return values;
}
function fieldValues(text, spec) {
  const values = new Set;
  for (const part of text.split(",")) {
    const partial = partValues(part, spec);
    if (partial === null) {
      return { part };
    }
    for (const value of partial) {
      values.add(spec.field === "dayOfWeek" && value === 7 ? 0 : value);
    }
  }
  return { values };
}
function shortestGap(minutes, hours) {
  let gap = Infinity;
  for (let i = 1;i < minutes.length; i++) {
    gap = Math.min(gap, minutes[i] - minutes[i - 1]);
  }
  const hourSet = new Set(hours);
  if (hours.some((hour) => hourSet.has((hour + 1) % 24))) {
    gap = Math.min(gap, 60 - minutes[minutes.length - 1] + minutes[0]);
  }
  return gap;
}
function sorted(values) {
  return [...values].sort((left, right) => left - right);
}
function parseCron(expression) {
  const trimmed = expression.trim();
  const macro = trimmed.startsWith("@") ? MACROS[trimmed.toLowerCase()] : undefined;
  const fields = (macro ?? trimmed).split(/\s+/);
  if (fields.length !== FIELDS.length) {
    return { ok: false, problem: { kind: "shape" } };
  }
  const sets = [];
  for (const [index, spec] of FIELDS.entries()) {
    const parsed = fieldValues(fields[index], spec);
    if ("part" in parsed) {
      return { ok: false, problem: { kind: "field", field: spec.field, part: parsed.part } };
    }
    sets.push(parsed.values);
  }
  const [minutes, hours, daysOfMonth, months, daysOfWeek] = sets;
  const cron = {
    minutes: sorted(minutes),
    hours: sorted(hours),
    daysOfMonth,
    months,
    daysOfWeek,
    eitherDay: !fields[2].startsWith("*") && !fields[4].startsWith("*")
  };
  if (shortestGap(cron.minutes, cron.hours) < CRON_MIN_GAP) {
    return { ok: false, problem: { kind: "often" } };
  }
  const someDate = [...months].some((month) => [...daysOfMonth].some((day) => day <= DAYS_IN_MONTH[month - 1]));
  if (!cron.eitherDay && !someDate) {
    return { ok: false, problem: { kind: "never" } };
  }
  return { ok: true, cron };
}
var FIELD_WORDS = {
  minute: "minute (0-59)",
  hour: "hour (0-23)",
  dayOfMonth: "day of month (1-31)",
  month: "month (1-12 or jan-dec)",
  dayOfWeek: "day of week (0-7 or sun-sat)"
};
function cronProblemText(problem) {
  switch (problem.kind) {
    case "shape":
      return 'a cron expression has five fields, minute, hour, day of month, month and day of week, such as "0 9 * * 1-5", or is one of @hourly, @daily, @weekly, @monthly and @yearly';
    case "field":
      return `the ${FIELD_WORDS[problem.field]} field does not take "${problem.part}"`;
    case "often":
      return `it would run more often than every ${CRON_MIN_GAP} minutes`;
    case "never":
      return "it names a date that never comes, such as 31 February";
  }
}

// packages/contracts/src/routine.ts
var ROUTINE_LIMITS = {
  title: 120,
  prompt: 20000,
  perProject: 50,
  runsListed: 60,
  cron: 120
};
var ClockTimeSchema = string2().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
var DaySchema = string2().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
var WeekdaySchema = number2().int().min(1).max(7);
var ROUTINE_INTERVAL = { min: 15, max: 720, step: 15 };
var RoutineIntervalScheduleSchema = looseObject({
  kind: literal("interval"),
  days: array(WeekdaySchema).min(1).max(7),
  every: number2().int().min(ROUTINE_INTERVAL.min).max(ROUTINE_INTERVAL.max).multipleOf(ROUTINE_INTERVAL.step),
  from: ClockTimeSchema,
  to: ClockTimeSchema
}).refine((schedule) => schedule.to > schedule.from, { message: "to comes after from", path: ["to"] });
var RoutineCronScheduleSchema = looseObject({ kind: literal("cron"), expression: string2().min(1).max(ROUTINE_LIMITS.cron) }).superRefine((schedule, context) => {
  const parsed = parseCron(schedule.expression);
  if (!parsed.ok) {
    context.addIssue({ code: "custom", message: cronProblemText(parsed.problem), path: ["expression"] });
  }
});
var RoutineScheduleSchema = discriminatedUnion("kind", [
  looseObject({ kind: literal("once"), date: DaySchema, time: ClockTimeSchema }),
  looseObject({ kind: literal("weekly"), days: array(WeekdaySchema).min(1).max(7), time: ClockTimeSchema }),
  RoutineIntervalScheduleSchema,
  RoutineCronScheduleSchema
]);
var RoutinePerRunSchema = _enum(["new", "continue"]);
var RoutineBaseShape = {
  id: string2().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  title: string2().trim().min(1).max(ROUTINE_LIMITS.title),
  schedule: RoutineScheduleSchema,
  outputKey: ArtifactKeySchema
};
var RoutinePickedSchema = looseObject({
  mentions: array(string2().min(1)).max(64).optional(),
  skills: array(string2().min(1)).max(16).optional(),
  chats: array(string2().min(1)).max(16).optional(),
  references: array(string2().min(1)).max(16).optional()
});
var AgentRoutineSchema = looseObject({
  ...RoutineBaseShape,
  kind: literal("agent"),
  prompt: string2().trim().min(1).max(ROUTINE_LIMITS.prompt),
  provider: AgentKindSchema,
  selection: ModelSelectionSchema.optional(),
  mode: RuntimeModeSchema,
  perRun: RoutinePerRunSchema,
  picked: RoutinePickedSchema.optional()
});
var CommandRoutineSchema = looseObject({
  ...RoutineBaseShape,
  kind: literal("command"),
  command: string2().trim().min(1).max(ROUTINE_LIMITS.prompt),
  cwd: string2().optional()
});
var LaunchRoutineSchema = looseObject({
  ...RoutineBaseShape,
  kind: literal("launch"),
  launchId: string2().min(1)
});
var RoutineSchema = discriminatedUnion("kind", [AgentRoutineSchema, CommandRoutineSchema, LaunchRoutineSchema]);
var RoutineLocalSchema = looseObject({
  account: ProviderAccountIdSchema.optional(),
  pausedAt: number2().int().nonnegative().optional(),
  declined: string2().min(1).optional()
});
var RoutinesSharedFileSchema = looseObject({
  version: number2().int().positive(),
  routines: array(unknown())
});
var RoutinesPrivateFileSchema = looseObject({
  version: number2().int().positive(),
  rev: number2().int().nonnegative(),
  order: array(string2()).optional(),
  routines: array(unknown()).optional(),
  local: record(string2(), RoutineLocalSchema).optional()
});
var RoutineHeldSchema = _enum(["agent", "outside"]);
var RoutineMadeBySchema = object({
  chatId: string2().min(1),
  title: string2(),
  at: number2().int().nonnegative()
});
var RoutineRunKindSchema = _enum(["scheduled", "caught-up", "manual"]);
var RoutineRunStateSchema = _enum(["skipped", "starting", "running", "needs-you", "limit", "done", "failed"]);
var RoutineSkipSchema = _enum(["overlap", "held", "paused"]);
var RoutineRunSchema = object({
  runId: string2().min(1),
  routineId: string2().min(1),
  projectId: ProjectIdSchema,
  kind: RoutineRunKindSchema,
  due: number2().int().nonnegative(),
  at: number2().int().nonnegative(),
  missed: array(number2().int().nonnegative()).optional(),
  state: RoutineRunStateSchema,
  skipped: RoutineSkipSchema.optional(),
  chatId: string2().min(1).optional(),
  exitCode: number2().int().optional(),
  waited: boolean2().optional(),
  limitUntil: number2().int().nonnegative().optional(),
  endedAt: number2().int().nonnegative().optional(),
  error: string2().optional(),
  artifactId: string2().min(1).optional(),
  versionId: string2().min(1).optional(),
  versionNumber: number2().int().positive().optional(),
  turnsBefore: number2().int().nonnegative().optional()
});
var RoutineEntrySchema = object({
  routine: RoutineSchema,
  projectId: ProjectIdSchema,
  projectName: string2(),
  shared: boolean2(),
  local: RoutineLocalSchema,
  digest: string2().min(1),
  approved: boolean2(),
  held: RoutineHeldSchema.optional(),
  madeBy: RoutineMadeBySchema.optional(),
  next: number2().int().nonnegative().nullable(),
  runs: array(RoutineRunSchema),
  artifactId: string2().min(1).optional()
});
var RoutineListPayloadSchema = object({ projectId: ProjectIdSchema.optional() });
var RoutineListResultSchema = object({
  routines: array(RoutineEntrySchema),
  revs: record(string2(), number2().int().nonnegative()),
  timeZone: string2(),
  accounts: record(string2(), ProjectAccountsSchema).optional()
});
var RoutineTargetPayloadSchema = object({ projectId: ProjectIdSchema, routineId: string2().min(1) });
var RoutineGetResultSchema = object({ routine: RoutineEntrySchema, rev: number2().int().nonnegative(), timeZone: string2() });
var RoutineSavePayloadSchema = object({
  projectId: ProjectIdSchema,
  baseRev: number2().int().nonnegative(),
  routine: RoutineSchema,
  shared: boolean2(),
  account: ProviderAccountIdSchema.nullable().optional()
});
var RoutineSaveResultSchema = object({ rev: number2().int().nonnegative(), routineId: string2().min(1) });
var RoutineApprovePayloadSchema = RoutineTargetPayloadSchema.extend({ digest: string2().min(1) });
var RoutineRemovePayloadSchema = RoutineTargetPayloadSchema.extend({ baseRev: number2().int().nonnegative() });
var RoutineRunNowResultSchema = object({
  outcome: _enum(["started", "held", "busy"]),
  runId: string2().min(1).optional()
});
var RoutineSkillsPayloadSchema = object({
  projectId: ProjectIdSchema,
  provider: AgentKindSchema,
  account: ProviderAccountIdSchema.optional()
});
var RoutineSkillsResultSchema = object({ skills: array(ChatSkillSchema) });
var RoutineChangedEventSchema = object({ projectId: ProjectIdSchema });

// packages/contracts/src/extension-actions.ts
var RefSchema = object({ id: string2().min(1) });
var IdOrRefSchema = union([
  string2().trim().min(1).transform((id) => ({ id })),
  RefSchema
]);
var nodeInput = strictObject({ node: RefSchema });
var launchInput = strictObject({ launch: IdOrRefSchema });
var launchFieldName = string2().trim().min(1).max(200);
var launchRunInput = {
  command: string2().trim().min(1).optional(),
  cwd: string2().trim().min(1).optional(),
  url: string2().trim().min(1).optional(),
  env: record(string2().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), string2().nullable()).optional(),
  members: array(IdOrRefSchema).min(1).optional()
};
var routineInput = strictObject({ routine: IdOrRefSchema });
var routineTitle = string2().trim().min(1).max(ROUTINE_LIMITS.title);
var routineRunInput = {
  prompt: string2().trim().min(1).max(ROUTINE_LIMITS.prompt).optional(),
  provider: AgentKindSchema.optional(),
  model: string2().trim().min(1).optional(),
  mode: RuntimeModeSchema.optional(),
  perRun: RoutinePerRunSchema.optional(),
  command: string2().trim().min(1).max(ROUTINE_LIMITS.prompt).optional(),
  cwd: string2().trim().min(1).optional(),
  launch: IdOrRefSchema.optional(),
  key: ArtifactKeySchema.optional()
};
var deviceApp = string2().trim().min(1).max(256);
var devicePoint = object({ x: number2().min(0), y: number2().min(0) });
var projectPath = string2().min(1).max(4096);
var databaseInput = strictObject({ connection: RefSchema, schema: string2().min(1).optional() });
var languageInput = strictObject({ path: projectPath });
var languagePlace = { at: object({ line: number2().int().min(1), column: number2().int().min(1) }) };
var publishedName = string2().min(1).max(ARTIFACT_LIMITS.fileNameLength);
var PublishedTextSchema = strictObject({ name: publishedName, text: string2() });
var PublishedBytesSchema = strictObject({ name: publishedName, base64: base642() });
var EXTENSION_PUBLISH_MAX_BYTES = 2 * 1024 * 1024;
var EXTENSION_ACTION_INPUTS = {
  "launch.list": strictObject({}),
  "launch.read": launchInput.extend({ tail: number2().int().min(1).optional() }),
  "launch.start": launchInput,
  "launch.restart": launchInput,
  "launch.stop": launchInput,
  "launch.create": strictObject({ name: launchFieldName, kind: _enum(["service", "task", "group"]), ...launchRunInput }),
  "launch.edit": launchInput.extend({ name: launchFieldName.optional(), ...launchRunInput }),
  "routine.list": strictObject({}),
  "routine.run": routineInput,
  "routine.pause": routineInput,
  "routine.resume": routineInput,
  "routine.create": strictObject({
    title: routineTitle,
    schedule: RoutineScheduleSchema,
    kind: _enum(["agent", "command", "launch"]),
    ...routineRunInput
  }),
  "routine.edit": routineInput.extend({ title: routineTitle.optional(), schedule: RoutineScheduleSchema.optional(), ...routineRunInput }),
  "artifact.list": strictObject({}),
  "artifact.read": strictObject({ artifact: IdOrRefSchema, version: IdOrRefSchema.optional(), file: number2().int().nonnegative().optional() }),
  "artifact.publish": strictObject({
    files: array(union([PublishedTextSchema, PublishedBytesSchema])).min(1).max(ARTIFACT_LIMITS.filesPerVersion),
    title: string2().trim().min(1).max(ARTIFACT_LIMITS.titleLength).optional(),
    kind: KnownArtifactKindSchema.optional(),
    key: ArtifactKeySchema.optional(),
    requestId: ArtifactRequestIdSchema.optional()
  }),
  "browser.inspect": nodeInput,
  "browser.navigate": nodeInput.extend({ url: string2().min(1) }),
  "browser.back": nodeInput,
  "browser.forward": nodeInput,
  "browser.reload": nodeInput.extend({ hard: boolean2().optional() }),
  "browser.stop": nodeInput,
  "browser.screenshot": nodeInput,
  "device.list": strictObject({}),
  "device.inspect": nodeInput,
  "device.screenshot": nodeInput,
  "device.tap": nodeInput.extend({ x: number2().min(0), y: number2().min(0) }),
  "device.launch": nodeInput.extend({ app: deviceApp }),
  "device.swipe": nodeInput.extend({ from: devicePoint, to: devicePoint, ms: number2().int().min(50).max(5000).optional() }),
  "device.button": nodeInput.extend({ button: string2().min(1) }),
  "device.type": nodeInput.extend({ text: string2().min(1).max(2000) }),
  "device.set": nodeInput.extend({
    settings: strictObject({
      appearance: DeviceAppearanceSchema.optional(),
      textSize: DeviceTextSizeSchema.optional(),
      statusBar: DeviceStatusBarSchema.optional(),
      battery: strictObject({ level: number2().int().min(0).max(100), charging: boolean2().optional() }).optional(),
      location: strictObject({ latitude: number2().min(-90).max(90), longitude: number2().min(-180).max(180) }).nullable().optional()
    }).refine((settings) => Object.values(settings).some((value) => value !== undefined), "it needs at least one setting to change")
  }),
  "device.open": nodeInput.extend({ url: string2().trim().min(1).max(2048) }),
  "device.permission": nodeInput.extend({
    app: deviceApp,
    decision: DevicePermissionDecisionSchema,
    permission: DevicePermissionSchema.optional()
  }),
  "device.push": nodeInput.extend({ app: deviceApp, text: string2().min(1).max(16384) }),
  "device.biometric": nodeInput.extend({
    event: _enum(["enroll", "unenroll", "match", "nomatch"]),
    sensor: _enum(["face", "finger"]).optional()
  }),
  "device.clipboard": nodeInput.extend({ text: string2().max(1048576) }),
  "device.record": nodeInput.extend({ seconds: number2().int().min(1).max(60) }),
  "device.install": nodeInput.extend({ path: projectPath }),
  "device.media": nodeInput.extend({ paths: array(projectPath).min(1).max(20) }),
  "device.terminate": nodeInput.extend({ app: deviceApp }),
  "device.start": nodeInput,
  "database.tables": databaseInput,
  "database.describe": databaseInput.extend({ table: string2().min(1) }),
  "language.diagnostics": languageInput,
  "language.hover": languageInput.extend(languagePlace),
  "language.definition": languageInput.extend(languagePlace),
  "language.references": languageInput.extend(languagePlace),
  "language.symbols": languageInput,
  "language.problems": strictObject({}),
  "chat.inspect": strictObject({ chat: IdOrRefSchema }),
  "worktree.list": strictObject({}),
  "worktree.diff": object({ branch: string2().trim().min(1), repository: string2().min(1).nullish() })
};

// packages/contracts/src/extension-problems.ts
var ExtensionProvidedIdSchema = string2().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
var EXTENSION_PROBLEMS_PER_FILE = 200;
var EXTENSION_PROBLEM_FILES = 500;
var EXTENSION_PROBLEM_MESSAGE_MAX = 2000;
var EXTENSION_PROBLEM_SEVERITIES = ["error", "warning", "information", "hint"];
var place = number2().int().min(1);
var ExtensionProblemSchema = object({
  line: place,
  column: place.optional(),
  endLine: place.optional(),
  endColumn: place.optional(),
  severity: _enum(EXTENSION_PROBLEM_SEVERITIES),
  message: string2().min(1).max(EXTENSION_PROBLEM_MESSAGE_MAX),
  code: string2().min(1).max(120).optional()
});
var ExtensionFileProblemsSchema = object({
  path: string2().min(1),
  problems: array(ExtensionProblemSchema).max(EXTENSION_PROBLEMS_PER_FILE)
});
var ExtensionProblemsReportSchema = tuple([
  string2().min(1),
  ExtensionProvidedIdSchema,
  array(ExtensionFileProblemsSchema).max(EXTENSION_PROBLEM_FILES)
]);
var ExtensionProblemsClearSchema = tuple([string2().min(1), ExtensionProvidedIdSchema]);

// packages/contracts/src/extension-project-inputs.ts
var RefSchema2 = object({ id: string2().min(1) });
function textUpTo(length) {
  return union([
    string2().trim().min(1).max(length),
    strictObject({ t: string2().min(1).max(200), values: record(string2(), union([string2(), number2()])).optional() })
  ]);
}
var path = string2().min(1);
var name = string2().trim().min(1).max(200);
var viewName = string2().trim().min(1).max(120);
var rev = number2().int().nonnegative();
var at = number2().finite();
var size = number2().finite().positive();
var place2 = { beside: RefSchema2.optional(), view: RefSchema2.optional() };
var dataVersion = number2().int().positive().optional();
var mode = _enum(["supervised", "auto-accept-edits", "auto", "full-access"]);
var modelSettings = { model: string2().trim().min(1).max(200).optional(), effort: string2().trim().min(1).max(64).optional() };
var runOptions = strictObject({ context: array(string2()).optional(), provider: string2().min(1).optional() });
var versioned = strictObject({ version: boolean2().optional() });
var repository = path.optional();
var inRepository = strictObject({ repository }).optional();
var revision = string2().min(1).max(1024);
var gitPaths = array(path).min(1).max(1000);
var picked = {
  folder: path.optional(),
  globs: array(string2().min(1).max(512)).max(50).optional(),
  extensions: array(string2().min(1).max(64)).max(50).optional()
};
var provided = string2().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
function chatPlaceProblem({
  view,
  beside,
  folder,
  hidden,
  worktree
}) {
  if (folder !== undefined && hidden === true) {
    return "name folder or hidden, not both";
  }
  if ((folder !== undefined || hidden === true) && (view !== undefined || beside !== undefined)) {
    return `a chat with ${hidden === true ? "hidden" : "folder"} stands on no canvas, so leave out view and beside`;
  }
  return folder !== undefined && worktree !== undefined ? "a worktree is one of the project in front, so leave out folder" : null;
}
var INPUTS = {
  "files.readText": tuple([path, versioned.optional()]),
  "files.readBytes": tuple([path, versioned.optional()]),
  "files.write": tuple([path, string2(), strictObject({ version: string2().min(1).optional() }).optional()]),
  "files.writeBytes": tuple([path, custom(isUint8Array), unknown().optional()]),
  "files.list": tuple([path]),
  "files.find": tuple([
    strictObject({
      ...picked,
      limit: number2().int().positive().max(EXTENSION_FIND_MAX_LIMIT).optional()
    }).optional()
  ]),
  "files.search": tuple([
    string2().trim().min(1),
    strictObject({
      ...picked,
      regex: boolean2().optional(),
      caseSensitive: boolean2().optional(),
      wholeWord: boolean2().optional(),
      limit: number2().int().positive().max(EXTENSION_SEARCH_MAX_LIMIT).optional()
    }).optional()
  ]),
  "files.createFolder": tuple([path]),
  "files.rename": tuple([path, path]),
  "files.remove": tuple([path]),
  "files.watch": tuple([path, unknown().optional()]),
  "git.status": tuple([strictObject({ repository }).optional()]),
  "git.repositories": tuple([]),
  "git.diff": tuple([path, strictObject({ repository, staged: boolean2().optional() }).optional()]),
  "git.log": tuple([strictObject({ repository, path: path.optional(), limit: number2().int().positive().max(1000).optional() }).optional()]),
  "git.refs": tuple([inRepository]),
  "git.tags": tuple([inRepository]),
  "git.blob": tuple([path, strictObject({ repository, at: revision.optional() }).optional()]),
  "git.compare": tuple([
    revision,
    revision,
    strictObject({ repository, tips: boolean2().optional(), path: path.optional(), limit: number2().int().positive().max(1000).optional() }).optional()
  ]),
  "git.stage": tuple([gitPaths, inRepository]),
  "git.unstage": tuple([gitPaths, inRepository]),
  "git.commit": tuple([string2().trim().min(1), strictObject({ repository, paths: gitPaths.optional() }).optional()]),
  "git.createBranch": tuple([revision, strictObject({ repository, from: revision.optional() }).optional()]),
  "git.fetch": tuple([inRepository]),
  "worktrees.create": tuple([revision, strictObject({ repository, base: revision.optional() }).optional()]),
  "canvas.nodes": tuple([strictObject({ view: RefSchema2.optional() }).optional()]),
  "canvas.texts": tuple([strictObject({ view: RefSchema2.optional() }).optional()]),
  "canvas.ownNodes": tuple([strictObject({ type: string2().min(1).optional() }).optional()]),
  "canvas.createNote": tuple([
    string2(),
    strictObject({ ...place2, title: string2().max(200).optional(), color: _enum(NODE_ACCENT_NAMES).optional() }).optional()
  ]),
  "canvas.createFile": tuple([path, strictObject(place2).optional()]),
  "canvas.createBrowser": tuple([string2().min(1), strictObject(place2).optional()]),
  "canvas.createNode": tuple([
    string2().min(1),
    strictObject({ ...place2, title: string2().max(200).optional(), data: unknown().optional(), dataVersion }).optional()
  ]),
  "canvas.update": tuple([
    RefSchema2,
    strictObject({
      title: name.optional(),
      x: at.optional(),
      y: at.optional(),
      width: size.optional(),
      height: size.optional(),
      color: _enum(NODE_ACCENT_NAMES).nullable().optional(),
      data: unknown().optional(),
      version: string2().min(1).max(200).optional(),
      dataVersion
    }).refine((patch) => patch.dataVersion === undefined || patch.data !== undefined, "dataVersion goes along with the data it is the shape of")
  ]),
  "canvas.writeNote": tuple([RefSchema2, string2()]),
  "canvas.arrange": tuple([array(RefSchema2), _enum(["row", "column", "grid"])]),
  "canvas.group": tuple([array(RefSchema2)]),
  "canvas.link": tuple([RefSchema2, RefSchema2]),
  "canvas.unlink": tuple([RefSchema2, RefSchema2]),
  "canvas.createText": tuple([string2().trim().min(1), strictObject(place2).optional()]),
  "canvas.updateText": tuple([
    RefSchema2,
    strictObject({
      text: string2().trim().min(1).optional(),
      x: at.optional(),
      y: at.optional(),
      color: _enum(NODE_ACCENT_NAMES).nullable().optional()
    })
  ]),
  "canvas.duplicate": tuple([RefSchema2]),
  "canvas.moveToView": tuple([array(RefSchema2).min(1).max(100), RefSchema2, strictObject({ dropLines: boolean2().optional() }).optional()]),
  "views.list": tuple([]),
  "views.create": tuple([
    discriminatedUnion("kind", [
      strictObject({ kind: _enum(["canvas", "drawing", "diagram", "subheader"]), name: viewName }),
      strictObject({ kind: literal("separator") }),
      strictObject({ kind: literal("file"), path, name: viewName.optional() }),
      strictObject({ kind: literal("browser"), url: string2().trim().min(1).max(8192), name: viewName.optional() }),
      strictObject({ kind: literal("database"), connection: RefSchema2, table: path, schema: path.optional(), name: viewName.optional() })
    ])
  ]),
  "views.rename": tuple([RefSchema2, viewName]),
  "views.duplicate": tuple([RefSchema2]),
  "views.setIcon": tuple([RefSchema2, string2().min(1).nullable()]),
  "drawings.read": tuple([RefSchema2]),
  "drawings.edit": tuple([RefSchema2, DrawingEditSchema.extend({ rev })]),
  "diagrams.read": tuple([RefSchema2]),
  "diagrams.write": tuple([
    RefSchema2,
    strictObject({
      rev,
      ...DiagramMetaSchema.shape,
      nodes: array(strictObject(DiagramNodeSchema.shape)),
      groups: array(strictObject(DiagramGroupSchema.shape)),
      edges: array(strictObject(DiagramEdgeSchema.shape))
    })
  ]),
  "chats.list": tuple([]),
  "chats.read": tuple([RefSchema2, strictObject({ since: number2().int().nonnegative().optional() }).optional()]),
  "chats.send": tuple([RefSchema2, string2().min(1)]),
  "chats.search": tuple([
    string2().trim().min(1).max(256),
    strictObject({ limit: number2().int().positive().max(CHAT_SEARCH_MAX_HITS).optional() }).optional()
  ]),
  "chats.turnDiff": tuple([RefSchema2, RefSchema2]),
  "chats.stop": tuple([RefSchema2]),
  "chats.unqueue": tuple([RefSchema2, RefSchema2]),
  "chats.configure": tuple([
    RefSchema2,
    strictObject(modelSettings).refine(({ model, effort }) => model !== undefined || effort !== undefined, "name a model, an effort or both")
  ]),
  "chats.compact": tuple([RefSchema2]),
  "chats.fork": tuple([RefSchema2, strictObject({ after: RefSchema2.optional(), title: viewName.optional() }).optional()]),
  "chats.summarize": tuple([RefSchema2]),
  "plans.list": tuple([RefSchema2]),
  "plans.read": tuple([RefSchema2, strictObject({ plan: RefSchema2.optional() }).optional()]),
  "agents.list": tuple([]),
  "agents.run": tuple([string2().min(1), runOptions.optional()]),
  "agents.stream": tuple([string2().min(1), runOptions, number2().int()]),
  "agents.start": tuple([
    strictObject({
      ...place2,
      prompt: string2().optional(),
      provider: string2().min(1).optional(),
      ...modelSettings,
      title: string2().max(200).optional(),
      mode: mode.optional(),
      worktree: union([literal(true), strictObject({ branch: revision.optional(), base: revision.optional(), repository })]).optional(),
      folder: path.optional(),
      hidden: boolean2().optional()
    }).superRefine((options, context) => {
      const problem = chatPlaceProblem(options);
      if (problem !== null) {
        context.addIssue({ code: "custom", message: problem });
      }
    }).optional()
  ]),
  "terminals.read": tuple([RefSchema2]),
  "terminals.open": tuple([
    strictObject({
      beside: place2.beside,
      command: string2().trim().min(1).max(EXTENSION_TERMINAL_TEXT_MAX).optional(),
      profile: provided.optional(),
      title: name.optional(),
      cwd: path.optional()
    }).refine(({ command, profile }) => command === undefined || profile === undefined, "name a command or a profile, not both").optional()
  ]),
  "terminals.write": tuple([RefSchema2, string2().min(1).max(EXTENSION_TERMINAL_TEXT_MAX)]),
  "terminals.stop": tuple([RefSchema2]),
  "terminals.close": tuple([RefSchema2]),
  "processes.list": tuple([strictObject({ limit: number2().int().min(1).max(20).optional() }).optional()]),
  "processes.alerts": tuple([]),
  "usage.summary": tuple([strictObject({ from: exports_iso.date().optional(), to: exports_iso.date().optional() }).optional()]),
  "usage.limits": tuple([]),
  "providers.list": tuple([]),
  "database.connections": tuple([]),
  "database.query": tuple([RefSchema2, string2().min(1)]),
  "context.read": tuple([strictObject({ nodes: array(RefSchema2).max(100).optional(), view: RefSchema2.optional() })]),
  "notifications.send": tuple([
    strictObject({
      title: textUpTo(100),
      body: textUpTo(300),
      opens: union([RefSchema2, strictObject({ panel: string2().min(1).max(200) })]).optional()
    })
  ]),
  "problems.report": tuple([
    provided,
    array(strictObject({ ...ExtensionFileProblemsSchema.shape, problems: array(strictObject(ExtensionProblemSchema.shape)) }))
  ]),
  "problems.clear": tuple([provided])
};
function problemOf(call, args) {
  if (call === "files.writeBytes") {
    return writeBytesProblem(args[1], args[2]) ?? optionProblem(call, args[2], { replace: true, version: true });
  }
  const options = call === "files.find" ? args[0] : call === "files.search" ? args[1] : undefined;
  const { extensions } = options ?? {};
  return extensions === undefined ? null : fileExtensionsProblem(call, extensions);
}
function parseExtensionProjectArgs(call, given) {
  const args = given.map(withoutUndefined);
  const mapped = extensionCallAction(call, args);
  if (mapped !== null) {
    const schema = EXTENSION_ACTION_INPUTS[mapped.action];
    const parsed = schema.safeParse(mapped.input);
    return parsed.success ? { ok: true, args } : { ok: false, message: wrongArgument(call, schema, parsed.error.issues, false) };
  }
  const problem = problemOf(call, args);
  if (problem !== null) {
    return { ok: false, message: problem };
  }
  const schema = INPUTS[call];
  const parsed = schema.safeParse(args.slice(0, schema.def.items.length));
  return parsed.success ? { ok: true, args: parsed.data } : { ok: false, message: wrongArgument(call, schema, parsed.error.issues, true) };
}
function openDiffProblem(path, options) {
  const parsed = parseExtensionProjectArgs("git.diff", options === undefined ? [path] : [path, options]);
  return parsed.ok ? null : parsed.message.replace("git.diff", "git.openDiff");
}
var PLACES = ["first", "second", "third"];
var UNITS = { string: " characters", array: " items" };
function argumentNamed(path, placed) {
  const keys = path.slice(placed ? 1 : 0).map(String);
  return keys.length > 0 ? keys.join(".") : `the ${PLACES[Number(path[0] ?? 0)] ?? "last"} argument`;
}
function unknownOptionIn(issues) {
  for (const issue of issues) {
    if (issue.code === "unrecognized_keys") {
      return { path: issue.path, key: issue.keys[0] };
    }
    const closest = issue.code === "invalid_union" ? issue.errors.find((errors) => errors.every(({ code }) => code === "unrecognized_keys")) : undefined;
    const found = closest === undefined ? null : unknownOptionIn(closest);
    if (found !== null) {
      return { path: [...issue.path, ...found.path], key: found.key };
    }
  }
  return null;
}
function wrongArgument(call, schema, issues, placed) {
  const unknown2 = unknownOptionIn(issues);
  return unknown2 === null ? wrongValue(call, issues[0], placed) : unknownOptionMessage(call, unknown2.path.slice(placed ? 1 : 0).map(String), unknown2.key, optionsAt(schema, unknown2.path));
}
function wrongValue(call, issue, placed) {
  if (issue === undefined) {
    return `${call} takes another argument`;
  }
  if (issue.code === "invalid_union") {
    const closest = issue.errors.flat().find((each) => each.code === "too_big" || each.code === "too_small");
    if (closest !== undefined) {
      return wrongValue(call, { ...closest, path: [...issue.path, ...closest.path] }, placed);
    }
  }
  const argument = argumentNamed(issue.path, placed);
  if (issue.code === "too_big") {
    return `${call}: ${argument} is at most ${issue.maximum}${UNITS[issue.origin] ?? ""}`;
  }
  if (issue.code === "too_small") {
    const unit = UNITS[issue.origin];
    if (unit !== undefined && issue.minimum === 1) {
      return `${call}: ${argument} is empty`;
    }
    return `${call}: ${argument} is ${issue.inclusive === false ? "more than" : "at least"} ${issue.minimum}${unit ?? ""}`;
  }
  return `${call} takes another argument: ${argument}: ${issue.message}`;
}

// packages/contracts/src/extension-results.ts
function isExtensionErrorCode(code) {
  return EXTENSION_ERROR_CODES.includes(code);
}
function extensionChatFor(summary, seesStatus) {
  if (seesStatus) {
    return summary;
  }
  const { status: _status, ...rest } = summary;
  return rest;
}

// packages/contracts/src/extension-storage.ts
var EXTENSION_KEY_MAX = 256;
var EXTENSION_VALUE_MAX_BYTES = 4 * 1024 * 1024;
var EXTENSION_STORAGE_MAX_BYTES = 32 * 1024 * 1024;
var PROJECT = "project:";
var SETTING = "setting:";
var PROJECT_SETTING = "setting.";
function projectKeyPrefix(projectId) {
  return `${PROJECT}${projectId}:`;
}
function projectSettingKey(projectId, key) {
  return `${projectKeyPrefix(projectId)}${PROJECT_SETTING}${key}`;
}
function machineSettingKey(key) {
  return `${SETTING}${key}`;
}
function machineSettingOf(key) {
  return key.startsWith(SETTING) ? key.slice(SETTING.length) : null;
}
function extensionKeysIn(keys, projectId) {
  if (projectId === null) {
    return keys.filter((key) => !key.startsWith(PROJECT) && !key.startsWith(SETTING)).toSorted();
  }
  const prefix = projectKeyPrefix(projectId);
  return keys.flatMap((key) => key.startsWith(prefix) ? [key.slice(prefix.length)] : []).filter((key) => !key.startsWith(PROJECT_SETTING)).toSorted();
}
function storageKeyProblem(call, key) {
  if (typeof key !== "string" || key === "") {
    return `${call} takes a key, such as 'drafts'`;
  }
  if (key.length > EXTENSION_KEY_MAX) {
    return `${call}: the key is at most ${EXTENSION_KEY_MAX} characters`;
  }
  return [PROJECT, SETTING, PROJECT_SETTING].some((taken) => key.startsWith(taken)) ? `${call}: a key starts with none of project:, setting: and setting., which Ruimte keeps its own under` : null;
}
function assertStorageKey(call, key) {
  const problem = storageKeyProblem(call, key);
  if (problem !== null) {
    throw new TypeError(problem);
  }
}
function megabytes(bytes) {
  return `${bytes / (1024 * 1024)} MB`;
}
function bytesOf(value) {
  return new TextEncoder().encode(JSON.stringify(value) ?? "").byteLength;
}
function storedValueProblem(value) {
  return bytesOf(value) > EXTENSION_VALUE_MAX_BYTES ? `The value of one key is at most ${megabytes(EXTENSION_VALUE_MAX_BYTES)} as JSON` : null;
}
function storedTextProblem(text) {
  const fits = text.length * 3 <= EXTENSION_STORAGE_MAX_BYTES;
  return fits || new TextEncoder().encode(text).byteLength <= EXTENSION_STORAGE_MAX_BYTES ? null : `Everything one extension keeps on a machine is at most ${megabytes(EXTENSION_STORAGE_MAX_BYTES)} as JSON`;
}
function canonical(value) {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).toSorted(([left], [right]) => left < right ? -1 : 1).map(([key, held]) => [key, canonical(held)]));
}
function nodeDataVersion(data) {
  const text = JSON.stringify(canonical(data ?? null)) ?? "null";
  let first = 3735928559;
  let second = 1103547991;
  for (let index = 0;index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 2654435761);
    first ^= first >>> 16;
    second = Math.imul(second ^ code, 1597334677);
    second ^= second >>> 15;
  }
  return `${(first >>> 0).toString(16)}-${(second >>> 0).toString(16)}-${text.length.toString(16)}`;
}
function nodeDataConflict(nodeId, data, version) {
  return version === undefined || version === nodeDataVersion(data) ? null : `The data of ${nodeId} changed since version ${version} was read`;
}

// apps/server/src/extensions/server-api.ts
import { AsyncLocalStorage } from "async_hooks";

// apps/server/src/extensions/policy.ts
function permissionsOf(manifest) {
  return new Set(Object.keys(manifest?.permissions ?? {}));
}
function eventRefusal(name, permissions) {
  if (!isExtensionProjectEvent(name)) {
    return `${name} is no event an extension can follow`;
  }
  const permission = EXTENSION_PROJECT_EVENTS[name].server;
  return permissions.has(permission) ? null : `${name} needs the permission ${permission} in manifest.json`;
}
function missingPermission(id, permission, permissions) {
  if (permissions.has(permission)) {
    return null;
  }
  return { code: "permission-denied", message: missingPermissionMessage(id, permission) };
}
function agentStartRefusal(id, { worktree }, permissions) {
  return missingPermission(id, "agents.start", permissions) ?? (worktree === undefined ? null : missingPermission(id, "worktrees.write", permissions));
}
var STORAGE_ASKS = new Set(["storage.get", "storage.set", "storage.delete", "storage.keys"]);
var ASK_PERMISSIONS = {
  "projects.list": "projects.read",
  "languages.add": "languageServers.provide",
  "machine.linuxRuntime": "machineSources.provide",
  "files.unwatch": "files.read"
};
function askRefusal(id, method, permissions) {
  if (STORAGE_ASKS.has(method) || method === "project") {
    return null;
  }
  const permission = Object.hasOwn(ASK_PERMISSIONS, method) ? ASK_PERMISSIONS[method] : undefined;
  return permission === undefined ? { code: "not-found", message: `An extension cannot ask for ${method}` } : missingPermission(id, permission, permissions);
}
function terminalWriteRefusal(id, nodeId, record, awaitsPerson) {
  if (record?.openedBy !== id) {
    return { code: "refused", message: `${id} did not open the terminal ${nodeId}, so it cannot type into it` };
  }
  if (awaitsPerson) {
    return { code: "refused", message: `An agent in the terminal ${nodeId} waits for the person, so nothing is typed into it` };
  }
  return null;
}
function terminalStopRefusal(id, nodeId, record) {
  return record?.openedBy === id ? null : { code: "refused", message: `${id} did not open the terminal ${nodeId}, so it cannot stop it` };
}
function providedRefusal(manifest, kind, what, id, proposedAllowed) {
  const permission = EXTENSION_POINTS[kind]?.permission;
  const missing = permission === undefined ? null : missingPermission(manifest.id, permission, permissionsOf(manifest));
  if (missing !== null) {
    return missing;
  }
  return providedIds(manifest, kind, proposedAllowed).includes(id) ? null : { code: "not-found", message: `${manifest.id} supplies no ${what} ${id}` };
}
function terminalProfileRefusal(manifest, profile, proposedAllowed) {
  return providedRefusal(manifest, "terminalProfiles", "terminal profile", profile, proposedAllowed);
}
function problemSourceRefusal(manifest, source, proposedAllowed) {
  return providedRefusal(manifest, "problemSources", "problem source", source, proposedAllowed);
}
var MAX_SENDS_PER_HOUR = 20;
var MAX_NOTIFICATIONS_PER_HOUR = 10;
var HOUR_MS = 3600000;

class SendLimit {
  sends = new Map;
  now;
  constructor(now) {
    this.now = now;
  }
  take(id, chatId) {
    return this.counted(`${id}:${chatId}`, MAX_SENDS_PER_HOUR) ? null : { code: "limit", message: `${id} sent ${chatId} ${MAX_SENDS_PER_HOUR} messages this hour and has to wait` };
  }
  takeNotification(id) {
    return this.counted(id, MAX_NOTIFICATIONS_PER_HOUR) ? null : { code: "limit", message: `${id} sent ${MAX_NOTIFICATIONS_PER_HOUR} notifications this hour and has to wait` };
  }
  counted(key, max) {
    const now = this.now();
    const recent = (this.sends.get(key) ?? []).filter((at) => now - at < HOUR_MS);
    const fits = recent.length < max;
    this.sends.set(key, fits ? [...recent, now] : recent);
    return fits;
  }
}
function chatStopRefusal(id, chatId, startedBy) {
  return startedBy === id ? null : { code: "refused", message: `${id} did not start the chat ${chatId}, so it cannot stop its turn` };
}
function chatUnqueueRefusal(id, chatId, sent) {
  return sent ? null : { code: "refused", message: `${id} did not send that message to ${chatId}, so it cannot take it back` };
}
function chatWorkingRefusal(chatId, working) {
  return working ? { code: "refused", message: `The chat ${chatId} is working; try again once its turn ended` } : null;
}
var TOOL_NEEDS_PERMISSION = "defineAgentTool needs the permission tools.provide in manifest.json";
var SCHEDULE_NEEDS_CLOCK = "schedule needs the permission clock in manifest.json";
var UNITS2 = { s: 1000, m: 60000, h: 3600000 };
var MIN_EVERY_MS = 1e4;
var MAX_EVERY_MS = 2 ** 31 - 1;
function everyMs(every) {
  const match = /^(\d+)([smh])$/.exec(every);
  const ms = match === null ? 0 : Number(match[1]) * UNITS2[match[2]];
  if (ms < MIN_EVERY_MS || ms > MAX_EVERY_MS) {
    throw new Error(`schedule takes something like 30s, 5m or 1h, of at least 10 seconds and at most 596h, not ${every}`);
  }
  return ms;
}

// apps/server/src/extensions/server-project.ts
function cancelledAsk() {
  return { ok: false, error: { code: "cancelled", message: "The call was stopped" } };
}
function heldBack({ id, permissions }, call, args) {
  if (call === "files.find") {
    const { extensions } = args[0] ?? {};
    const problem = extensions === undefined ? null : fileExtensionsProblem(call, extensions);
    if (problem !== null) {
      throw new TypeError(problem);
    }
  }
  if (call !== "files.writeBytes") {
    return null;
  }
  const [, bytes, options] = args;
  const problem = writeBytesProblem(bytes, options);
  if (problem !== null) {
    throw new TypeError(problem);
  }
  if (!isUint8Array(bytes) || bytes.byteLength <= EXTENSION_FILE_MAX_BYTES) {
    return null;
  }
  const refused = missingPermission(id, extensionCallPermission(call) ?? call, permissions);
  return { ok: false, error: refused ?? { code: "limit", message: `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes` } };
}
function createInProject(options) {
  const watches = new Map;
  let nextWatch = 1;
  const runs = new Map;
  let nextRun = 1;
  const call = async (projectId, name, given) => {
    const { args, signal } = extensionCallSignal(given);
    const held = heldBack(options, name, args);
    if (held !== null) {
      return held;
    }
    const answer = await options.ask("project", [projectId, name, extensionArgsToJson(args)], signal);
    return answer.ok ? { ok: true, value: extensionValueFromJson(answer.value?.value) } : answer;
  };
  const watchFiles = async (projectId, path, listener) => {
    const watch = nextWatch;
    nextWatch += 1;
    watches.set(watch, (change) => options.tell("files.watch", () => listener(change)));
    const watching = await call(projectId, "files.watch", [path, watch]);
    if (!watching.ok) {
      watches.delete(watch);
      return watching;
    }
    return {
      ok: true,
      value: () => {
        if (watches.delete(watch)) {
          options.ask("files.unwatch", [watch]);
        }
      }
    };
  };
  async function* streamAgent(projectId, prompt, { signal, ...given } = {}) {
    const run = nextRun;
    const pieces = [];
    const stop = new AbortController;
    const abort = () => stop.abort();
    let wake = () => {
      return;
    };
    let done = false;
    nextRun += 1;
    if (signal?.aborted === true) {
      abort();
    }
    signal?.addEventListener("abort", abort, { once: true });
    runs.set(run, (text) => {
      pieces.push(text);
      wake();
    });
    const finished = options.ask("project", [projectId, "agents.stream", extensionArgsToJson([prompt, given, run])], stop.signal).finally(() => {
      done = true;
      wake();
    });
    finished.catch(() => {
      return;
    });
    try {
      while (!stop.signal.aborted && (!done || pieces.length > 0)) {
        const text = pieces.shift();
        if (text !== undefined) {
          yield { ok: true, value: { text } };
        } else {
          await new Promise((resolve) => {
            wake = resolve;
          });
        }
      }
      const outcome = await finished;
      if (stop.signal.aborted) {
        yield cancelledAsk();
      } else if (!outcome.ok) {
        yield outcome;
      }
    } finally {
      signal?.removeEventListener("abort", abort);
      runs.delete(run);
      if (!done) {
        abort();
      }
    }
  }
  return {
    inProject({ id: projectId }) {
      const areas = extensionProjectCalls((name, args) => call(projectId, name, args), [...EXTENSION_PROJECT_CALL_NAMES, ...Object.keys(EXTENSION_SERVER_PROJECT_CALLS)]);
      return {
        ...areas,
        files: {
          ...areas.files,
          watch: (path, listener) => watchFiles(projectId, path, listener)
        },
        agents: {
          ...areas.agents,
          stream: (prompt, given) => streamAgent(projectId, prompt, given)
        },
        projectSettings: options.chosen((key) => projectSettingKey(projectId, key))
      };
    },
    fileChanged: (watch, paths) => watches.get(watch)?.({ paths }),
    agentPiece: (run, text) => runs.get(run)?.(text)
  };
}

// apps/server/src/extensions/server-api.ts
class MissingHandler extends Error {
}
function mapResult(result, next) {
  return result.ok ? { ok: true, value: next(result.value) } : result;
}
var callers = new AsyncLocalStorage;
function callHandler(handlers, method, args, caller) {
  const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
  if (typeof handler !== "function") {
    throw new MissingHandler(`No method ${method}`);
  }
  return callers.run(caller, () => handler(...args));
}
function thrownFailure(e) {
  if (e instanceof MissingHandler) {
    return { code: "not-found", text: e.message };
  }
  if (e instanceof ExtensionError) {
    return { code: isExtensionErrorCode(e.code) ? e.code : "failed", text: e.text };
  }
  return { code: "failed", text: e instanceof Error ? e.message : String(e) };
}
function createServerApi(options) {
  const { ask, send, permissions, provides } = options;
  const listeners = new Map;
  const openProjects = new Map;
  const tools = new Map;
  const nodeContexts = new Map;
  const watchers = new Map;
  const profiles = new Map;
  const launchSources = new Map;
  const launchWatches = new Map;
  const machineSources = new Map;
  const machineStarts = new Map;
  const notificationChannels = new Map;
  const uiSources = new Map;
  const references = new Map;
  const slashCommands = new Map;
  let agentsDescribed = Promise.resolve();
  const disposers = [];
  const typed = (method, args, signal) => ask(method, args, signal);
  const tell = (what, listener) => runListener(listener, (e) => options.log.error(`A listener of ${what} failed:`, e));
  const watchKey = (what, key, listener) => {
    const group = watchers.get(key) ?? new Set;
    const heard = () => tell(what, listener);
    group.add(heard);
    watchers.set(key, group);
    return () => {
      group.delete(heard);
    };
  };
  const chosen = (what, keyOf) => ({
    get: async (key) => await options.storage.get(keyOf(key)),
    watch: (key, listener) => watchKey(`${what}.watch`, keyOf(key), listener)
  });
  const machineStore = {
    async get(key) {
      assertStorageKey("storage.machine.get", key);
      return await options.storage.get(key);
    },
    async set(key, value) {
      assertStorageKey("storage.machine.set", key);
      return options.storage.set(key, value);
    },
    async delete(key) {
      assertStorageKey("storage.machine.delete", key);
      return options.storage.delete(key);
    },
    keys: async () => mapResult(await options.storage.keys(), (keys) => extensionKeysIn(keys, null)),
    watch(key, listener) {
      assertStorageKey("storage.machine.watch", key);
      return watchKey("storage.machine.watch", key, listener);
    }
  };
  const project = createInProject({ id: provides.id, permissions, ask, chosen: (keyOf) => chosen("projectSettings", keyOf), tell });
  const mayDefine = (define, id) => {
    const permission = extensionPointOf("server", define)?.point.permission;
    if (permission !== undefined && !permissions.has(permission)) {
      throw new Error(missingPermissionMessage(options.provides.id, permission));
    }
    const refused = extensionPointRefusal(options.provides, "server", define, id, options.proposedAllowed);
    if (refused !== null) {
      throw new Error(refused);
    }
  };
  const server = withKnownOptions("server", {
    machine: {
      platform: options.platform,
      dataFolder: options.dataFolder,
      linuxRuntime: (wanted = {}) => typed("machine.linuxRuntime", [wanted])
    },
    languageServers: {
      add: async (languageServer) => mapResult(await ask("languages.add", [languageServer]), () => {
        return;
      })
    },
    projects: { list: () => typed("projects.list", []) },
    inProject: project.inProject,
    defineTerminalProfile(profile) {
      mayDefine("defineTerminalProfile", profile.id);
      profiles.set(profile.id, profile);
      send({
        type: "profile",
        id: profile.id,
        title: profile.title,
        ...profile.icon === undefined ? {} : { icon: profile.icon },
        available: profile.available !== undefined
      });
    },
    defineLaunchSource(source) {
      mayDefine("defineLaunchSource", source.id);
      launchSources.set(source.id, source);
      send({ type: "launchSource", id: source.id, title: source.title, watches: source.watch !== undefined });
    },
    defineProblemSource(source) {
      mayDefine("defineProblemSource", source.id);
      send({ type: "problemSource", id: source.id, title: source.title });
    },
    defineMachineSource(source) {
      mayDefine("defineMachineSource", source.id);
      machineSources.set(source.id, source);
      send({ type: "machineSource", id: source.id, title: source.title });
    },
    defineNotificationChannel(channel) {
      mayDefine("defineNotificationChannel", channel.id);
      notificationChannels.set(channel.id, channel);
      send({ type: "notificationChannel", id: channel.id, title: channel.title });
    },
    defineUiSource(source) {
      mayDefine("defineUiSource", source.id);
      uiSources.set(source.id, source);
      send({
        type: "uiSource",
        id: source.id,
        description: source.description,
        ...source.parameters === undefined ? {} : { parameters: source.parameters }
      });
    },
    defineReference(reference) {
      mayDefine("defineReference", reference.id);
      references.set(reference.id, reference);
      send({ type: "reference", id: reference.id, title: reference.title });
    },
    defineSlashCommand(command) {
      mayDefine("defineSlashCommand", command.name);
      slashCommands.set(command.name, command);
      send({ type: "slashCommand", name: command.name, description: command.description });
    },
    defineAgentProvider(provider) {
      mayDefine("defineAgentProvider", provider.id);
      if (extensionAgentKind(options.provides.id, provider.id) === null) {
        throw new Error(`defineAgentProvider ${provider.id}: the id of the extension and this id are together at most 29 characters`);
      }
      const spawn = provider.spawn();
      const describe = (models) => send({ type: "agentProvider", id: provider.id, description: { name: provider.name, protocol: provider.protocol, spawn, models } });
      if (provider.models === undefined) {
        describe([]);
        return;
      }
      const listed = (async () => provider.models?.() ?? [])().then(describe, (e) => {
        options.log.error(`The models of ${provider.id} could not be listed:`, e);
        describe([]);
      });
      agentsDescribed = Promise.all([agentsDescribed, listed]).then(() => {
        return;
      });
    },
    defineAgentTool(tool) {
      if (!permissions.has("tools.provide")) {
        throw new Error(TOOL_NEEDS_PERMISSION);
      }
      tools.set(tool.id, tool);
      send({ type: "tool", name: tool.id, description: tool.description, parameters: tool.parameters ?? { type: "object", properties: {} } });
    },
    schedule(task) {
      if (!permissions.has("clock")) {
        throw new Error(SCHEDULE_NEEDS_CLOCK);
      }
      let running = false;
      options.clock.every(everyMs(task.every), async () => {
        if (running) {
          return;
        }
        running = true;
        try {
          await task.run();
        } catch (e) {
          options.log.error(`${task.id} failed:`, e);
        } finally {
          running = false;
        }
      });
    },
    defineServer: (api) => api,
    onEvent(name, listener, filter) {
      const group = listeners.get(name) ?? new Set;
      const only = filter?.project?.id;
      const heard = only === undefined ? listener : (payload) => payload.project?.id === only ? listener(payload) : undefined;
      group.add(heard);
      listeners.set(name, group);
      send({ type: "subscribe", name });
      if (name === "project.opened" && openProjects.size > 0) {
        const open = [...openProjects.keys()];
        queueMicrotask(() => {
          for (const id of open) {
            const payload = openProjects.get(id);
            if (payload !== undefined && group.has(heard)) {
              tell(name, () => heard(payload));
            }
          }
        });
      }
      return () => {
        if (group.delete(heard) && group.size === 0 && name !== "project.opened" && name !== "project.closed") {
          send({ type: "unsubscribe", name });
        }
      };
    },
    emit(...[name, payload]) {
      send({ type: "emit", name, payload });
    },
    serverEvents: () => ({
      emit: (...[name, payload]) => send({ type: "emit", name, payload })
    }),
    onDispose(listener) {
      disposers.push(listener);
    },
    defineNodeContext(nodeType, read) {
      nodeContexts.set(nodeType, read);
    },
    storage: { machine: machineStore },
    settings: chosen("settings", machineSettingKey),
    secrets: {
      get: async (key) => await options.secrets.get(key),
      set: (key, value) => options.secrets.set(key, value),
      delete: (key) => options.secrets.delete(key)
    },
    callerProject: () => callers.getStore() ?? null,
    ExtensionError,
    unwrap: unwrapExtensionResult,
    log: options.log
  });
  return {
    server,
    agentsDescribed: () => agentsDescribed,
    runTool(name, input, context) {
      const tool = tools.get(name);
      if (tool === undefined) {
        throw new MissingHandler(`No tool ${name}`);
      }
      return tool.run(input, context);
    },
    readNodeContext: (node, project) => nodeContexts.get(node.type)?.(node, { project }) ?? [],
    askProfile(id, method, input) {
      const profile = profiles.get(id);
      if (profile === undefined) {
        throw new MissingHandler(`No terminal profile ${id}`);
      }
      if (method === "available") {
        return profile.available?.(input) ?? true;
      }
      return profile.spawn(input);
    },
    async askLaunchSource(id, method, project) {
      const source = launchSources.get(id);
      if (source === undefined) {
        throw new MissingHandler(`No launch source ${id}`);
      }
      if (method === "list") {
        return source.list(project);
      }
      const key = `${id}
${project.id}`;
      const stop = launchWatches.get(key);
      launchWatches.delete(key);
      stop?.();
      if (method === "watch" && source.watch !== undefined) {
        let open = true;
        let ended = null;
        const end = () => {
          open = false;
          ended?.();
        };
        launchWatches.set(key, end);
        let answered;
        try {
          answered = await source.watch(project, () => {
            if (open) {
              send({ type: "launchesChanged", source: id, projectId: project.id });
            }
          });
        } catch (e) {
          open = false;
          if (launchWatches.get(key) === end) {
            launchWatches.delete(key);
          }
          throw e;
        }
        if (typeof answered !== "function") {
          options.log.error(`The watch of ${id} answered no function to stop it with`);
        } else if (open) {
          ended = answered;
        } else {
          answered();
        }
      }
      return null;
    },
    async askMachineSource(id, method, { project, candidate, run }) {
      const source = machineSources.get(id);
      if (source === undefined) {
        throw new MissingHandler(`No machine source ${id}`);
      }
      if (method === "list") {
        return source.list(project);
      }
      if (candidate === undefined || run === undefined) {
        throw new TypeError("A start names a place and a number");
      }
      const abort = new AbortController;
      machineStarts.set(run, abort);
      try {
        return await source.start(candidate, {
          project,
          report: (line) => send({ type: "machineReport", run, line: String(line) }),
          signal: abort.signal
        });
      } finally {
        machineStarts.delete(run);
      }
    },
    abortMachineStart(run) {
      machineStarts.get(run)?.abort();
    },
    async deliverNotification(id, notification) {
      const channel = notificationChannels.get(id);
      if (channel === undefined) {
        throw new MissingHandler(`No notification channel ${id}`);
      }
      await channel.deliver(notification);
      return null;
    },
    readUiSource(id, args, project) {
      const source = uiSources.get(id);
      if (source === undefined) {
        throw new MissingHandler(`No UI source ${id}`);
      }
      return source.read(args, { project });
    },
    askReference(id, method, { project, item }) {
      const reference = references.get(id);
      if (reference === undefined) {
        throw new MissingHandler(`No reference ${id}`);
      }
      if (method === "list") {
        return reference.list({ project });
      }
      if (item === undefined) {
        throw new TypeError("A read names the thing to read");
      }
      return reference.read(item, { project });
    },
    expandCommand(name, args, project) {
      const command = slashCommands.get(name);
      if (command === undefined) {
        throw new MissingHandler(`No slash command ${name}`);
      }
      return command.run(args, { project });
    },
    deliver(name, payload) {
      const { project } = payload;
      if (name === "project.opened" && project !== undefined) {
        openProjects.set(project.id, payload);
      } else if (name === "project.closed" && project !== undefined) {
        openProjects.delete(project.id);
      }
      for (const listener of [...listeners.get(name) ?? []]) {
        tell(name, () => listener(payload));
      }
    },
    fileChanged: project.fileChanged,
    agentPiece: project.agentPiece,
    storageChanged(key) {
      for (const listener of [...watchers.get(key) ?? []]) {
        listener();
      }
    },
    async dispose() {
      await Promise.all(disposers.map(async (dispose) => {
        try {
          await dispose();
        } catch (e) {
          options.log.error("onDispose failed:", e);
        }
      }));
    }
  };
}

// packages/contracts/src/extension-context.ts
function contextSelection(of) {
  const named = new Set(of.nodeIds ?? []);
  return (nodeId, viewId) => viewId === of.viewId || named.has(nodeId);
}

// packages/contracts/src/extension-sheets.ts
var EXTENSION_SHEET_MAX_BYTES = 2 * 1024 * 1024;
function sizeProblem(written) {
  return new TextEncoder().encode(JSON.stringify(written)).byteLength > EXTENSION_SHEET_MAX_BYTES ? `One write of a drawing or a diagram is at most ${EXTENSION_SHEET_MAX_BYTES} bytes as JSON` : null;
}
function drawingLimitProblem(elements, edit) {
  const added = edit.add?.length ?? 0;
  const removed = edit.remove?.length ?? 0;
  if (added + removed + (edit.update?.length ?? 0) > DRAWING_EDIT_LIMITS.perEdit) {
    return `One edit touches at most ${DRAWING_EDIT_LIMITS.perEdit} elements`;
  }
  if (added > 0 && elements + added - removed > DRAWING_EDIT_LIMITS.elements) {
    return `A drawing holds at most ${DRAWING_EDIT_LIMITS.elements} elements`;
  }
  return sizeProblem(edit);
}
function diagramLimitProblem(diagram) {
  return diagram.nodes.length > DIAGRAM_LIMITS.nodes || diagram.edges.length > DIAGRAM_LIMITS.edges ? `A diagram holds at most ${DIAGRAM_LIMITS.nodes} nodes and ${DIAGRAM_LIMITS.edges} edges` : sizeProblem(diagram);
}
function extensionDrawingElementOf(element) {
  const { seed: _seed, ...rest } = element;
  if (rest.kind !== "text") {
    return rest;
  }
  const { sized: _sized, ...text } = rest;
  return text;
}

// packages/contracts/src/node-defaults.ts
var MAX_CANVAS_NODES = 500;
var MAX_PROJECT_VIEWS = 100;
var NODE_SIZE = {
  terminal: { w: 560, h: 360 },
  chat: { w: 480, h: 520 },
  browser: { w: 720, h: 480 },
  device: { w: 360, h: 720 },
  group: { w: 800, h: 600 },
  note: { w: 320, h: 240 },
  drawing: { w: 480, h: 360 },
  diagram: { w: 480, h: 360 },
  file: { w: 520, h: 420 },
  artifact: { w: 440, h: 520 },
  routine: { w: 400, h: 560 },
  design: { w: 480, h: 640 }
};
var GROUP_PADDING = 32;
var GROUP_HEADER = 40;
var CANVAS_GRID = 8;
function snap(value) {
  return Math.round(value / CANVAS_GRID) * CANVAS_GRID;
}
function groupFrame(members) {
  if (members.length === 0) {
    return null;
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const member of members) {
    left = Math.min(left, member.x);
    top = Math.min(top, member.y);
    right = Math.max(right, member.x + member.w);
    bottom = Math.max(bottom, member.y + member.h);
  }
  const width = right - left;
  const height = bottom - top;
  return {
    x: snap(left - GROUP_PADDING),
    y: snap(top - GROUP_PADDING - GROUP_HEADER),
    w: snap(width + GROUP_PADDING * 2),
    h: snap(height + GROUP_PADDING * 2 + GROUP_HEADER)
  };
}
var PLACEMENT_GAP = 40;
function gridColumns(count) {
  return Math.ceil(Math.sqrt(count));
}
function arrangeRects(rects, layout, cols, options = {}) {
  if (rects.length === 0) {
    return [];
  }
  const gap = options.gap ?? PLACEMENT_GAP;
  const inset = (room) => options.align === "center" ? room / 2 : options.align === "end" ? room : 0;
  const columns = layout === "row" ? rects.length : layout === "column" ? 1 : Math.min(cols ?? gridColumns(rects.length), rects.length);
  let minX = Infinity;
  let minY = Infinity;
  const columnOf = (index) => index % columns;
  const rowOf = (index) => Math.floor(index / columns);
  const widths = [];
  const heights = [];
  for (const [index, rect] of rects.entries()) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    widths[columnOf(index)] = Math.max(widths[columnOf(index)] ?? 0, rect.w);
    heights[rowOf(index)] = Math.max(heights[rowOf(index)] ?? 0, rect.h);
  }
  const origin = { x: Math.round(minX), y: Math.round(minY) };
  const offsets = (sizes) => {
    const places = [];
    let at = 0;
    for (const size of sizes) {
      places.push(at);
      at += size + gap;
    }
    return places;
  };
  const left = offsets(widths);
  const top = offsets(heights);
  return rects.map((rect, index) => ({
    x: Math.round(origin.x + left[columnOf(index)] + inset(widths[columnOf(index)] - rect.w)),
    y: Math.round(origin.y + top[rowOf(index)] + inset(heights[rowOf(index)] - rect.h)),
    w: rect.w,
    h: rect.h
  }));
}
var DEFAULT_TITLES = {
  terminal: "Terminal",
  chat: "New chat",
  browser: "Browser",
  device: "Simulator",
  group: "Group",
  drawing: "Drawing",
  diagram: "Diagram",
  note: "Note",
  file: "File",
  artifact: "Output",
  routine: "Routine",
  design: "Design"
};

// packages/contracts/src/slug.ts
function slugOf(name, fallback, maxLength = 48) {
  const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, maxLength).replace(/-+$/, "");
  return slug === "" ? fallback : slug;
}

// apps/server/src/extensions/calls/view-name.ts
import { basename } from "path";
var NAME_LIMIT = 120;
function newViewName(view) {
  switch (view.kind) {
    case "separator":
      return "Separator";
    case "file":
      return (view.name ?? basename(view.path)).slice(0, NAME_LIMIT);
    case "browser":
      return (view.name ?? view.url).slice(0, NAME_LIMIT);
    case "database":
      return (view.name ?? view.table).slice(0, NAME_LIMIT);
    default:
      return view.name;
  }
}

// apps/server/src/fs/project-state.ts
function namesIn(path, platform) {
  const names = path.toLowerCase().split("/");
  if (platform !== "win32") {
    return names;
  }
  return names.map((name) => name.split(":", 1)[0].replace(/(?<=[^. ])[. ]+$/, "").replace(/^(git|ruimte)~\d+$/, ".$1"));
}
function isGitState(path, platform = process.platform) {
  return namesIn(path, platform).includes(".git");
}
function isRepositoryState(path, platform = process.platform) {
  return isGitState(path, platform) || namesIn(path, platform).includes(".ruimte");
}

// apps/server/src/extensions/file-rules.ts
function isClosedToExtensions(path) {
  return isRepositoryState(path);
}
function heldStateRefusal(path, held) {
  return { code: "refused", message: `${path} holds ${held}, the state of a repository or of Ruimte, which no extension moves or removes` };
}
function gitPathRefusal(path) {
  return isGitState(path) ? { code: "refused", message: `${path} is the state of a repository, which no extension reads or writes` } : null;
}
function gitContentsRefusal(path) {
  if (isRepositoryState(path)) {
    return { code: "refused", message: `${path} is the state of a repository or of Ruimte, which no extension reads or writes` };
  }
  return path === ".." || path.startsWith("../") ? { code: "outside-project", message: `${path} is outside the project folder, so its contents stay there` } : null;
}
function gitPathsRefusal(folder, paths, judge = gitContentsRefusal) {
  for (const path of paths) {
    const full = extensionProjectPath(folder, path);
    const named = full === null ? `../${path}` : full.slice(folder.length).replace(/^[\\/]+/, "");
    const refused = judge(named.replaceAll("\\", "/"));
    if (refused !== null) {
      return refused;
    }
  }
  return null;
}
function findsFile(options) {
  const patterns = options.globs?.map((glob) => new Bun.Glob(glob));
  const under = options.folder === "" ? "" : `${options.folder}/`;
  return (path) => path.startsWith(under) && !isClosedToExtensions(path) && (options.extensions === undefined || options.extensions.some((end) => path.endsWith(`.${end.replace(/^\./, "")}`))) && (patterns === undefined || patterns.some((pattern) => pattern.match(path)));
}

// apps/server/src/extensions/test-project.ts
import { existsSync, readFileSync } from "fs";
import { join as join2 } from "path";
class Refused extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
var NOTE = { width: 320, height: 200 };
var NEW_NODE = { width: 420, height: 300 };
var BESIDE_GAP = 240;
var AGENT_KINDS = new Set(["terminal", "chat", "design"]);
function snapped(value) {
  return Math.round(value / CANVAS_GRID) * CANVAS_GRID;
}
function sizeOfKind(kind) {
  const size = NODE_SIZE[kind];
  return size === undefined ? NEW_NODE : { width: size.w, height: size.h };
}
function agentIn(kind, agent) {
  if (kind !== "chat" && kind !== "design" && (kind !== "terminal" || agent === undefined)) {
    return;
  }
  const activity = agent?.status === "running" ? "turn" : null;
  return { provider: null, account: null, status: "idle", activity, snoozed: false, cwd: null, branch: null, worktree: null, ...agent };
}
function wire(value) {
  return value === undefined ? undefined : extensionValueFromJson(JSON.parse(JSON.stringify(extensionValueToJson(value))));
}
function errorText(e) {
  return e instanceof Error ? e.message : String(e);
}
function projectJson(folder, path) {
  const file = join2(folder, path);
  if (!existsSync(file)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${path} could not be read: ${errorText(e)}`);
  }
}
function searchPattern(text, { regex, caseSensitive, wholeWord }) {
  const source = regex === true ? text.trim() : text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  try {
    return new RegExp(wholeWord === true ? `\\b(?:${source})\\b` : source, caseSensitive === true ? "" : "i");
  } catch {
    throw new Refused("refused", "That is not a valid search pattern");
  }
}
function refill(array, items) {
  array.splice(0, array.length, ...items);
}

class ProjectState {
  project;
  files;
  answers = {};
  views = [];
  nodes = new Map;
  chats = new Map;
  sentTurns = [];
  edges = [];
  texts = new Map;
  drawings = new Map;
  diagrams = new Map;
  createdIds = [];
  notes = [];
  terminals = [];
  problems = [];
  worktrees = [];
  watches = new Set;
  madeFolders = new Set;
  fileVersions = new Map;
  nextId = 1;
  tellingNodes = false;
  toldNodes = [];
  constructor(project, files = null) {
    this.project = project;
    this.files = files;
  }
}

class TestMachineProjects {
  projects = new Map;
  sides = new Set;
}
function ownNode(node) {
  return node.extension === undefined ? [] : [
    {
      id: node.id,
      type: node.extension.type,
      title: node.title,
      data: wire(node.data ?? null),
      dataVersion: node.dataVersion ?? 1,
      version: nodeDataVersion(node.data),
      view: { id: node.viewId }
    }
  ];
}

class TestProject {
  id;
  name;
  manifest;
  permissions;
  proposedAllowed;
  notLoaded;
  logs = [];
  machine;
  side = this;
  state;
  defaults;
  constructor(options, folder, defaults, machine = new TestMachineProjects) {
    const manifest = { ...projectJson(folder, "manifest.json"), ...options.manifest };
    const provenance = options.provenance ?? "dev-link";
    this.id = manifest.id ?? "test.extension";
    this.name = manifest.name ?? this.id;
    this.manifest = { ...manifest, id: this.id };
    this.permissions = permissionsOf(manifest);
    this.proposedAllowed = allowsProposed(provenance);
    this.notLoaded = extensionRunRefusal(this.manifest, provenance);
    this.defaults = defaults;
    this.machine = machine;
    this.state = new ProjectState(null, options.files === undefined ? null : { ...options.files });
    machine.sides.add(this);
    if (options.project !== null) {
      const files = options.files === undefined ? options.project?.files : { ...options.files, ...options.project?.files };
      this.state = this.seedProject({ ...options.project, ...files === undefined ? {} : { files } });
    }
  }
  get project() {
    return this.state.project;
  }
  get files() {
    return this.state.files;
  }
  get views() {
    return this.state.views;
  }
  get nodes() {
    return this.state.nodes;
  }
  get chats() {
    return this.state.chats;
  }
  get sentTurns() {
    return this.state.sentTurns;
  }
  get edges() {
    return this.state.edges;
  }
  get texts() {
    return this.state.texts;
  }
  get drawings() {
    return this.state.drawings;
  }
  get diagrams() {
    return this.state.diagrams;
  }
  get createdIds() {
    return this.state.createdIds;
  }
  get notes() {
    return this.state.notes;
  }
  get terminals() {
    return this.state.terminals;
  }
  get problems() {
    return this.state.problems;
  }
  get worktrees() {
    return this.state.worktrees;
  }
  on(state) {
    return state === this.state ? this : Object.create(this, { state: { value: state } });
  }
  answerTo(call) {
    const others = [...this.machine.sides].filter((side) => side !== this.side);
    const answers = [this.state.answers, this.answers, ...others.map((side) => side.answers)];
    return answers.find((each) => each[call] !== undefined)?.[call];
  }
  seedProject(given = {}) {
    const id = given.id ?? this.machine.projects.keys().next().value ?? this.defaults.id;
    const known = this.machine.projects.get(id);
    for (const part of ["name", "folder"]) {
      if (known !== undefined && given[part] !== undefined && given[part] !== known.project?.[part]) {
        throw new Error(`The ${part} of ${id} is ${known.project?.[part]} on the test server, so leave it out here`);
      }
    }
    const { name = this.defaults.name, folder = this.defaults.folder } = given;
    const state = known ?? new ProjectState({ id, name, folder });
    const views = given.views ?? (known === undefined ? [{ id: this.defaults.view, name: "Canvas" }] : []);
    this.machine.projects.set(id, state);
    Object.assign(state.answers, given.answers);
    if (given.files !== undefined) {
      state.files = Object.assign(state.files ?? {}, given.files);
    }
    for (const view of views) {
      if (!state.views.some((each) => each.id === view.id)) {
        state.views.push({ id: view.id, kind: view.kind ?? "canvas", name: view.name ?? "", icon: view.icon ?? null });
      }
    }
    this.on(state).seed(given.nodes ?? [], given.views?.[0]?.id);
    return state;
  }
  seed(nodes, view) {
    for (const given of nodes) {
      this.seedNode(view === undefined ? given : { view, ...given });
    }
    for (const given of nodes) {
      for (const to of given.linkedTo ?? []) {
        this.addEdge(given.id, to);
      }
    }
  }
  swapProject(given) {
    if (given === null) {
      this.state = new ProjectState(null, this.files === null ? null : {});
      return;
    }
    const known = this.machine.projects.get(given.id ?? this.defaults.id);
    if (known !== undefined) {
      this.state = known;
      return;
    }
    this.state = this.seedProject({ ...given, id: given.id ?? this.defaults.id, ...this.files === null ? {} : { files: { ...given.files } } });
    for (const side of this.machine.sides) {
      side.projectAdded(this.state);
    }
  }
  projectAdded(_state) {}
  seedNode(node) {
    this.nodes.set(node.id, {
      id: node.id,
      kind: node.extension === undefined ? node.kind ?? "note" : "extension",
      title: node.title ?? "",
      text: node.text ?? "",
      color: node.color ?? null,
      bounds: node.bounds ?? { ...NOTE, x: 0, y: 0 },
      viewId: node.view ?? this.views[0]?.id ?? "",
      groupId: null,
      hidden: node.hidden === true,
      ...node.agent === undefined ? {} : { agent: node.agent },
      ...node.subagents === undefined ? {} : { subagents: node.subagents },
      ...node.path === undefined ? {} : { path: node.path },
      ...node.url === undefined ? {} : { url: node.url },
      ...node.extension === undefined ? {} : { extension: { id: this.id, type: node.extension.type }, data: wire(node.extension.data === undefined ? {} : node.extension.data) },
      ...node.extension?.dataVersion === undefined ? {} : { dataVersion: node.extension.dataVersion }
    });
    if (node.kind === "chat") {
      this.chats.set(node.id, {
        id: node.id,
        title: node.title ?? "",
        text: node.text ?? "",
        provider: node.agent?.provider ?? "claude",
        status: node.agent?.status ?? "idle"
      });
    }
  }
  changed() {
    for (const side of this.machine.sides) {
      side.redraw();
    }
  }
  redraw() {}
  tell(name, payloadOf) {
    for (const side of this.machine.sides) {
      side.hear(this.state, name, payloadOf(side.on(this.state)));
    }
  }
  tellingNodes(change) {
    if (this.state.tellingNodes) {
      return change();
    }
    const read = () => [...this.nodes.keys()].map((id) => this.info(id));
    const before = read();
    this.state.tellingNodes = true;
    try {
      return change();
    } finally {
      this.state.tellingNodes = false;
      const { added, changed, removed } = refDifferences(before, read());
      added.forEach(({ id }) => this.tell("node.added", (side) => ({ node: side.info(id) })));
      changed.forEach(({ id }) => this.tell("node.changed", (side) => ({ node: side.info(id) })));
      removed.forEach(({ id }) => this.tell("node.removed", () => ({ node: { id } })));
      this.state.toldNodes.splice(0).forEach((told) => told());
    }
  }
  afterNodes(run) {
    if (this.state.tellingNodes) {
      this.state.toldNodes.push(run);
    } else {
      run();
    }
  }
  heardFromServer(_name, _payload) {}
  viewGone(_state, _id, _at) {}
  viewAgent(_id) {
    return;
  }
  agents() {
    const read = (id, title, kind, given) => {
      const chat = this.chats.get(id);
      const agent = agentIn(kind, chat === undefined ? given : { provider: chat.provider, status: chat.status, ...given });
      return agent === undefined ? [] : [{ id, title, kind: kind === "terminal" ? "terminal" : "chat", provider: agent.provider, status: agent.status, activity: agent.activity }];
    };
    return this.views.flatMap((view) => view.kind === "canvas" ? [...this.nodes.values()].filter((node) => node.viewId === view.id).flatMap((node) => read(node.id, node.title, node.kind, node.agent)) : read(view.id, view.name, view.kind, this.viewAgent(view.id)));
  }
  terminalEnded(id) {
    const terminal = this.terminals.find((each) => each.id === id);
    if (terminal !== undefined) {
      terminal.stopped = true;
    }
  }
  takeOut(ids) {
    this.tellingNodes(() => {
      const gone = new Set(ids.filter((id) => this.nodes.has(id)));
      for (const { groupId } of [...gone].flatMap((id) => this.nodes.get(id) ?? [])) {
        if (groupId !== null && [...this.nodes.values()].every((node) => node.groupId !== groupId || gone.has(node.id))) {
          gone.add(groupId);
        }
      }
      for (const node of this.nodes.values()) {
        if (node.groupId !== null && gone.has(node.groupId)) {
          node.groupId = null;
        }
      }
      for (const id of gone) {
        this.nodes.delete(id);
      }
      refill(this.edges, this.edges.filter((edge) => !gone.has(edge.from) && !gone.has(edge.to)));
      this.changed();
    });
  }
  removeView(id) {
    const at = this.views.findIndex((view) => view.id === id);
    this.views.splice(at, 1);
    this.drawings.delete(id);
    this.diagrams.delete(id);
    for (const [textId, text] of [...this.texts]) {
      if (text.viewId === id) {
        this.texts.delete(textId);
      }
    }
    this.takeOut([...this.nodes.values()].filter((node) => node.viewId === id).map((node) => node.id));
    this.tell("view.removed", () => ({ view: { id } }));
    for (const side of this.machine.sides) {
      side.viewGone(this.state, id, at);
    }
  }
  close(id) {
    if (this.nodes.has(id)) {
      this.takeOut([id]);
    } else {
      this.removeView(id);
    }
  }
  definedNode(type) {
    return { title: type, size: NEW_NODE, data: () => null };
  }
  agentPlace({ beside, view }) {
    return beside === undefined && view === undefined ? null : this.placeOf({ beside, view });
  }
  async spawnOf(_profile, _cwd) {
    return;
  }
  madeView(_id) {}
  made(_id) {}
  countSend(_chatId) {}
  permitCall(what) {
    const permission = extensionCallPermission(what);
    if (permission !== null) {
      this.permit(permission);
    }
  }
  refusedAs() {
    return this.name;
  }
  permit(permission) {
    if (!this.permissions.has(permission)) {
      throw new Refused("permission-denied", missingPermissionMessage(this.refusedAs(), permission));
    }
  }
  projectId() {
    if (this.project === null) {
      throw new Refused("no-project", "This needs an open project");
    }
    return this.project.id;
  }
  inProject(path) {
    const folder = this.project?.folder;
    if (folder === null || folder === undefined) {
      throw new Refused("no-project", "This needs a project with a folder");
    }
    const full = extensionProjectPath(folder, path);
    if (full === null) {
      throw new Refused("outside-project", `${path} is outside the project folder`);
    }
    return full;
  }
  readableInProject(path) {
    const full = this.inProject(path);
    if (isClosedToExtensions(this.keyOf(path))) {
      throw new Refused("refused", `${path} is the state of a repository or of Ruimte, which no extension reads or writes`);
    }
    return full;
  }
  keyOf(path) {
    return this.inProject(path).slice(this.project?.folder?.length ?? 0).replace(/^[\\/]+/, "").replaceAll("\\", "/");
  }
  versionOf(key) {
    return String(this.state.fileVersions.get(key) ?? 1);
  }
  fileAt(path) {
    const key = this.keyOf(path);
    const contents = this.files !== null && Object.hasOwn(this.files, key) ? this.files[key] : undefined;
    if (contents === undefined) {
      throw new Refused("not-found", `No file ${path} in the project`);
    }
    return { contents, version: this.versionOf(key) };
  }
  isThere(path) {
    const key = this.keyOf(path);
    return [...Object.keys(this.files ?? {}), ...this.state.madeFolders].some((each) => each === key || each.startsWith(`${key}/`));
  }
  movable(path) {
    const inside = `${this.keyOf(path)}/`;
    const held = [...Object.keys(this.files ?? {}), ...this.state.madeFolders].find((each) => each.startsWith(inside) && isClosedToExtensions(each));
    if (held !== undefined) {
      const { code, message } = heldStateRefusal(path, held.slice(inside.length));
      throw new Refused(code, message);
    }
  }
  makeFolder(path) {
    this.state.madeFolders.add(this.keyOf(path));
    this.changeFile(path);
  }
  moveAway(path, to) {
    const key = this.keyOf(path);
    const target = to === null ? null : this.keyOf(to);
    const movedTo = (each) => each !== key && !each.startsWith(`${key}/`) ? null : `${target ?? ""}${each.slice(key.length)}`;
    for (const folder of [...this.state.madeFolders]) {
      const moved = movedTo(folder);
      if (moved !== null) {
        this.state.madeFolders.delete(folder);
        if (target !== null) {
          this.state.madeFolders.add(moved);
        }
      }
    }
    for (const [file, contents] of Object.entries(this.files ?? {})) {
      const moved = movedTo(file);
      if (moved !== null) {
        this.writeFile(file, null);
        if (target !== null) {
          this.writeFile(moved, contents);
        }
      }
    }
  }
  confirms(_title, _body) {
    return true;
  }
  searchFiles(text, { folder = ".", globs, extensions, limit = EXTENSION_SEARCH_MAX_LIMIT, ...how }) {
    const pattern = searchPattern(text, how);
    const matches = Object.keys(this.files ?? {}).filter(findsFile({ folder: this.keyOf(folder), globs, extensions })).sort().flatMap((path) => {
      const contents = this.files?.[path];
      return typeof contents !== "string" ? [] : contents.split(`
`).flatMap((line, index) => {
        const match = pattern.exec(line);
        return match === null ? [] : [{ path, line: index + 1, column: match.index + 1, length: match[0].length, text: line }];
      });
    });
    return { matches: matches.slice(0, limit), truncated: matches.length > limit };
  }
  listFolder(path) {
    const key = this.keyOf(path);
    const under = key === "" ? "" : `${key}/`;
    const names = new Map;
    for (const folder of this.state.madeFolders) {
      if (folder.startsWith(under) && folder !== key) {
        names.set(folder.slice(under.length).split("/")[0], "directory");
      }
    }
    for (const file of Object.keys(this.files ?? {})) {
      if (file.startsWith(under)) {
        const [name, ...deeper] = file.slice(under.length).split("/");
        names.set(name, deeper.length === 0 ? "file" : "directory");
      }
    }
    const entries = [...names].sort(([left, leftKind], [right, rightKind]) => leftKind === rightKind ? left.localeCompare(right) : leftKind === "directory" ? -1 : 1).map(([name, kind]) => ({ path: `${under}${name}`, name, kind }));
    return { entries: entries.slice(0, FS_LIST_MAX_ENTRIES), truncated: entries.length > FS_LIST_MAX_ENTRIES };
  }
  findFiles({ folder = ".", globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }) {
    const matched = Object.keys(this.files ?? {}).filter(findsFile({ folder: this.keyOf(folder), globs, extensions })).sort();
    return { paths: matched.slice(0, limit), truncated: matched.length > limit };
  }
  watchFiles(path, changed) {
    this.readableInProject(path);
    const { watches } = this.state;
    const watch = { key: this.keyOf(path), changed };
    watches.add(watch);
    return () => void watches.delete(watch);
  }
  changeFile(path) {
    const key = this.keyOf(path);
    for (const watch of [...this.state.watches]) {
      if (watch.key === "" || watch.key === key || key.startsWith(`${watch.key}/`)) {
        watch.changed([key]);
      }
    }
  }
  writeFile(path, contents) {
    const key = this.keyOf(path);
    if (this.files === null) {
      throw new Error("This test gave the project no files");
    }
    if (contents === null) {
      delete this.files[key];
    } else {
      this.files[key] = contents;
    }
    this.state.fileVersions.set(key, Number(this.versionOf(key)) + 1);
    this.changeFile(path);
    return this.versionOf(key);
  }
  nodeOnCanvas(node) {
    const found = this.nodes.get(node.id);
    if (found === undefined) {
      throw new Refused("not-found", `No node ${node.id} on a canvas of this project`);
    }
    return found;
  }
  canvasOf(ids) {
    const [first] = ids;
    if (first === undefined) {
      throw new Refused("refused", "Name at least one node");
    }
    const viewIds = ids.map((id) => this.texts.get(id)?.viewId ?? this.nodeOnCanvas({ id }).viewId);
    const elsewhere = viewIds.findIndex((viewId) => viewId !== viewIds[0]);
    if (elsewhere !== -1) {
      throw new Refused("refused", `${ids[elsewhere]} is on another canvas than ${first}`);
    }
    return viewIds[0];
  }
  canvasInFront() {
    const viewId = this.canvasInFrontOrNull();
    if (viewId === null) {
      throw new Refused("no-canvas", "This needs a canvas in front");
    }
    return viewId;
  }
  placeOf({ beside, view } = {}) {
    if (beside !== undefined) {
      const { bounds, viewId } = this.nodeOnCanvas(beside);
      if (view !== undefined && view.id !== viewId) {
        throw new Refused("not-found", `No node ${beside.id} on a canvas of this project`);
      }
      return { viewId, at: { x: bounds.x + bounds.width + BESIDE_GAP, y: bounds.y + bounds.height / 2 } };
    }
    if (view !== undefined && !this.views.some((each) => each.id === view.id && each.kind === "canvas")) {
      throw new Refused("no-canvas", `${view.id} is no canvas of this project`);
    }
    return { viewId: view?.id ?? this.canvasInFront(), at: { x: 0, y: 0 } };
  }
  addNode(kind, { viewId, at }, details, size = sizeOfKind(kind)) {
    const bounds = { x: snapped(at.x - size.width / 2), y: snapped(at.y - size.height / 2), ...size };
    return this.placeNode(kind, viewId, bounds, { title: DEFAULT_TITLES[kind] ?? "", ...details });
  }
  freeId(kind) {
    let id = `${kind}-${this.state.nextId}`;
    while (this.nodes.has(id) || this.chats.has(id) || this.texts.has(id) || this.views.some((view) => view.id === id) || this.terminals.some((terminal) => terminal.id === id)) {
      this.state.nextId += 1;
      id = `${kind}-${this.state.nextId}`;
    }
    this.state.nextId += 1;
    return id;
  }
  assertRoom(viewId, adding = 1) {
    if ([...this.nodes.values()].filter((node) => node.viewId === viewId).length + adding > MAX_CANVAS_NODES) {
      throw new Refused("limit", `A canvas holds at most ${MAX_CANVAS_NODES} nodes`);
    }
  }
  placeNode(kind, viewId, bounds, details) {
    this.assertRoom(viewId);
    const id = this.freeId(kind);
    this.tellingNodes(() => {
      this.nodes.set(id, { id, kind, title: "", text: "", color: null, bounds, viewId, groupId: null, hidden: false, ...details });
      this.createdIds.push(id);
      this.changed();
    });
    this.afterNodes(() => this.made(id));
    return { id };
  }
  addGroup(ids, viewId) {
    const members = ids.flatMap((id) => {
      const node = this.nodes.get(id);
      return node === undefined || node.viewId !== viewId || node.kind === "group" ? [] : [node];
    });
    const frame = groupFrame(members.map(({ bounds }) => ({ x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height })));
    if (frame === null) {
      return null;
    }
    return this.tellingNodes(() => {
      const group = this.placeNode("group", viewId, { x: frame.x, y: frame.y, width: frame.w, height: frame.h }, { title: DEFAULT_TITLES.group });
      for (const member of members) {
        this.changeNode(member.id, { groupId: group.id });
      }
      return group;
    });
  }
  addChatView(title, provider, hidden = false) {
    const view = hidden ? { id: this.freeId("chat") } : this.addView("chat", title);
    this.chats.set(view.id, { id: view.id, title, text: "", provider, status: "running" });
    return view;
  }
  addText({ viewId, at }, text, color = null) {
    const id = this.freeId("text");
    this.texts.set(id, { id, viewId, text, color, x: snapped(at.x), y: snapped(at.y) });
    this.changed();
    return { id };
  }
  viewNamed(view, kind) {
    const found = this.views.find((each) => each.id === view.id && (kind === undefined || each.kind === kind));
    if (found === undefined) {
      throw new Refused("not-found", `No ${kind ?? "view"} ${view.id} in this project`);
    }
    return found;
  }
  addView(kind, name, after) {
    if (this.views.length >= MAX_PROJECT_VIEWS) {
      throw new Refused("limit", `A project holds at most ${MAX_PROJECT_VIEWS} views`);
    }
    let count = this.views.length + 1;
    while ([...this.views, ...this.terminals].some((each) => each.id === `view-${count}`)) {
      count += 1;
    }
    const id = `view-${count}`;
    const above = this.views.findIndex((view) => view.id === after);
    this.views.splice(above === -1 ? this.views.length : above + 1, 0, { id, kind, name, icon: null });
    this.changed();
    this.tell("view.added", () => ({ view: { id, kind, name, icon: null } }));
    return { id };
  }
  changeText({ id }, { text, color, x, y }) {
    const found = this.texts.get(id);
    if (found === undefined) {
      throw new Refused("not-found", `No text ${id} on a canvas of this project`);
    }
    this.texts.set(id, {
      ...found,
      text: text ?? found.text,
      color: color === undefined ? found.color : color,
      x: x === undefined ? found.x : snapped(x),
      y: y === undefined ? found.y : snapped(y)
    });
    this.changed();
  }
  changeNode(id, change) {
    const node = this.nodes.get(id);
    if (node !== undefined) {
      this.tellingNodes(() => {
        Object.assign(node, change);
        this.changed();
      });
    }
  }
  addEdge(from, to) {
    const start = this.nodes.get(from);
    const end = this.nodes.get(to);
    if (start === undefined || end === undefined || start.viewId !== end.viewId) {
      return;
    }
    const draw = (tail, head) => {
      if (tail !== head && !this.edges.some((edge) => edge.from === tail && edge.to === head)) {
        this.edges.push({ from: tail, to: head });
      }
    };
    draw(from, to);
    if (AGENT_KINDS.has(start.kind) && AGENT_KINDS.has(end.kind)) {
      draw(to, from);
    }
  }
  unknownNode(id, viewId) {
    return {
      id,
      kind: "unknown",
      title: "",
      color: null,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      group: null,
      hidden: false,
      view: { id: viewId },
      machine: null,
      linkedTo: []
    };
  }
  info(id) {
    const node = this.nodes.get(id);
    if (node === undefined) {
      return this.unknownNode(id, this.canvasInFrontOrNull() ?? "");
    }
    const agent = this.tellsAgent && this.permissions.has("agents.status") ? this.nodeAgent(id) : undefined;
    return {
      id,
      kind: node.kind,
      title: node.title,
      color: node.color,
      bounds: { ...node.bounds },
      group: node.groupId === null ? null : { id: node.groupId },
      hidden: node.hidden,
      view: { id: node.viewId },
      machine: null,
      linkedTo: [...new Set(this.edges.flatMap((edge) => edge.from === id ? [edge.to] : edge.to === id ? [edge.from] : []))].map((linked) => ({
        id: linked
      })),
      ...agent === undefined ? {} : { agent },
      ...node.path === undefined ? {} : { path: node.path },
      ...node.url === undefined ? {} : { url: node.url },
      ...node.extension === undefined ? {} : { extension: { ...node.extension } }
    };
  }
  canvasShown() {
    return {
      nodes: () => [...this.nodes.keys()].map((id) => this.info(id)),
      ownNodes: () => [...this.nodes.values()].flatMap(ownNode),
      notes: () => this.notes.flatMap((id) => {
        const note = this.nodes.get(id);
        return note === undefined ? [] : [{ id, title: note.title, text: note.text, color: note.color }];
      }),
      links: () => this.edges.map((edge) => ({ ...edge }))
    };
  }
  nodeAgent(id) {
    const node = this.nodes.get(id);
    return node === undefined ? undefined : agentIn(node.kind, node.agent);
  }
}

// apps/server/src/extensions/test-project-calls.ts
var EMPTY_DRAWING2 = { rev: 0, elements: [], changedAt: new Map };
var EMPTY_DIAGRAM2 = { rev: 0, title: "", direction: "right", nodes: [], groups: [], edges: [] };
var KEPT_TO_ONE = new Set(["terminal", "chat", "design", "extension", "unknown"]);
var DUPLICATE_OFFSET = 32;
var RUN_STOPPED = "The run was stopped";
function assertTextFits(text) {
  if (new TextEncoder().encode(text).byteLength > EXTENSION_TEXT_MAX_BYTES) {
    throw new Refused("limit", `One write carries at most ${EXTENSION_TEXT_MAX_BYTES} bytes of text`);
  }
}
function assertNodeData(data) {
  const problem = data === undefined ? null : nodeDataProblem(data);
  if (problem !== null) {
    throw new Refused("limit", problem);
  }
}
function assertFits(problem) {
  if (problem !== null) {
    throw new Refused("limit", problem);
  }
}
function assertCanvasText(text) {
  assertFits(canvasTextProblem(text));
}
function withMembers2(project, ids) {
  const going = new Set(ids);
  for (const id of going) {
    for (const node of project.nodes.values()) {
      if (node.groupId === id) {
        going.add(node.id);
      }
    }
  }
  return going;
}
function moveWithMembers(project, id, corner) {
  const { bounds } = project.nodes.get(id);
  const shift = { x: corner.x - bounds.x, y: corner.y - bounds.y };
  if (shift.x === 0 && shift.y === 0) {
    return;
  }
  for (const moved of withMembers2(project, [id])) {
    const from = project.nodes.get(moved).bounds;
    project.changeNode(moved, { bounds: { ...from, x: from.x + shift.x, y: from.y + shift.y } });
  }
}
function moveToView(project, items, view, options) {
  const source = project.canvasOf(items.map((item) => item.id));
  if (!project.views.some((each) => each.id === view.id && each.kind === "canvas")) {
    throw new Refused("no-canvas", `${view.id} is no canvas of this project`);
  }
  if (source === view.id) {
    throw new Refused("refused", `These already stand on ${view.id}`);
  }
  const going = withMembers2(project, items.map((item) => item.id));
  const nodes = [...going].filter((id) => project.nodes.has(id));
  const kept = project.edges.filter((edge) => going.has(edge.from) === going.has(edge.to));
  project.assertRoom(view.id, nodes.length);
  if (kept.length < project.edges.length && options?.dropLines !== true) {
    throw new Refused("refused", `This move cuts ${project.edges.length - kept.length} lines to what stays; pass dropLines to move without them`);
  }
  project.edges.splice(0, project.edges.length, ...kept);
  for (const id of nodes) {
    const { groupId } = project.nodes.get(id);
    project.changeNode(id, { viewId: view.id, groupId: groupId !== null && going.has(groupId) ? groupId : null });
  }
  for (const id of going) {
    const text = project.texts.get(id);
    if (text !== undefined) {
      text.viewId = view.id;
    }
  }
  project.changed();
}
function duplicateView(project, view) {
  const { kind, name } = project.viewNamed(view);
  if (kind !== "canvas" && kind !== "drawing" && kind !== "diagram") {
    throw new Refused("refused", `${view.id} is a ${kind} view; only a canvas, a drawing or a diagram can be duplicated`);
  }
  const copy = project.addView(kind, `${name} copy`, view.id);
  const drawing = project.drawings.get(view.id);
  const diagram = project.diagrams.get(view.id);
  if (drawing !== undefined) {
    project.drawings.set(copy.id, { rev: 0, elements: structuredClone(drawing.elements), changedAt: new Map });
  }
  if (diagram !== undefined) {
    project.diagrams.set(copy.id, { ...structuredClone(diagram), rev: 0 });
  }
  const copies = new Map;
  for (const { id, ...node } of [...project.nodes.values()].filter((each) => each.viewId === view.id && each.kind !== "design")) {
    copies.set(id, project.placeNode(node.kind, copy.id, { ...node.bounds }, structuredClone({ ...node, viewId: copy.id, groupId: null })).id);
  }
  for (const [from, to] of copies) {
    const groupId = copies.get(project.nodes.get(from).groupId ?? "");
    if (groupId !== undefined) {
      project.changeNode(to, { groupId });
    }
  }
  for (const { from, to } of [...project.edges]) {
    if (copies.has(from) && copies.has(to)) {
      project.addEdge(copies.get(from), copies.get(to));
    }
  }
  for (const text of [...project.texts.values()].filter((each) => each.viewId === view.id)) {
    project.addText({ viewId: copy.id, at: text }, text.text, text.color);
  }
  return copy;
}
function editDrawing(project, view, { rev, ...edit }) {
  project.viewNamed(view, "drawing");
  const { rev: current, elements, changedAt } = project.drawings.get(view.id) ?? EMPTY_DRAWING2;
  const named = [...(edit.update ?? []).map((patch) => patch.id), ...edit.remove ?? []];
  assertFits(drawingLimitProblem(elements.length, edit));
  if (rev > current || named.some((id) => (changedAt.get(id) ?? 0) > rev)) {
    throw new Refused("conflict", `What this edit names changed after rev ${rev}; the drawing is at ${current} now`);
  }
  let made = 0;
  const applied = applyDrawingEdit(elements, edit, { id: () => `el-${current + 1}-${++made}`, seed: () => 1 });
  if (!applied.ok) {
    throw new Refused("refused", applied.problems[0].message);
  }
  const next = current + 1;
  project.drawings.set(view.id, {
    rev: next,
    elements: applied.elements,
    changedAt: new Map([...changedAt, ...[...named, ...applied.added].map((id) => [id, next])])
  });
  return { rev: next, added: applied.added };
}
function withFiles(project, call) {
  if (project.files === null) {
    throw unanswered(call);
  }
}
function unanswered(call) {
  return new Refused("unavailable", `Nothing answers ${call} in this test. Give it under answers`);
}
function writeOver(project, path, contents, version, over) {
  const key = project.keyOf(path);
  const there = project.files !== null && Object.hasOwn(project.files, key);
  if (version !== undefined && (!there || project.versionOf(key) !== version)) {
    throw new Refused("conflict", "That file changed since it was read");
  }
  if (there && !over && version === undefined) {
    throw new Refused("exists", `${path} is already there`);
  }
  return project.writeFile(path, contents);
}
function assertThere(project, path) {
  if (project.files !== null && !project.isThere(path)) {
    throw new Refused("not-found", `${path} is not there`);
  }
}
function assertFree(project, path) {
  if (project.isThere(path)) {
    throw new Refused("exists", `${path} is already there`);
  }
}
function heldRepository(project, options) {
  project.inProject(options?.repository ?? ".");
}
function heldContents(project, paths, options) {
  heldRepository(project, options);
  assertAllowed(gitPathsRefusal(project.inProject("."), paths));
}
function heldNarrowed(project, options) {
  heldRepository(project, options);
  assertAllowed(gitPathsRefusal(project.inProject("."), options?.path === undefined ? [] : [options.path], gitPathRefusal));
}
function sameWorktree(one, other) {
  return one.branch === other.branch && (one.repository ?? ".") === (other.repository ?? ".");
}
function keepWorktree(project, { branch, repository = ".", absolutePath }, chat) {
  const nodes = chat === undefined ? [] : [{ id: chat.id }];
  const known = project.worktrees.find((each) => sameWorktree(each, { branch, repository }));
  if (known === undefined) {
    project.worktrees.push({ branch, repository, absolutePath, nodes, from: null, changed: 0, untracked: 0, ahead: 0 });
  } else {
    known.nodes.push(...nodes);
  }
}
async function assertModel(project, { provider, model }) {
  const scripted = project.answerTo("providers.list");
  const providers = model === undefined || scripted === undefined ? [] : await scripted();
  const chosen = provider === undefined ? providers[0] : providers.find(({ id }) => id === provider);
  if (chosen !== undefined && !chosen.models.some(({ id }) => id === model)) {
    throw new Refused("not-found", `${model} is not a known model for ${chosen.id}`);
  }
}
async function madeWorktree(project, { branch, repository = "." }, title) {
  const scripted = project.answerTo("worktrees.list");
  const known = [...(await scripted?.())?.worktrees ?? [], ...project.worktrees];
  const held = branch === undefined ? undefined : known.find((each) => sameWorktree(each, { branch, repository }));
  const slug = slugOf(title, "agent");
  let name = branch ?? slug;
  for (let count = 2;branch === undefined && known.some((each) => each.branch === name); count += 1) {
    name = `${slug}-${count}`;
  }
  return {
    branch: name,
    repository,
    absolutePath: held?.absolutePath ?? `/worktrees/${name.replaceAll("/", "-")}`,
    created: held === undefined
  };
}
function writtenVersion(answer) {
  return typeof answer === "string" ? answer : "2";
}
function threadText(project, id, kind) {
  const chat = kind === "chat" ? project.chats.get(id) : undefined;
  if (chat !== undefined) {
    return chat.text;
  }
  const node = project.nodes.get(id);
  if (node?.kind === kind) {
    return node.text;
  }
  if (!project.views.some((view) => view.id === id && view.kind === kind)) {
    throw new Refused("not-found", `No ${kind} ${id} in this project`);
  }
  return "";
}
function assertAllowed(refused) {
  if (refused !== null) {
    throw new Refused(refused.code, refused.message);
  }
}
function terminalOf(project, id) {
  const terminal = project.terminals.find((candidate) => candidate.id === id);
  return { terminal, record: terminal === undefined ? null : { openedBy: terminal.openedBy === "extension" ? project.id : undefined } };
}
function stopTerminal(project, terminal) {
  if (terminal === undefined || terminal.stopped === true) {
    return false;
  }
  terminal.stopped = true;
  project.tell("terminal.exited", () => ({ terminal: { id: terminal.id }, exitCode: null }));
  return true;
}
function assertChat(project, { id }) {
  const known = project.chats.has(id) || project.nodes.get(id)?.kind === "chat" || project.views.some((view) => view.id === id && view.kind === "chat");
  if (!known) {
    throw new Refused("not-found", `No chat ${id} in this project`);
  }
}
function chatWorks(project, id) {
  return (project.chats.get(id)?.status ?? project.nodes.get(id)?.agent?.status) === "running";
}
function assertIdle(project, { id }) {
  assertChat(project, { id });
  assertAllowed(chatWorkingRefusal(id, chatWorks(project, id)));
}
function holdSummary(project, chat) {
  assertIdle(project, chat);
  project.countSend(chat.id);
}
function assertCanvas(project, view) {
  if (view !== undefined && !project.views.some((each) => each.id === view.id && each.kind === "canvas")) {
    throw new Refused("no-canvas", `${view.id} is no canvas of this project`);
  }
}
var CALLS = {
  "files.readText": {
    held: (project, path) => void project.readableInProject(path),
    answer(project, path) {
      withFiles(project, "files.readText");
      const { contents, version } = project.fileAt(path);
      if (typeof contents !== "string") {
        throw new Refused("refused", `${path} is not a text file`);
      }
      return { text: contents, version };
    },
    shaped(_project, answer, _path, options) {
      const read = typeof answer === "string" ? { text: answer, version: "1" } : answer;
      return options?.version === true ? read : read.text;
    }
  },
  "files.readBytes": {
    held: (project, path) => void project.readableInProject(path),
    answer(project, path) {
      withFiles(project, "files.readBytes");
      const { contents, version } = project.fileAt(path);
      return { bytes: typeof contents === "string" ? new TextEncoder().encode(contents) : contents, version };
    },
    shaped(_project, answer, path, options) {
      const { bytes, version } = isUint8Array(answer) ? { bytes: answer, version: "1" } : answer;
      if (!isUint8Array(bytes)) {
        throw new Refused("failed", "files.readBytes under answers has to give a Uint8Array, or one with its version");
      }
      if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
        throw new Refused("limit", fileTooLargeMessage(path));
      }
      return options?.version === true ? { bytes, version } : bytes;
    }
  },
  "files.write": {
    held(project, path, text) {
      assertTextFits(text);
      project.readableInProject(path);
    },
    answer(project, path, text, options) {
      withFiles(project, "files.write");
      return writeOver(project, path, text, options?.version, true);
    },
    shaped: (_project, answer) => writtenVersion(answer)
  },
  "files.writeBytes": {
    held(project, path, bytes) {
      if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
        throw new Refused("limit", fileTooLargeMessage(path));
      }
      project.readableInProject(path);
    },
    answer(project, path, bytes, options) {
      withFiles(project, "files.writeBytes");
      return writeOver(project, path, bytes, options?.version, options?.replace === true);
    },
    shaped: (_project, answer) => writtenVersion(answer)
  },
  "files.list": {
    held: (project, folder) => void project.readableInProject(folder),
    answer(project, folder) {
      withFiles(project, "files.list");
      return project.listFolder(folder);
    }
  },
  "files.find": {
    held: (project, options) => void project.readableInProject(options?.folder ?? "."),
    answer(project, options) {
      withFiles(project, "files.find");
      return project.findFiles(options ?? {});
    }
  },
  "files.search": {
    held: (project, _text, options) => void project.readableInProject(options?.folder ?? "."),
    answer(project, text, options) {
      withFiles(project, "files.search");
      return project.searchFiles(text, options ?? {});
    }
  },
  "files.createFolder": {
    held: (project, path) => void project.readableInProject(path),
    answer(project, path) {
      withFiles(project, "files.createFolder");
      assertFree(project, path);
      project.makeFolder(path);
    }
  },
  "files.rename": {
    held(project, path, to) {
      project.readableInProject(path);
      assertThere(project, path);
      project.readableInProject(to);
    },
    answer(project, path, to) {
      withFiles(project, "files.rename");
      project.movable(path);
      if (project.keyOf(to).startsWith(`${project.keyOf(path)}/`)) {
        throw new Refused("refused", `${path} cannot be moved into itself`);
      }
      assertFree(project, to);
      project.moveAway(path, to);
    }
  },
  "files.remove": {
    held(project, path) {
      project.readableInProject(path);
      assertThere(project, path);
    },
    asks: (project, path) => ({
      title: `Move ${path.split("/").at(-1)} to trash?`,
      body: `${project.name} asks to remove ${path}. It goes to the trash on this project's machine, where you can restore it.`
    }),
    answer(project, path) {
      withFiles(project, "files.remove");
      project.movable(path);
      project.moveAway(path, null);
      return true;
    }
  },
  "git.status": { held: (project, options) => heldRepository(project, options) },
  "git.diff": { held: (project, path, options) => heldContents(project, [path], options) },
  "git.log": { held: heldNarrowed },
  "git.refs": { held: (project, options) => heldRepository(project, options) },
  "git.tags": { held: (project, options) => heldRepository(project, options) },
  "git.repositories": { held: (project) => heldRepository(project, undefined) },
  "git.blob": { held: (project, path, options) => heldContents(project, [path], options) },
  "git.compare": { held: (project, _from, _to, options) => heldNarrowed(project, options) },
  "git.stage": { held: heldContents },
  "git.unstage": { held: heldContents },
  "git.commit": { held: (project, _message, options) => heldContents(project, options?.paths ?? [], options) },
  "git.createBranch": { held: (project, _name, options) => heldRepository(project, options) },
  "git.fetch": { held: (project, options) => heldRepository(project, options) },
  "worktrees.diff": { held: heldRepository },
  "worktrees.create": {
    held: (project, _branch, options) => heldRepository(project, options),
    answer: async (project, branch, options) => madeWorktree(project, { ...options, branch }, ""),
    shaped(project, answer) {
      const made = answer;
      keepWorktree(project, made, undefined);
      return made;
    }
  },
  "worktrees.list": {
    answer: () => ({ worktrees: [], truncated: false }),
    shaped(project, answer) {
      const { worktrees, truncated } = answer;
      return { worktrees: [...worktrees, ...project.worktrees.filter((made) => !worktrees.some((each) => sameWorktree(each, made)))], truncated };
    }
  },
  "canvas.nodes": {
    held: (project, options) => assertCanvas(project, options?.view),
    answer: (project, options) => [...project.nodes.values()].filter((node) => options?.view === undefined || node.viewId === options.view.id).map((node) => project.info(node.id))
  },
  "canvas.texts": {
    held: (project, options) => assertCanvas(project, options?.view),
    answer: (project, options) => [...project.texts.values()].filter((text) => options?.view === undefined || text.viewId === options.view.id).map(({ viewId, ...text }) => ({
      ...text,
      view: { id: viewId }
    }))
  },
  "canvas.ownNodes": {
    answer: (project, options) => [...project.nodes.values()].flatMap(ownNode).filter((node) => options?.type === undefined || node.type === options.type)
  },
  "canvas.createNote": {
    held: (_project, text) => assertCanvasText(text),
    answer(project, text, options) {
      const created = project.addNode("note", project.placeOf(options), {
        ...options?.title === undefined ? {} : { title: options.title },
        text,
        color: options?.color ?? null
      });
      project.notes.push(created.id);
      return created;
    }
  },
  "canvas.createFile": {
    held: (project, path) => void project.readableInProject(path),
    answer(project, path, options) {
      if (project.files !== null) {
        project.fileAt(path);
      }
      return project.addNode("file", project.placeOf(options), { path });
    }
  },
  "canvas.createBrowser": { answer: (project, url, options) => project.addNode("browser", project.placeOf(options), { url }) },
  "canvas.createNode": {
    held: (_project, _type, options) => assertNodeData(options?.data),
    answer(project, type, options) {
      const defined = project.definedNode(type);
      const dataVersion = options?.dataVersion ?? defined.dataVersion;
      const data = options?.data ?? defined.data();
      assertNodeData(data);
      return project.addNode("extension", project.placeOf(options), {
        title: options?.title ?? defined.title,
        extension: { id: project.id, type },
        data: wire(data),
        ...dataVersion === undefined ? {} : { dataVersion }
      }, defined.size);
    }
  },
  "canvas.update": {
    held: (_project, _node, patch) => assertNodeData(patch.data),
    answer(project, node, patch) {
      const { bounds, title, extension, data } = project.nodeOnCanvas(node);
      if ((patch.data !== undefined || patch.version !== undefined) && extension?.id !== project.id) {
        throw new Refused("refused", `${node.id} is no node of ${project.id}, so its data is not its to write`);
      }
      const conflict = nodeDataConflict(node.id, data, patch.version);
      if (conflict !== null) {
        throw new Refused("conflict", conflict);
      }
      if (patch.color !== undefined && extension !== undefined) {
        throw new Refused("refused", `${node.id} draws its own look, so it takes no color`);
      }
      project.tellingNodes(() => {
        moveWithMembers(project, node.id, { x: patch.x ?? bounds.x, y: patch.y ?? bounds.y });
        project.changeNode(node.id, {
          title: patch.title ?? title,
          ...patch.color === undefined ? {} : { color: patch.color },
          bounds: { ...project.nodes.get(node.id).bounds, width: patch.width ?? bounds.width, height: patch.height ?? bounds.height },
          ...patch.data === undefined ? {} : { data: wire(patch.data) },
          ...patch.dataVersion === undefined ? {} : { dataVersion: patch.dataVersion }
        });
      });
    }
  },
  "canvas.writeNote": {
    held: (_project, _node, text) => assertCanvasText(text),
    answer(project, node, text) {
      if (project.nodeOnCanvas(node).kind !== "note") {
        throw new Refused("refused", `${node.id} is no note`);
      }
      project.changeNode(node.id, { text });
    }
  },
  "canvas.arrange": {
    answer(project, nodes, layout) {
      const ids = [...new Set(nodes.map((node) => node.id))];
      const placed = ids.map((id) => project.nodeOnCanvas({ id }));
      project.canvasOf(ids);
      const holder = placed.find((node) => placed.some((other) => other !== node && withMembers2(project, [node.id]).has(other.id)));
      if (holder !== undefined) {
        throw new Refused("refused", `${holder.id} is a group and takes along what it holds; name the group or its nodes`);
      }
      const rects = arrangeRects(placed.map(({ bounds: { x, y, width, height } }) => ({ x, y, w: width, h: height })), layout);
      for (const [index, { id }] of placed.entries()) {
        moveWithMembers(project, id, rects[index]);
      }
    }
  },
  "canvas.group": {
    answer(project, nodes) {
      const ids = nodes.map((node) => node.id);
      for (const node of nodes) {
        project.nodeOnCanvas(node);
      }
      const group = project.addGroup(ids, project.canvasOf(ids));
      if (group === null) {
        throw new Refused("refused", "These nodes make no group");
      }
      return group;
    }
  },
  "canvas.link": {
    answer(project, from, to) {
      const { viewId } = project.nodeOnCanvas(from);
      if (project.nodes.get(to.id)?.viewId !== viewId) {
        throw new Refused("not-found", `No node ${to.id} on the canvas of ${from.id}`);
      }
      if (from.id === to.id) {
        throw new Refused("refused", "No line goes from a node to itself, or to or from a folded one");
      }
      project.tellingNodes(() => {
        project.addEdge(from.id, to.id);
        project.changed();
      });
    }
  },
  "canvas.unlink": {
    answer(project, from, to) {
      project.nodeOnCanvas(from);
      const kept = project.edges.filter((edge) => !(edge.from === from.id && edge.to === to.id || edge.from === to.id && edge.to === from.id));
      if (kept.length < project.edges.length) {
        project.tellingNodes(() => {
          project.edges.splice(0, project.edges.length, ...kept);
          project.changed();
        });
      }
    }
  },
  "canvas.createText": {
    held: (_project, text) => assertCanvasText(text),
    answer: (project, text, options) => project.addText(project.placeOf(options), text)
  },
  "canvas.updateText": {
    held: (_project, _text, patch) => assertCanvasText(patch.text ?? ""),
    answer: (project, text, patch) => project.changeText(text, patch)
  },
  "canvas.duplicate": {
    answer(project, node) {
      const { kind, viewId, title, text, color, bounds, path, url } = project.nodeOnCanvas(node);
      if (KEPT_TO_ONE.has(kind)) {
        throw new Refused("refused", `${node.id} is a ${kind} node, and what is in it goes with that node alone`);
      }
      return project.placeNode(kind, viewId, { ...bounds, x: bounds.x + DUPLICATE_OFFSET, y: bounds.y + DUPLICATE_OFFSET }, { title, text, color, ...path === undefined ? {} : { path }, ...url === undefined ? {} : { url } });
    }
  },
  "canvas.moveToView": { answer: (project, items, view, options) => project.tellingNodes(() => moveToView(project, items, view, options)) },
  "views.list": { answer: (project) => project.views.map((view) => ({ ...view })) },
  "views.create": {
    answer(project, view) {
      if (view.kind === "file") {
        project.readableInProject(view.path);
        if (project.files !== null) {
          project.fileAt(view.path);
        }
      }
      const made = project.addView(view.kind, view.kind === "separator" ? "" : newViewName(view));
      if (view.kind === "canvas" || view.kind === "drawing" || view.kind === "diagram") {
        project.madeView(made.id);
      }
      return made;
    }
  },
  "views.rename": {
    answer(project, view, name) {
      const found = project.viewNamed(view);
      found.name = name;
      project.changed();
      project.tell("view.changed", () => ({ view: { ...found } }));
    }
  },
  "views.duplicate": { answer: (project, view) => project.tellingNodes(() => duplicateView(project, view)) },
  "views.setIcon": {
    answer(project, view, icon) {
      const found = project.viewNamed(view);
      if (found.kind === "separator" || found.kind === "subheader") {
        throw new Refused("refused", `${view.id} divides the sidebar and has no room for an icon`);
      }
      if (icon !== null && !isProjectIconName(icon)) {
        throw new Refused("refused", `${icon} is no icon a person picks from`);
      }
      found.icon = icon;
      project.changed();
      project.tell("view.changed", () => ({ view: { ...found } }));
    }
  },
  "drawings.read": {
    answer(project, view) {
      project.viewNamed(view, "drawing");
      const { rev, elements } = project.drawings.get(view.id) ?? EMPTY_DRAWING2;
      return wire({ rev, elements: elements.map(extensionDrawingElementOf) });
    }
  },
  "drawings.edit": { answer: editDrawing },
  "diagrams.read": {
    answer(project, view) {
      project.viewNamed(view, "diagram");
      return wire(project.diagrams.get(view.id) ?? EMPTY_DIAGRAM2);
    }
  },
  "diagrams.write": {
    held: (_project, _view, diagram) => assertFits(diagramLimitProblem(diagram)),
    answer(project, view, diagram) {
      project.viewNamed(view, "diagram");
      const problem = diagramProblemIn(diagram);
      if (problem !== null) {
        throw new Refused("refused", problem);
      }
      const { rev } = project.diagrams.get(view.id) ?? EMPTY_DIAGRAM2;
      if (diagram.rev !== rev) {
        throw new Refused("conflict", `The diagram is at rev ${rev}, the write was based on ${diagram.rev}`);
      }
      project.diagrams.set(view.id, { ...wire(diagram), rev: rev + 1 });
      return { rev: rev + 1 };
    }
  },
  "chats.list": {
    answer: (project) => [...project.chats.values()].map(({ id, provider, status }) => ({ id, provider, status, model: null, cwd: project.project?.folder ?? "" })),
    shaped(project, answer) {
      const seesStatus = project.permissions.has("agents.status");
      return answer.map((chat) => extensionChatFor(chat, seesStatus));
    }
  },
  "chats.inspect": {
    answer(project, { id }) {
      const chat = project.chats.get(id);
      if (chat === undefined) {
        throw new Refused("not-found", `No chat ${id} in this project`);
      }
      return {
        id,
        title: chat.title,
        provider: chat.provider,
        model: "default",
        mode: "supervised",
        working: chatWorks(project, id),
        queued: 0,
        waitsOn: chat.status === "needsYou" ? "approval" : null,
        subagents: project.nodes.get(id)?.subagents?.length ?? 0,
        background: 0
      };
    }
  },
  "chats.search": {
    answer(project, query, { limit = EXTENSION_SEARCH_MAX_LIMIT } = {}) {
      const sought = query.toLowerCase();
      const matches = [...project.chats.values()].flatMap(({ id, title, text }) => text.split(`
`).flatMap((snippet, line) => {
        const start = snippet.toLowerCase().indexOf(sought);
        return start === -1 ? [] : [{ chat: { id }, title, item: `item-${line + 1}`, author: "agent", snippet, start, length: query.length, at: 0 }];
      }));
      return { matches: matches.slice(0, limit), truncated: matches.length > limit, unread: [] };
    }
  },
  "chats.read": { answer: (project, chat) => ({ text: threadText(project, chat.id, "chat"), seq: 0, whole: true }) },
  "chats.send": {
    held(project, chat, text) {
      assertChat(project, chat);
      const command = chatCommandProblem(text);
      if (command !== null) {
        throw new Refused("refused", command);
      }
      project.countSend(chat.id);
    },
    shaped(project, answer) {
      const sent = answer ?? {
        turn: { id: `turn-${project.sentTurns.length + 1}` },
        queued: false
      };
      project.sentTurns.push(sent.turn);
      return sent;
    }
  },
  "chats.stop": {
    held(project, { id }) {
      assertChat(project, { id });
      assertAllowed(chatStopRefusal(project.id, id, project.chats.get(id)?.started === true ? project.id : null));
    },
    answer(project, { id }) {
      const working = chatWorks(project, id);
      project.chats.get(id).status = "idle";
      const node = project.nodes.get(id);
      if (node?.agent !== undefined) {
        node.agent = { ...node.agent, status: "idle" };
      }
      return working;
    }
  },
  "chats.unqueue": {
    held(project, chat, turn) {
      assertChat(project, chat);
      const sent = project.sentTurns.some(({ id }) => id === turn.id);
      assertAllowed(chatUnqueueRefusal(project.id, chat.id, sent));
    }
  },
  "chats.configure": { held: assertIdle },
  "chats.compact": { held: holdSummary },
  "chats.summarize": { held: holdSummary },
  "agents.list": { answer: (project) => project.agents() },
  "agents.start": {
    async held(project, options = {}) {
      assertAllowed(agentStartRefusal(project.refusedAs(), options, project.permissions));
      await assertModel(project, options);
      if (typeof options.worktree === "object") {
        heldRepository(project, options.worktree);
      }
    },
    async shaped(project, answer, options = {}) {
      const { worktree: given, ...chat } = answer;
      const { worktree, title = "Chat" } = options;
      if (worktree === undefined) {
        return { ...chat, worktree: null };
      }
      const got = given ?? await madeWorktree(project, worktree === true ? {} : worktree, title);
      const agent = { branch: got.branch, worktree: got.absolutePath, cwd: got.absolutePath };
      const node = project.nodes.get(chat.id);
      keepWorktree(project, got, chat);
      if (node?.agent !== undefined) {
        node.agent = { ...node.agent, ...agent };
      }
      return { ...chat, worktree: got };
    },
    answer(project, options = {}) {
      const { folder, hidden = false, provider = "claude", title = "Chat" } = options;
      if (folder !== undefined && folder !== project.project?.folder) {
        const there = [...project.machine.projects.values()].find((state) => state.project?.folder === folder);
        if (there === undefined) {
          throw new Refused("not-found", `No project in ${folder} on this machine`);
        }
        const elsewhere = project.on(there);
        const view = elsewhere.addChatView(title, provider, hidden);
        elsewhere.chats.get(view.id).started = true;
        return view;
      }
      const place = folder !== undefined || hidden ? null : project.agentPlace(options);
      if (place === null) {
        const view = project.addChatView(title, provider, hidden);
        project.chats.get(view.id).started = true;
        return view;
      }
      const created = project.addNode("chat", place, { title, agent: { provider, status: "running" } });
      project.chats.set(created.id, { id: created.id, title, text: "", provider, status: "running", started: true });
      return created;
    }
  },
  "terminals.read": { answer: (project, terminal) => threadText(project, terminal.id, "terminal") },
  "terminals.open": {
    held(project, options) {
      const refused = options?.profile === undefined ? null : terminalProfileRefusal(project.manifest, options.profile, project.proposedAllowed);
      if (refused !== null) {
        throw new Refused(refused.code, refused.message);
      }
    },
    async answer(project, { command, profile, title, cwd, beside } = {}) {
      const spawn = profile === undefined ? undefined : await project.spawnOf(profile, cwd);
      const place = project.agentPlace({ beside });
      const opened = place === null ? project.addView("terminal", title ?? "Terminal") : project.addNode("terminal", place, { ...title === undefined ? {} : { title }, ...cwd === undefined ? {} : { path: cwd } });
      project.terminals.push({
        id: opened.id,
        openedBy: "extension",
        needsYou: false,
        written: [],
        ...command === undefined ? {} : { command },
        ...profile === undefined ? {} : { profile },
        ...spawn === undefined ? {} : { spawn },
        ...title === undefined ? {} : { title },
        ...cwd === undefined ? {} : { cwd }
      });
      return opened;
    }
  },
  "terminals.write": {
    answer(project, { id }, text) {
      const { terminal, record } = terminalOf(project, id);
      assertAllowed(terminalWriteRefusal(project.id, id, record, terminal?.needsYou === true));
      if (terminal?.stopped === true) {
        throw new Refused("unavailable", `The terminal ${id} does not run`);
      }
      terminal?.written.push(text);
    }
  },
  "terminals.stop": {
    answer(project, { id }) {
      const { terminal, record } = terminalOf(project, id);
      assertAllowed(terminalStopRefusal(project.id, id, record));
      return stopTerminal(project, terminal);
    }
  },
  "terminals.close": {
    answer(project, { id }) {
      const { terminal, record } = terminalOf(project, id);
      if (!project.nodes.has(id) && !project.views.some((view) => view.id === id)) {
        throw new Refused("not-found", `No terminal ${id} in this project`);
      }
      assertAllowed(terminalStopRefusal(project.id, id, record));
      if (project.nodes.get(id)?.kind !== "terminal" && !project.views.some((view) => view.id === id && view.kind === "terminal")) {
        throw new Refused("not-found", `No terminal ${id} in this project`);
      }
      stopTerminal(project, terminal);
      project.close(id);
    }
  },
  "context.read": {
    answer(project, { nodes, view }) {
      const selects = contextSelection({ nodeIds: nodes?.map((node) => node.id), viewId: view?.id });
      return [...project.nodes.values()].filter((node) => selects(node.id, node.viewId)).map((node) => ({ id: node.id, kind: node.kind, title: node.title, text: node.text }));
    }
  }
};
function rulesOf(call) {
  return Object.hasOwn(CALLS, call) ? CALLS[call] : {};
}
async function scripted(project, call, args, signal) {
  const answer = project.answerTo(call);
  if (answer === undefined) {
    return;
  }
  if (typeof answer !== "function") {
    return { value: wire(answer) };
  }
  const handed = call === "agents.run" ? [args[0], { ...wire(args[1] ?? {}), signal }] : wire(args);
  let given;
  try {
    given = await answer(...handed);
  } catch (e) {
    throw e instanceof Refused ? e : new Refused("failed", errorText(e));
  }
  const mapped = extensionCallAction(call, args);
  if (mapped === null) {
    return { value: wire(given) };
  }
  const output = wire(extensionActionOutputToWire(mapped.action, extensionCallOutput(call, given)));
  const gap = extensionActionOutputGap(mapped.action, output);
  if (gap !== null) {
    throw new Refused("unavailable", gap);
  }
  return { value: extensionCallAnswer(call, extensionActionOutputOf(mapped.action, output)) };
}
async function answered(project, call, args, signal) {
  const { held, asks, answer, shaped } = rulesOf(call);
  await held?.(project, ...args);
  if (asks !== undefined) {
    const { title, body } = asks(project, ...args);
    if (!project.confirms(title, body)) {
      return false;
    }
  }
  const script = await scripted(project, call, args, signal);
  if (script === undefined && answer === undefined) {
    throw unanswered(call);
  }
  const value = script === undefined ? await answer?.(project, ...args) : script.value;
  return wire(shaped === undefined ? value : await shaped(project, value, ...args));
}
async function runTestCall(project, call, given, signal) {
  project.permitCall(call);
  const parsed = parseExtensionProjectArgs(call, given);
  if (!parsed.ok) {
    throw new TypeError(parsed.message);
  }
  if (signal?.aborted === true) {
    throw new Refused("cancelled", RUN_STOPPED);
  }
  project.projectId();
  return untilAborted(signal, (stop) => answered(project, call, parsed.args, stop));
}
function givenArgs(args) {
  return args.slice(0, args.findLastIndex((value) => value !== undefined) + 1);
}
async function untilAborted(signal, answer) {
  if (signal === undefined) {
    return answer(new AbortController().signal);
  }
  if (signal.aborted) {
    throw new Refused("cancelled", RUN_STOPPED);
  }
  const { promise, reject } = Promise.withResolvers();
  const stop = () => reject(new Refused("cancelled", RUN_STOPPED));
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([answer(signal), promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

// apps/server/src/extensions/test-server.ts
import { mkdtempSync as mkdtempSync2, rmSync as rmSync2 } from "fs";
import { tmpdir } from "os";
import { join as join5, resolve } from "path";

// apps/server/src/extensions/descriptions.ts
var PROVIDED_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
var SpawnDescriptionSchema = object({
  command: string2().min(1),
  args: array(string2()).max(256).optional(),
  env: record(string2().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), string2()).optional(),
  cwd: string2().min(1).optional()
});
var LaunchDescriptionSchema = object({
  id: string2().regex(PROVIDED_ID),
  name: string2().trim().min(1).max(200),
  kind: _enum(["service", "task"]),
  spawn: SpawnDescriptionSchema,
  fingerprint: string2().min(1).max(256),
  port: number2().int().min(1).max(65535).optional()
});
var MachineCandidateDescriptionSchema = object({
  id: string2().regex(PROVIDED_ID),
  title: string2().trim().min(1).max(200),
  place: string2().trim().max(200),
  running: boolean2()
});
var MachineStartDescriptionSchema = object({
  steps: array(object({ title: string2().trim().min(1).max(200), spawn: SpawnDescriptionSchema })).min(1).max(MAX_MACHINE_STEPS),
  inside: SpawnDescriptionSchema.optional(),
  folder: string2().min(1).max(1024).optional(),
  fingerprint: string2().min(1).max(256)
});
function entriesListed(answer, schema, what, most, refused) {
  if (!Array.isArray(answer)) {
    refused(`listed no array of ${what}s`);
    return [];
  }
  if (answer.length > most) {
    refused(`listed ${answer.length} ${what}s, of which Ruimte takes the first ${most}`);
  }
  const entries = new Map;
  for (const entry of answer.slice(0, most)) {
    const described = schema.safeParse(entry);
    if (!described.success) {
      const issue = described.error.issues[0];
      refused(`listed a ${what} that is none: ${issue?.path.join(".") ?? ""} ${issue?.message ?? "invalid"}`);
    } else if (entries.has(described.data.id)) {
      refused(`listed the ${what} ${described.data.id} twice`);
    } else {
      entries.set(described.data.id, described.data);
    }
  }
  return [...entries.values()];
}
function candidatesListed(answer, refused) {
  return entriesListed(answer, MachineCandidateDescriptionSchema, "place", MAX_MACHINE_CANDIDATES, refused);
}
function machineStartDescribed(answer) {
  const described = MachineStartDescriptionSchema.safeParse(answer);
  if (!described.success) {
    const issue = described.error.issues[0];
    throw new Error(`described a start that is none: ${issue?.path.join(".") ?? ""} ${issue?.message ?? "invalid"}`);
  }
  return described.data;
}
function launchesListed(answer, refused) {
  return entriesListed(answer, LaunchDescriptionSchema, "launch", MAX_SOURCED_LAUNCHES, refused);
}
var AgentProviderDescriptionSchema = object({
  name: string2().trim().min(1).max(80),
  protocol: literal("acp"),
  spawn: SpawnDescriptionSchema,
  models: array(object({ id: string2().min(1).max(200), name: string2().trim().min(1).max(120) })).max(MAX_AGENT_PROVIDER_MODELS)
});
function agentProviderDescribed(description) {
  const described = AgentProviderDescriptionSchema.safeParse(description);
  if (described.success) {
    return described.data;
  }
  const issue = described.error.issues[0];
  return `is no agent Ruimte can start: ${issue?.path.join(".") ?? ""} ${issue?.message ?? "invalid"}`;
}
function uiSourceDescribed(description, parameters) {
  if (typeof description !== "string" || description.trim() === "" || description.length > MAX_UI_SOURCE_DESCRIPTION) {
    return `needs a description of at most ${MAX_UI_SOURCE_DESCRIPTION} characters`;
  }
  if (parameters === undefined) {
    return { description: description.trim() };
  }
  if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) {
    return "takes parameters as a JSON Schema object";
  }
  if (Buffer.byteLength(JSON.stringify(parameters)) > MAX_UI_SOURCE_PARAMETERS_BYTES) {
    return `takes parameters of at most ${MAX_UI_SOURCE_PARAMETERS_BYTES} bytes`;
  }
  return { description: description.trim(), parameters };
}
function uiAnswerRead(answer) {
  const text = JSON.stringify(answer ?? null);
  if (Buffer.byteLength(text) > MAX_UI_SOURCE_ANSWER_BYTES) {
    throw new Error(`answered more than ${MAX_UI_SOURCE_ANSWER_BYTES} bytes`);
  }
  return JSON.parse(text);
}
var ReferenceItemSchema = object({ id: string2().min(1).max(200), name: string2().trim().min(1).max(200) });
function referenceItemsListed(answer, refused) {
  return entriesListed(answer, ReferenceItemSchema, "thing", MAX_REFERENCE_ITEMS, refused);
}
function composerTextRead(answer) {
  if (typeof answer !== "string") {
    throw new Error("answered no text");
  }
  if (answer.length > MAX_COMPOSER_TEXT) {
    throw new Error(`answered more than ${MAX_COMPOSER_TEXT} characters`);
  }
  return answer;
}

// apps/server/src/extensions/test-loader.ts
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { join as join3, relative } from "path";
import { pathToFileURL } from "url";
var apis = new Map;
var loads = 0;
var cache = null;
globalThis.__ruimteExtensionTest = { for: (key) => apis.get(key) };
function cacheFolder() {
  if (cache === null) {
    const parent = join3(process.cwd(), "node_modules", ".cache");
    mkdirSync(parent, { recursive: true });
    const folder = mkdtempSync(join3(parent, "ruimte-extension-load-"));
    process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
    cache = folder;
  }
  return cache;
}
async function loadFresh(entry, bound) {
  loads += 1;
  const load = loads;
  for (const [name, api] of Object.entries(bound)) {
    apis.set(`${load}:${name}`, api);
  }
  const build = await Bun.build({
    entrypoints: [entry],
    outdir: join3(cacheFolder(), String(load)),
    target: "bun",
    format: "esm",
    splitting: true,
    packages: "external",
    sourcemap: "inline",
    jsx: { runtime: "automatic", development: false },
    plugins: [
      {
        name: "ruimte-extension-test",
        setup(builder) {
          builder.onResolve({ filter: /^@ruimte\/extension\// }, (args) => Object.hasOwn(bound, args.path) ? { path: args.path, namespace: "ruimte-test" } : undefined);
          builder.onLoad({ filter: /.*/, namespace: "ruimte-test" }, (args) => ({
            contents: `module.exports = globalThis.__ruimteExtensionTest.for(${JSON.stringify(`${load}:${args.path}`)});`,
            loader: "js"
          }));
        }
      }
    ],
    throw: false
  });
  const output = build.outputs.find((each) => each.kind === "entry-point");
  if (!build.success || output === undefined) {
    throw new Error(`${relative(process.cwd(), entry)} did not build:
${build.logs.map(String).join(`
`)}`);
  }
  return await import(pathToFileURL(output.path).href);
}

// apps/server/src/extensions/words.ts
import { readdirSync, readFileSync as readFileSync2 } from "fs";
import { join as join4 } from "path";
// @adecore/utils/dist/errors.js
function describeError(error, debug) {
  if (!(error instanceof Error)) {
    return String(error);
  }
  if (debug) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return error.message === "" ? error.name : error.message;
}

// @adecore/agents/dist/error-text.js
var showStacks = false;
function setErrorStacks(on) {
  showStacks = on;
}
function errorText2(error) {
  return describeError(error, showStacks);
}
// apps/server/src/error-text.ts
var DEBUG_VARIABLE = "RUIMTE_DEBUG";
function debugFrom(env) {
  return env[DEBUG_VARIABLE] === "1";
}
setErrorStacks(debugFrom(process.env));

// apps/server/src/extensions/words.ts
var TITLE_LENGTH = 80;
var COMMAND_DESCRIPTION_LENGTH = 200;
var LOCALE_FILE = /^([a-zA-Z-]{2,20})\.json$/;
function readLocales(folder, onProblem = () => {
  return;
}) {
  const read = new Map;
  let names = [];
  try {
    names = readdirSync(join4(folder, "locales"));
  } catch {}
  for (const name of names) {
    const language = LOCALE_FILE.exec(name)?.[1];
    if (language === undefined) {
      continue;
    }
    try {
      read.set(language, parseExtensionWords(readFileSync2(join4(folder, "locales", name), "utf8")));
    } catch (e) {
      onProblem(`locales/${name}: ${errorText2(e)}`);
    }
  }
  const english = read.get("en") ?? {};
  return new Map([["en", english], ...[...read].map(([language, own]) => [language, language === "en" ? own : wordsOver(english, own)])]);
}
function toldIn(locales, text, name, limit, onProblem) {
  if (!isExtensionText(text)) {
    onProblem(`${name} has no title: a text is a string or { t: 'key' }`);
    return { text: name };
  }
  const say = (language, onMissing) => {
    const said = extensionText(locales.get(language) ?? {}, language, text, onMissing).trim();
    if (said.length > limit) {
      onProblem(`The text of ${name} is ${said.length} characters in ${language}; Ruimte shows the first ${limit}`);
    }
    return said.slice(0, limit).trim() || name;
  };
  const english = say("en", (key) => onProblem(`locales: there is no word ${key}`));
  if (typeof text === "string") {
    return { text: english };
  }
  const translations = Object.fromEntries([...locales.keys()].flatMap((language) => {
    const said = say(language);
    return said === english ? [] : [[language, said]];
  }));
  return Object.keys(translations).length === 0 ? { text: english } : { text: english, translations };
}

// apps/server/src/extensions/test-server.ts
var DURATION_UNITS = { ms: 1, s: 1000, m: 60000, h: 3600000 };
function refusal(code, message) {
  return new Refused(code, message);
}
function wire2(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}
function failure2(code, message) {
  return { ok: false, error: { code, message } };
}
function durationMs(duration) {
  if (typeof duration === "number") {
    return duration;
  }
  const match = /^(\d+)(ms|s|m|h)$/.exec(duration);
  if (match === null) {
    throw new TypeError(`advance takes milliseconds or something like 30s, 5m or 1h, not ${duration}`);
  }
  return Number(match[1]) * DURATION_UNITS[match[2]];
}
var TOO_MANY_PROBLEMS = `A source reports at most ${EXTENSION_PROBLEMS_PER_FILE} problems per file and ${EXTENSION_PROBLEM_FILES} files at once`;
function memory(values, { failed, changed = () => {
  return;
}, problem = () => null }) {
  return {
    get: async (key) => ({ ok: true, value: Object.hasOwn(values, key) ? wire2(values[key]) : undefined }),
    set: async (key, value) => {
      const failing = failed();
      if (failing !== null) {
        return failing;
      }
      if (value === undefined) {
        delete values[key];
      } else {
        const refused = problem(value, JSON.stringify({ ...values, [key]: value }));
        if (refused !== null) {
          return failure2("limit", refused);
        }
        values[key] = wire2(value);
      }
      changed(key);
      return { ok: true, value: undefined };
    },
    delete: async (key) => {
      const failing = failed();
      if (failing !== null) {
        return failing;
      }
      delete values[key];
      changed(key);
      return { ok: true, value: undefined };
    },
    keys: async () => ({ ok: true, value: Object.keys(values) })
  };
}
var folders = new Set;
function removeTestFolders() {
  for (const folder of folders) {
    rmSync2(folder, { recursive: true, force: true });
  }
  folders.clear();
}
var linkedServerOf = new WeakMap;
function settledTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

class TestMachine extends TestProject {
  storage;
  secrets;
  emitted = [];
  storageListeners = new Set;
  asked = [];
  languageServers = [];
  profiles = new Map;
  launchSources = new Map;
  problemSources = new Map;
  machineSources = new Map;
  notificationChannels = new Map;
  uiSources = new Map;
  agentProviders = new Map;
  references = new Map;
  slashCommands = new Map;
  machineReports = new Map;
  nextMachineStart = 1;
  stopping = false;
  storageFailure = null;
  core;
  answers;
  dataFolder;
  tellsAgent = false;
  locales;
  language;
  subscriptions = new Set;
  tools = new Set;
  scheduled = [];
  fileWatches = new Map;
  sends;
  now = 0;
  constructor(options, folder) {
    super({ ...options, files: options.files ?? {} }, folder, { id: "project-1", name: "Project", folder: "/project", view: "view-1" });
    this.answers = options.answers ?? {};
    this.language = options.language ?? "en";
    this.locales = readLocales(folder, (problem) => void this.logs.push(problem));
    this.terminals.push(...(options.terminals ?? []).map((terminal) => ({ openedBy: "person", needsYou: false, written: [], ...terminal })));
    this.storage = wire2(options.storage ?? {});
    this.secrets = { ...options.secrets };
    for (const project of options.projects ?? []) {
      this.seedProject({ files: {}, ...project });
    }
    this.sends = new SendLimit(() => this.now);
    this.dataFolder = mkdtempSync2(join5(tmpdir(), `ruimte-extension-test-${this.id}-`));
    folders.add(this.dataFolder);
    this.core = this.newCore();
  }
  newCore() {
    const failed = () => {
      const { storageFailure: e } = this;
      return e === null ? null : failure2(e instanceof Refused ? e.code : "failed", e.message);
    };
    return createServerApi({
      dataFolder: this.dataFolder,
      platform: process.platform,
      permissions: this.permissions,
      provides: this.manifest,
      proposedAllowed: this.proposedAllowed,
      ask: (method, args, signal) => this.ask(method, args, signal),
      clock: {
        every: (every, run) => {
          this.scheduled.push({ every, due: this.now + every, run });
        }
      },
      send: (message) => this.said(message),
      storage: memory(this.storage, {
        failed,
        changed: (key) => this.storageChanged(key),
        problem: (value, text) => storedValueProblem(value) ?? storedTextProblem(text)
      }),
      secrets: memory(this.secrets, { failed }),
      log: {
        info: (message) => void this.logs.push(message),
        error: (message, error) => void this.logs.push(error === undefined ? message : `${message} ${errorText(error)}`)
      }
    });
  }
  get project() {
    return super.project;
  }
  infoOf(given = {}) {
    const known = given.id === undefined ? undefined : this.machine.projects.get(given.id)?.project;
    return { ...this.project, ...known, ...given };
  }
  projectNamed(id) {
    const state = this.machine.projects.get(id);
    if (state === undefined) {
      throw new Refused("not-found", `No project ${id} on this machine`);
    }
    return this.on(state);
  }
  openProjects() {
    return [...this.machine.projects.values()].flatMap(({ project }) => project === null || project.folder === null ? [] : [{ ...project, folder: project.folder }]);
  }
  async stop() {
    this.stopping = true;
    await this.core.dispose();
    this.stopping = false;
    for (const unwatch of this.fileWatches.values()) {
      unwatch();
    }
    for (const kept of [
      this.subscriptions,
      this.tools,
      this.fileWatches,
      this.profiles,
      this.launchSources,
      this.problemSources,
      this.machineSources,
      this.notificationChannels,
      this.uiSources,
      this.agentProviders,
      this.references,
      this.slashCommands,
      this.machineReports
    ]) {
      kept.clear();
    }
    this.scheduled.length = 0;
    this.languageServers.length = 0;
    for (const { problems } of this.machine.projects.values()) {
      problems.length = 0;
    }
    this.core = this.newCore();
  }
  storageChanged(key) {
    this.core.storageChanged(key);
    for (const listener of [...this.storageListeners]) {
      listener();
    }
  }
  choose(key, value) {
    this.storage[key] = value;
    this.storageChanged(key);
  }
  clockNow() {
    return this.now;
  }
  async advance(duration) {
    const until = this.now + durationMs(duration);
    for (let next = this.nextDue(until);next !== null; next = this.nextDue(until)) {
      passTime(next.due - this.now);
      this.now = next.due;
      next.due += next.every;
      await next.run();
      await settledTurn();
    }
    passTime(until - this.now);
    this.now = until;
    await settledTurn();
  }
  nextDue(until) {
    const due = this.scheduled.filter((task) => task.due <= until).sort((left, right) => left.due - right.due);
    return due[0] ?? null;
  }
  hear(state, name, payload) {
    this.fire(name, { ...payload, project: { id: state.project?.id ?? "" } });
  }
  projectAdded({ project }) {
    if (project !== null && project.folder !== null) {
      this.fire("project.opened", { project });
    }
  }
  refusedAs() {
    return this.id;
  }
  canvasInFrontOrNull() {
    return this.views.find((view) => view.kind === "canvas")?.id ?? null;
  }
  countSend(chatId) {
    const limited = this.sends.take(this.id, chatId);
    if (limited !== null) {
      throw new Refused(limited.code, limited.message);
    }
  }
  async spawnOf(profile, cwd) {
    if (!this.profiles.has(profile)) {
      throw new Refused("not-found", `${this.id} lists the terminal profile ${profile} and did not define it`);
    }
    try {
      return wire2(await this.core.askProfile(profile, "spawn", { project: this.project, cwd: cwd ?? this.project.folder }));
    } catch (e) {
      throw new Refused("failed", errorText(e));
    }
  }
  fire(name, payload) {
    if (name === "terminal.exited") {
      const { terminal, project } = payload;
      this.on(this.machine.projects.get(project?.id ?? "") ?? this.state).terminalEnded(terminal.id);
    }
    if (this.subscriptions.has(name)) {
      this.core.deliver(name, wire2(payload));
    }
  }
  async runTool(id, input, context) {
    if (!this.tools.has(id)) {
      throw new Error(`No tool ${this.id}/${id}. tool_list says what there is`);
    }
    const answer = await this.worded(() => this.core.runTool(id, wire2(input), wire2(context)));
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  }
  say(text, name = "", length = Number.POSITIVE_INFINITY, language = this.language) {
    const told = toldIn(this.locales, text, name, length, (problem) => {
      if (!this.logs.includes(problem)) {
        this.logs.push(problem);
      }
    });
    return textInLanguage(told.text, told.translations, language);
  }
  async worded(ask, language = "en") {
    try {
      return await ask();
    } catch (e) {
      const { code, text } = thrownFailure(e);
      throw typeof text === "string" ? e : refusal(code, this.say(text, "", Number.POSITIVE_INFINITY, language));
    }
  }
  said(message) {
    if (message.type === "emit") {
      const said = message.payload === undefined ? { name: message.name } : { name: message.name, payload: wire2(message.payload) };
      this.emitted.push(said);
      for (const side of this.machine.sides) {
        side.heardFromServer(said.name, said.payload);
      }
    } else if (message.type === "tool") {
      this.tools.add(message.name);
    } else if (message.type === "profile") {
      this.profiles.set(message.id, {
        title: this.say(message.title, message.id, TITLE_LENGTH),
        ...message.icon === undefined ? {} : { icon: message.icon }
      });
    } else if (message.type === "launchSource") {
      this.launchSources.set(message.id, { title: this.say(message.title, message.id, TITLE_LENGTH), changes: 0 });
    } else if (message.type === "launchesChanged") {
      const source = this.launchSources.get(message.source);
      if (source !== undefined) {
        source.changes += 1;
      }
    } else if (message.type === "problemSource") {
      this.problemSources.set(message.id, message.title);
    } else if (message.type === "machineSource") {
      this.machineSources.set(message.id, this.say(message.title, message.id, TITLE_LENGTH));
    } else if (message.type === "machineReport") {
      this.machineReports.get(message.run)?.push(message.line);
    } else if (message.type === "notificationChannel") {
      this.notificationChannels.set(message.id, this.say(message.title, message.id, TITLE_LENGTH));
    } else if (message.type === "reference") {
      this.references.set(message.id, this.say(message.title, message.id, TITLE_LENGTH));
    } else if (message.type === "slashCommand") {
      this.slashCommands.set(message.name, this.say(message.description, message.name, COMMAND_DESCRIPTION_LENGTH));
    } else if (message.type === "uiSource") {
      const described = uiSourceDescribed(message.description, message.parameters);
      if (typeof described === "string") {
        this.logs.push(`The UI source ${message.id} ${described}`);
      } else {
        this.uiSources.set(message.id, described);
      }
    } else if (message.type === "unsubscribe") {
      this.subscriptions.delete(message.name);
    } else if (message.type === "agentProvider") {
      const described = agentProviderDescribed(message.description);
      if (typeof described === "string") {
        this.logs.push(`The agent ${message.id} ${described}`);
      } else {
        this.agentProviders.set(message.id, described);
      }
    } else {
      const reason = eventRefusal(message.name, this.permissions);
      if (reason === null) {
        const first = !this.subscriptions.has(message.name);
        this.subscriptions.add(message.name);
        if (first && message.name === "project.opened") {
          const { core } = this;
          this.subscriptions.add("project.closed");
          queueMicrotask(() => {
            for (const project of core === this.core ? this.openProjects() : []) {
              this.fire("project.opened", { project });
            }
          });
        }
      } else {
        this.logs.push(reason);
      }
    }
  }
  async ask(method, args, signal) {
    if (signal?.aborted === true) {
      return cancelledAsk();
    }
    if (this.stopping) {
      return this.refused(method === "project" ? String(args[1]) : method, { code: "unavailable", message: "The extension stopped" });
    }
    if (method === "project") {
      const [projectId, call, given] = args;
      const values = given.map(extensionValueFromJson);
      const recorded = call === "files.watch" || call === "agents.stream" ? values.slice(0, -1) : values;
      const result = await this.settled({ method: call, project: { id: projectId }, args: recorded }, () => this.answerProject(projectId, call, values, signal));
      return result.ok ? { ok: true, value: { value: extensionValueToJson(result.value) } } : result;
    }
    if (method === "files.unwatch") {
      this.fileWatches.get(Number(args[0]))?.();
      this.fileWatches.delete(Number(args[0]));
      return { ok: true, value: null };
    }
    const name = method === "languages.add" ? "languageServers.add" : method;
    return this.settled({ method: name, project: null, args }, () => {
      const refused = askRefusal(this.id, method, this.permissions);
      if (refused !== null) {
        throw new Refused(refused.code, refused.message);
      }
      return untilAborted(signal, () => this.answerMachine(method, args));
    });
  }
  async settled(asked, run) {
    let result;
    try {
      result = { ok: true, value: await run() };
    } catch (e) {
      if (e instanceof TypeError) {
        this.logs.push(`${asked.method} answered invalid-input: ${e.message}`);
        throw e;
      }
      if (e instanceof Refused && e.code === "cancelled") {
        return cancelledAsk();
      }
      result = this.refused(asked.method, e instanceof Refused ? { code: e.code, message: e.message } : { code: "failed", message: errorText(e) });
    }
    this.asked.push({ ...asked, args: extensionValueToJson(asked.args), result });
    return result;
  }
  async answerProject(projectId, call, args, signal) {
    const known = isExtensionProjectCall(call);
    if (known) {
      this.permitCall(call);
    } else {
      this.permit(EXTENSION_SERVER_PROJECT_CALLS[call]);
    }
    const project = this.projectNamed(projectId);
    if (call === "agents.stream") {
      return untilAborted(signal, (stop) => project.streamPieces(args, stop));
    }
    if (call === "notifications.send") {
      return project.answerNotification(args);
    }
    if (!known) {
      return project.answerProblems(call, args);
    }
    if (call !== "files.watch") {
      return runTestCall(project, call, args, signal);
    }
    const [path, watch] = args;
    this.fileWatches.set(watch, project.watchFiles(path, (paths) => this.core.fileChanged(watch, paths)));
    return;
  }
  async streamPieces(args, signal) {
    const parsed = parseExtensionProjectArgs("agents.stream", args);
    if (!parsed.ok) {
      throw new TypeError(parsed.message);
    }
    const [prompt, options, run] = parsed.args;
    const answer = this.answerTo("agents.stream");
    if (answer === undefined) {
      throw new Refused("unavailable", "Nothing answers agents.stream in this test. Give it under answers");
    }
    for await (const text of await answer(prompt, { ...options, signal })) {
      if (signal.aborted) {
        return;
      }
      this.core.agentPiece(run, text);
    }
  }
  async answerMachine(method, args) {
    if (method === "languages.add") {
      const added = wire2(args[0]);
      const known = this.languageServers.findIndex((server) => server.name === added.name);
      this.languageServers.splice(known < 0 ? this.languageServers.length : known, known < 0 ? 0 : 1, added);
      return;
    }
    if (method === "projects.list" && this.answers["projects.list"] === undefined) {
      return this.openProjects();
    }
    const answer = this.answers[method];
    if (answer === undefined) {
      throw new Refused("unavailable", `Nothing answers ${method} in this test. Give it under answers`);
    }
    return wire2(await answer(...wire2(args)));
  }
  answerNotification(args) {
    const parsed = parseExtensionProjectArgs("notifications.send", args);
    if (!parsed.ok) {
      throw new TypeError(parsed.message);
    }
    const [{ opens }] = parsed.args;
    if (opens !== undefined && "id" in opens && !this.nodes.has(opens.id) && !this.views.some((view) => view.id === opens.id)) {
      throw new Refused("not-found", `No view or node ${opens.id} in this project`);
    }
    const limited = this.sends.takeNotification(this.id);
    if (limited !== null) {
      throw new Refused(limited.code, limited.message);
    }
    return;
  }
  answerProblems(call, args) {
    const parsed = parseExtensionProjectArgs(call, args);
    if (!parsed.ok) {
      throw new TypeError(parsed.message);
    }
    const [source, reported = []] = parsed.args;
    if (reported.length > EXTENSION_PROBLEM_FILES || reported.some((file) => file.problems.length > EXTENSION_PROBLEMS_PER_FILE)) {
      throw new Refused("limit", TOO_MANY_PROBLEMS);
    }
    const refused = problemSourceRefusal(this.manifest, source, this.proposedAllowed);
    if (refused !== null) {
      throw new Refused(refused.code, refused.message);
    }
    const held = this.problems.find((entry) => entry.source === source);
    if (call === "problems.clear") {
      if (held !== undefined) {
        this.problems.splice(this.problems.indexOf(held), 1);
      }
      return;
    }
    if (!this.problemSources.has(source)) {
      throw new Refused("not-found", `${this.id} lists the problem source ${source} and did not define it`);
    }
    const files = new Map((held?.files ?? []).map((file) => [file.path, file]));
    for (const file of reported) {
      const path = this.keyOf(file.path);
      if (file.problems.length === 0) {
        files.delete(path);
      } else {
        files.set(path, { path, problems: file.problems });
      }
    }
    if (files.size > EXTENSION_PROBLEM_FILES) {
      throw new Refused("limit", TOO_MANY_PROBLEMS);
    }
    if (held === undefined) {
      this.problems.push({ source, files: [...files.values()] });
    } else {
      held.files = [...files.values()];
    }
    return;
  }
  refused(method, { code, message }) {
    this.logs.push(`${method} answered ${code}: ${message}`);
    return failure2(code, message);
  }
}
var current = null;
function currentServer() {
  current ??= new TestMachine({}, process.cwd());
  return current.core.server;
}
function projectShown(machine) {
  return {
    terminals: machine.terminals,
    problems: machine.problems,
    files: machine.files ?? {},
    writeFile: (path, contents) => void machine.writeFile(path, contents),
    canvas: machine.canvasShown(),
    views: () => machine.views.map((view) => ({ ...view }))
  };
}
var PROJECT_OPTIONS = {
  id: true,
  name: true,
  folder: true,
  views: true,
  nodes: true,
  files: true,
  answers: true
};
var SERVER_OPTIONS2 = {
  manifest: true,
  provenance: true,
  project: PROJECT_OPTIONS,
  projects: [PROJECT_OPTIONS],
  terminals: true,
  files: true,
  entry: true,
  storage: true,
  secrets: true,
  answers: true,
  language: true
};
async function createTestServer(options = {}) {
  assertOptions("createTestServer", options, SERVER_OPTIONS2);
  const folder = process.cwd();
  const machine = new TestMachine(options, folder);
  current = machine;
  if (machine.notLoaded !== null) {
    throw new Error(machine.notLoaded);
  }
  let handlers = {};
  const load = async () => {
    const entry = resolve(folder, options.entry ?? join5("server", "index.ts"));
    const module = await loadFresh(entry, { "@ruimte/extension/server": machine.core.server });
    handlers = module.default ?? {};
  };
  await load();
  let caller = { ...machine.project };
  const callAs = async (from, method, args, say = (text) => machine.say(text)) => {
    try {
      return { ok: true, value: wire2(await callHandler(handlers, method, wire2(args), from)) };
    } catch (e) {
      const { code, text } = thrownFailure(e);
      return failure2(code, say(text));
    }
  };
  const server = {
    ...projectShown(machine),
    inProject: ({ id }) => projectShown(machine.projectNamed(id)),
    dataFolder: machine.dataFolder,
    async restart() {
      handlers = {};
      await machine.stop();
      await load();
    },
    failStorage(error) {
      machine.storageFailure = error;
    },
    call: (method, ...args) => callAs(caller, method, args),
    callFrom(project) {
      caller = project === null || project.folder === null ? null : { ...project };
    },
    storage: machine.storage,
    secrets: machine.secrets,
    clock: {
      now: () => machine.clockNow(),
      advance: (duration) => machine.advance(duration),
      sleep: (duration) => moveDate(durationMs(duration))
    },
    fire: (name, payload) => machine.fire(name, payload),
    emitted: machine.emitted,
    asked: machine.asked,
    say: (text) => machine.say(text),
    languageServers: machine.languageServers,
    logs: machine.logs,
    profile: (id) => {
      const defined = machine.profiles.get(id);
      if (defined === undefined) {
        throw new Error(`No terminal profile ${id}. defineTerminalProfile says what there is`);
      }
      return {
        ...defined,
        available: async (project = {}) => await machine.worded(() => machine.core.askProfile(id, "available", machine.infoOf(project))) !== false,
        spawn: async (context = {}) => wire2(await machine.worded(() => machine.core.askProfile(id, "spawn", {
          project: machine.infoOf(context.project),
          cwd: context.cwd ?? machine.infoOf(context.project).folder
        })))
      };
    },
    launchSource: (id) => {
      const defined = machine.launchSources.get(id);
      if (defined === undefined) {
        throw new Error(`No launch source ${id}. defineLaunchSource says what there is`);
      }
      return {
        title: defined.title,
        get changes() {
          return defined.changes;
        },
        list: async (project = {}) => {
          const asked = machine.infoOf(project);
          const answered = machine.worded(() => machine.core.askLaunchSource(id, "list", asked), machine.language);
          try {
            return launchesListed(wire2(await answered), (reason) => {
              machine.logs.push(`${id} ${reason}`);
            });
          } finally {
            try {
              await machine.core.askLaunchSource(id, "watch", asked);
            } catch (e) {
              machine.logs.push(`The launch source ${id} did not watch ${asked.name}: ${errorText(e)}`);
            }
          }
        },
        stop: async (project = {}) => {
          await machine.core.askLaunchSource(id, "unwatch", machine.infoOf(project));
        }
      };
    },
    machineSource: (id) => {
      const title = machine.machineSources.get(id);
      if (title === undefined) {
        throw new Error(`No machine source ${id}. defineMachineSource says what there is`);
      }
      const list = async (project = {}) => candidatesListed(wire2(await machine.worded(() => machine.core.askMachineSource(id, "list", { project: machine.infoOf(project) }))), (reason) => {
        machine.logs.push(`${id} ${reason}`);
      });
      return {
        title,
        list,
        start: async (candidateId, options = {}) => {
          const project = machine.infoOf(options.project);
          const candidate = (await list(project)).find((listed) => listed.id === candidateId);
          if (candidate === undefined) {
            throw new Error(`${id} lists no place ${candidateId}`);
          }
          const run = machine.nextMachineStart;
          const reports = [];
          const abort = () => machine.core.abortMachineStart(run);
          machine.nextMachineStart += 1;
          machine.machineReports.set(run, reports);
          options.signal?.addEventListener("abort", abort);
          try {
            const asked = machine.worded(() => machine.core.askMachineSource(id, "start", { project, candidate, run }));
            if (options.signal?.aborted === true) {
              abort();
            }
            return { start: machineStartDescribed(wire2(await asked)), reports };
          } finally {
            machine.machineReports.delete(run);
            options.signal?.removeEventListener("abort", abort);
          }
        }
      };
    },
    reference: (id) => {
      const title = machine.references.get(id);
      if (title === undefined) {
        throw new Error(`No reference ${id}. defineReference says what there is`);
      }
      return {
        title,
        list: async (project = {}) => referenceItemsListed(wire2(await machine.worded(() => machine.core.askReference(id, "list", { project: machine.infoOf(project) }))), (reason) => {
          machine.logs.push(`${id} ${reason}`);
        }),
        read: async (item, project = {}) => composerTextRead(wire2(await machine.worded(() => machine.core.askReference(id, "read", { project: machine.infoOf(project), item }))))
      };
    },
    slashCommand: (name) => {
      const description = machine.slashCommands.get(name);
      if (description === undefined) {
        throw new Error(`No slash command ${name}. defineSlashCommand says what there is`);
      }
      return {
        description,
        run: async (args = "", project = {}) => composerTextRead(wire2(await machine.worded(() => machine.core.expandCommand(name, args, machine.infoOf(project)))))
      };
    },
    agentProvider: async (id) => {
      await machine.core.agentsDescribed();
      const described = machine.agentProviders.get(id);
      if (described === undefined) {
        throw new Error(`No agent provider ${id}. defineAgentProvider says what there is`);
      }
      return { kind: extensionAgentKind(machine.id, id) ?? "", ...described };
    },
    uiSource: (id) => {
      const described = machine.uiSources.get(id);
      if (described === undefined) {
        throw new Error(`No UI source ${id}. defineUiSource says what there is`);
      }
      return {
        name: uiSourceName(machine.id, id),
        ...described,
        read: async (args = {}, project = {}) => uiAnswerRead(await machine.worded(() => machine.core.readUiSource(id, wire2(args), machine.infoOf(project))))
      };
    },
    notificationChannel: (id) => {
      const title = machine.notificationChannels.get(id);
      if (title === undefined) {
        throw new Error(`No notification channel ${id}. defineNotificationChannel says what there is`);
      }
      return {
        title,
        deliver: async (notification = {}) => {
          const handed = {
            title: "Agent",
            body: "The agent needs your attention.",
            project: { id: machine.project.id },
            node: { id: "node-1" },
            reason: "needsYou",
            ...notification
          };
          try {
            await machine.worded(() => machine.core.deliverNotification(id, wire2(handed)));
            return true;
          } catch (e) {
            machine.logs.push(`${id} did not deliver a notification: ${e instanceof Error ? e.message : String(e)}`);
            return false;
          }
        }
      };
    },
    async dispose() {
      machine.stopping = true;
      await machine.core.dispose();
      machine.stopping = false;
    },
    setProjectSetting: (key, value, project = {}) => machine.choose(projectSettingKey(project.id ?? machine.project.id, key), value),
    setSetting: (key, value) => machine.choose(machineSettingKey(key), value),
    tool: (id) => ({
      run: (input = {}, context = {}) => machine.runTool(id, input, { caller: context.caller ?? { id: "agent-1" }, project: machine.infoOf(context.project) })
    }),
    async nodeContext(nodeType, given, node = {}) {
      const data = wire2(given);
      const read = {
        id: "node-1",
        title: nodeType,
        dataVersion: 1,
        version: nodeDataVersion(data),
        view: { id: machine.canvasInFrontOrNull() ?? "" },
        ...node,
        type: nodeType,
        data
      };
      return wire2(await machine.worded(() => machine.core.readNodeContext(read, { ...machine.project })));
    }
  };
  linkedServerOf.set(server, {
    machine: machine.machine,
    values: machine.storage,
    changed: (key) => machine.storageChanged(key),
    callFrom: ({ project, say }, method, args) => callAs(project === null || project.folder === null ? null : { ...project, folder: project.folder }, method, args, say),
    subscribe: (listener) => {
      machine.storageListeners.add(listener);
      return () => {
        machine.storageListeners.delete(listener);
      };
    }
  });
  return server;
}

// apps/server/src/extensions/test-client.ts
function assertLazy(surface, what) {
  assertShape(lazyComponentProblem(surface, what));
}
function assertFileExtensions(call, extensions) {
  const problem = fileExtensionsProblem(call, extensions);
  if (problem !== null) {
    throw new TypeError(problem);
  }
}
function settleToast(host, handle, end) {
  const toast = host.toastOf.get(handle);
  if (toast?.state === "busy") {
    Object.assign(toast, end);
  }
}
function busyToast(host, title) {
  const toast = { title: host.say(title), state: "busy", text: null, announced: false, reveal: false };
  const handle = {
    done: (text) => settleToast(host, handle, { state: "done", text: host.say(text) }),
    fail: (text) => settleToast(host, handle, { state: "failed", text: host.say(text) })
  };
  host.toasts.push(toast);
  host.toastOf.set(handle, toast);
  return handle;
}
function holdRender(host, target, format, call) {
  for (const permission of renderPermissions(target)) {
    host.permit(permission);
  }
  const kind = renderedKind(host, target);
  for (const permission of (kind === null ? null : renderKindPermissions(kind)) ?? []) {
    host.permit(permission);
  }
  for (const permission of kind === "canvas" ? renderMemberPermissions(renderedMemberKinds(host, target)) : []) {
    host.permit(permission);
  }
  const unavailable = renderUnavailable(kind, format);
  if (unavailable !== null) {
    throw new Refused("unavailable", call === "print" && kind !== null ? `A ${kind} cannot be printed` : unavailable);
  }
  const vectors = kind === "canvas" && format === "svg" ? renderVectorProblem(renderedMemberKinds(host, target)) : null;
  if (vectors !== null) {
    throw new Refused("unavailable", vectors);
  }
}
function renderedKind(host, target) {
  if ("nodes" in target) {
    const views = new Set;
    for (const { id } of target.nodes) {
      const node = host.nodes.get(id);
      if (node === undefined) {
        throw new Refused("not-found", `There is no node ${id} in this project`);
      }
      views.add(node.viewId);
    }
    if (views.size !== 1) {
      throw new Refused("unavailable", "The nodes are not all on one canvas");
    }
    return "canvas";
  }
  if ("node" in target) {
    const { id } = target.node;
    const node = host.nodes.get(id);
    if (node === undefined) {
      throw new Refused("not-found", `There is no node ${id} in this project`);
    }
    return node.kind;
  }
  if ("view" in target) {
    const { id } = target.view;
    const view = host.views.find((candidate) => candidate.id === id);
    if (view === undefined) {
      throw new Refused("not-found", `There is no view ${id} in this project`);
    }
    return view.kind;
  }
  return null;
}
function renderedMemberKinds(host, target) {
  if ("nodes" in target) {
    return target.nodes.flatMap(({ id }) => host.nodes.get(id)?.kind ?? []);
  }
  if ("view" in target) {
    const { id } = target.view;
    return [...host.nodes.values()].filter((node) => node.viewId === id && !node.hidden).map((node) => node.kind);
  }
  return [];
}
function useHost(host) {
  react().useSyncExternalStore((listener) => host.subscribe(listener), () => host.snapshot());
}
function useLatest(listener) {
  const latest = react().useRef(listener);
  react().useLayoutEffect(() => {
    latest.current = listener;
  }, [latest, listener]);
  return latest;
}
function overlaps(bounds, area) {
  return bounds.x < area.x + area.width && area.x < bounds.x + bounds.width && bounds.y < area.y + area.height && area.y < bounds.y + bounds.height;
}
function useSurfaceCanvas(host) {
  const module = react();
  const nodeId = module.useContext(nodeContextOf(module));
  return (nodeId === null ? undefined : host.nodes.get(nodeId)?.viewId) ?? host.activeViewId ?? "";
}
function removeTitle(count, word) {
  return count === 1 ? `Remove 1 ${word}?` : `Remove ${count} ${word}s?`;
}
function removeBody(count, name) {
  return count === 1 ? `${name} asks to remove it.` : `${name} asks to remove them.`;
}
function callTestServer(host, server, method, args) {
  const linked = linkedServerOf.get(server);
  return linked === undefined ? server.call(method, ...args) : linked.callFrom({ project: host.project, say: (text) => host.say(text) }, method, args);
}
async function serverCall(host, method, args) {
  const server = host.answers.server;
  if (server !== undefined && typeof server.call === "function" && "asked" in server) {
    const result = await callTestServer(host, server, method, args);
    host.calls.push({ method: `server ${method}`, args, result });
    if (!result.ok) {
      host.logs.push(`server ${method}: ${result.error.code}: ${result.error.message}`);
    }
    return result;
  }
  return host.settle(`server ${method}`, args, async () => {
    const { project } = host;
    const caller = project === null || project.folder === null ? null : { id: project.id, name: project.name, folder: project.folder };
    try {
      return wire(await callHandler(server ?? {}, method, wire(args), caller)) ?? null;
    } catch (e) {
      if (e instanceof Refused) {
        throw e;
      }
      const { code, message } = host.thrown(e);
      throw new Refused(code, message);
    }
  });
}
function serverClient(host, reading = () => host.serverAnswers.reader()) {
  return new Proxy({}, {
    get(_target, method) {
      if (typeof method !== "string") {
        return;
      }
      const keyOf = (args) => JSON.stringify([host.project?.id ?? null, method, args]);
      return Object.assign((...args) => serverCall(host, method, args), {
        use: (...args) => react().use(reading().read(keyOf(args), () => serverCall(host, method, args))),
        reload: (...args) => host.serverAnswers.reload(keyOf(args), () => serverCall(host, method, args))
      });
    }
  });
}
function settingFieldsOf(page) {
  return [...page.fields ?? [], ...(page.groups ?? []).flatMap((group) => group.fields), ...(page.tabs ?? []).flatMap(settingFieldsOf)];
}
function settingField2(host, of, key) {
  return host.definitions.flatMap(({ kind, definition }) => kind === of ? settingFieldsOf(definition) : []).find((field) => field.key === key);
}
function settingValue(host, of, key) {
  const field = settingField2(host, of, key);
  const [values, kept] = of === "projectSettings" ? [host.storage.machine, projectSettingKey(host.project?.id ?? "", key)] : field?.scope === "machine" ? [host.storage.machine, machineSettingKey(key)] : [host.settings, key];
  return Object.hasOwn(values, kept) ? values[kept] : field?.default;
}
function settingsSet(host) {
  const kept = Object.entries(host.storage.machine).flatMap(([key, value]) => {
    const field = machineSettingOf(key);
    return field === null ? [] : [[field, value]];
  });
  return { ...host.settings, ...Object.fromEntries(kept) };
}
function chooseSetting(host, of, key, value) {
  if (of === "projectSettings") {
    host.keep("machine", "", projectSettingKey(host.project?.id ?? "", key), value);
  } else if (settingField2(host, "settings", key)?.scope === "machine") {
    host.keep("machine", "", machineSettingKey(key), value);
  } else {
    host.settings[key] = value;
    host.changed();
  }
}
function assertFields(what, page) {
  const problem = settingFieldsProblem(settingFieldsOf(page));
  if (problem !== null) {
    throw new TypeError(`${what}: ${problem}`);
  }
}
function ask(answer, options, fallback) {
  if (typeof answer === "function") {
    return answer(options);
  }
  return answer === undefined ? fallback : answer;
}
function cancelledRun() {
  return { ok: false, error: { code: "cancelled", message: RUN_STOPPED } };
}
function iteratorOf(pieces) {
  return Symbol.asyncIterator in pieces ? pieces[Symbol.asyncIterator]() : pieces[Symbol.iterator]();
}
async function* streamAgent(host, assertHeld, prompt, { signal, ...options } = {}) {
  const asked = givenArgs([prompt, Object.keys(options).length === 0 ? undefined : options]);
  const refused = () => {
    try {
      host.permitCall("agents.stream");
      assertHeld();
      host.projectId();
      return false;
    } catch {
      return true;
    }
  };
  if (signal?.aborted === true && !refused()) {
    yield cancelledRun();
    return;
  }
  const stop = new AbortController;
  const stopRun = () => stop.abort(signal?.reason);
  const stopped = new Promise((resolve) => {
    stop.signal.addEventListener("abort", () => resolve("stopped"), { once: true });
  });
  const answer = host.answerTo("agents.stream");
  const close = (iterator) => {
    Promise.resolve(iterator.return?.()).catch(() => {
      return;
    });
  };
  let source = null;
  signal?.addEventListener("abort", stopRun);
  try {
    const starting = host.settle("agents.stream", asked, () => {
      assertHeld();
      host.projectId();
      if (typeof answer !== "function") {
        throw new Refused("unavailable", "Nothing answers agents.stream in this test. Give it under answers");
      }
      return answer(prompt, { ...wire(options), signal: stop.signal });
    });
    const pieces = await Promise.race([starting, stopped]);
    if (pieces === "stopped") {
      starting.then((late) => {
        if (late.ok) {
          close(iteratorOf(late.value));
        }
      }, () => {
        return;
      });
      yield cancelledRun();
      return;
    }
    if (!pieces.ok) {
      yield pieces;
      return;
    }
    source = iteratorOf(pieces.value);
    while (!stop.signal.aborted) {
      let next;
      try {
        next = await Promise.race([source.next(), stopped]);
      } catch (e) {
        yield host.failure("agents.stream", asked, e);
        return;
      }
      if (next === "stopped" || stop.signal.aborted) {
        break;
      }
      if (next.done === true) {
        return;
      }
      yield { ok: true, value: { text: String(next.value) } };
    }
    yield cancelledRun();
  } finally {
    signal?.removeEventListener("abort", stopRun);
    stop.abort();
    if (source !== null) {
      close(source);
    }
  }
}
function projectAreas(host, assertHeld = () => {
  return;
}) {
  const areas = extensionProjectCalls((call, args) => host.call(call, args, assertHeld));
  const settle = (what, args, run) => host.settle(what, args, () => {
    assertHeld();
    return run();
  });
  const whileHeld = (run) => (...args) => {
    try {
      assertHeld();
    } catch {
      return;
    }
    run(...args);
  };
  return {
    ...areas,
    files: {
      ...areas.files,
      watch: (path, listener) => settle("files.watch", [path], () => host.watchFiles(path, (paths) => host.runHeard("files.watch", () => listener({ paths })))),
      open(path, at) {
        assertShape(openAtProblem(at));
        return settle("files.open", at === undefined ? [path] : [path, at], () => {
          host.readableInProject(path);
          host.opened.push({ kind: "file", id: path, ...at === undefined ? {} : { params: at } });
        });
      }
    },
    git: {
      ...areas.git,
      openDiff(path, options) {
        assertShape(openDiffProblem(path, options));
        return settle("git.openDiff", options === undefined ? [path] : [path, options], () => {
          heldContents(host, [path], options);
          host.opened.push({ kind: "diff", id: path, ...options === undefined ? {} : { params: options } });
        });
      }
    },
    artifacts: {
      ...areas.artifacts,
      open: (artifact, options) => settle("artifacts.open", options === undefined ? [artifact] : [artifact, options], async () => {
        assertOptions("artifacts.open", options, OPEN_ARTIFACT_OPTIONS);
        host.projectId();
        const list = host.answerTo("artifacts.list");
        const known = (await list?.())?.find((each) => each.id === artifact.id);
        if (list !== undefined && known === undefined) {
          throw new Refused("not-found", `There is no artifact ${artifact.id} in Output`);
        }
        const version = options?.version;
        if (version !== undefined && known !== undefined && known.versions === 1 && known.latest.id !== version.id) {
          throw new Refused("not-found", `There is no version ${version.id} of that artifact`);
        }
        host.opened.push({
          kind: "artifact",
          id: artifact.id,
          ...options?.version === undefined ? {} : { params: { version: options.version } }
        });
      })
    },
    views: {
      ...areas.views,
      remove: (view) => settle("views.remove", [view], () => {
        host.projectId();
        const { id, name } = host.viewNamed(view);
        const title = name === "" ? "Remove this separator?" : `Remove \u201C${name}\u201D?`;
        const body = `${host.name} asks to remove it. What runs in it stops.`;
        if (!host.ask("confirm", title, ask(host.answers.confirm, { title, body }, true), body)) {
          return false;
        }
        host.removeView(id);
        return true;
      }),
      open: whileHeld((view) => host.openView(view.id)),
      focus: whileHeld((view) => void host.focused.push(view.id))
    },
    agents: {
      ...areas.agents,
      stream(prompt, options) {
        assertOptions("agents.stream", options, STREAM_OPTIONS);
        return streamAgent(host, assertHeld, prompt, options);
      },
      onShow: (listener) => host.listen("agents.onShow", (chat) => host.runHeard("agents.onShow", () => listener(chat)))
    },
    canvas: {
      ...areas.canvas,
      remove: (items) => settle("canvas.remove", [items], () => {
        const ids = host.inFront(items.map((item) => item.id));
        if (ids.length === 0) {
          throw new Refused("not-found", "None of these is on the canvas in front");
        }
        const title = removeTitle(ids.length, ids.some((id) => host.texts.has(id)) ? "item" : "node");
        const body = removeBody(ids.length, host.name);
        if (!host.ask("confirm", title, ask(host.answers.confirm, { title, body }, true), body)) {
          return false;
        }
        host.remove(ids);
        return true;
      }),
      select: whileHeld((nodes) => host.select(nodes.map((node) => node.id))),
      reveal: whileHeld((target) => {
        const canvas = host.nodes.get(target.id)?.viewId;
        if (canvas !== undefined) {
          host.openView(canvas);
        }
        host.revealed.push(target.id);
      })
    }
  };
}
function nodeDataSetter(host, nodeId, drawn) {
  let known = nodeDataVersion(drawn);
  return (next) => {
    const node = host.nodes.get(nodeId);
    if (node === undefined || typeof next !== "function" && nodeDataVersion(node.data) !== known) {
      return false;
    }
    const data = wire(typeof next === "function" ? next(node.data) : next);
    host.changeNode(nodeId, { data });
    known = nodeDataVersion(data);
    return true;
  };
}
function clientApi(host) {
  const fullId = (id) => `${host.id}/${id}`;
  const project = projectAreas(host);
  const entry = (definition, { title, ...details }) => {
    const slots = details.slots ?? {};
    const refused = proposedSlotRefusal(host.manifest, slots, host.proposedAllowed);
    if (refused !== null) {
      throw new Error(refused);
    }
    const added = { ...details, title: "", slots };
    host.speak(() => title, (said) => {
      added.title = said;
    });
    host.addEntry(definition, added);
  };
  const mayProvide = (define, provided) => {
    const permission = extensionPointOf("client", define)?.point.permission;
    if (permission !== undefined && !host.permissions.has(permission)) {
      throw new Error(missingPermissionMessage(host.name, permission));
    }
    const refused = extensionPointRefusal(host.manifest, "client", define, provided, host.proposedAllowed);
    if (refused !== null) {
      throw new Error(refused);
    }
  };
  const useServerEvent = (name, listener) => {
    const latest = useLatest(listener);
    react().useEffect(() => host.listen(`server:${name}`, (payload) => host.runHeard(`useServerEvent ${name}`, () => latest.current(payload))), [name, latest]);
  };
  const onServerEvent = (name, listener) => host.listen(`server:${name}`, (payload) => host.runHeard(`onServerEvent ${name}`, () => listener(payload)));
  const actionHandle = (id) => ({
    actionId: id,
    run: async (context) => {
      const found = host.entries.find((each) => each.id === id);
      if (found !== undefined) {
        await host.runEntry(found, found.title, { ...host.baseContext(), ...context }, "code");
      }
    },
    useRunning: () => {
      useHost(host);
      return host.runs.some((run) => run.actionId === id);
    }
  });
  const api = {
    definePanel(panel) {
      assertLazy(panel, `definePanel ${panel.id}`);
      host.record("panel", panel);
      host.panels[panel.id] = { title: "", badge: null, open: false, params: undefined };
      let title = panel.title;
      const state = () => host.panels[panel.id];
      host.speak(() => title, (said) => {
        state().title = said;
      });
      return {
        open: (params) => {
          for (const other of Object.values(host.panels)) {
            other.open = false;
          }
          Object.assign(state(), { open: true, params });
          host.opened.push({ kind: "panel", id: panel.id, params });
          host.changed();
        },
        close: () => {
          state().open = false;
          host.changed();
        },
        setBadge: (text) => {
          state().badge = text;
          host.changed();
        },
        setTitle: (next) => {
          title = next;
          state().title = host.say(next);
          host.changed();
        }
      };
    },
    defineSidebarCard(card) {
      assertLazy(card, `defineSidebarCard ${card.id}`);
      host.record("sidebarCard", card);
    },
    defineView(view) {
      assertLazy(view, `defineView ${view.id}`);
      host.record("view", view);
      return {
        open: (params) => {
          const { id } = host.addView("unknown", host.say(view.title));
          host.opened.push({ kind: "view", id: view.id, params });
          host.openView(id);
        }
      };
    },
    defineNode(node) {
      assertLazy(node, `defineNode ${node.id}`);
      host.record("node", node);
      entry(node, {
        id: fullId(`node/${node.id}`),
        kind: "action",
        title: node.title,
        ...node.icon === undefined ? {} : { icon: node.icon },
        slots: node.addFrom ?? { canvasMenu: true, commandPalette: true },
        run: (context) => {
          host.addNode("extension", { viewId: host.canvasInFront(), at: context.at ?? { x: 0, y: 0 } }, {
            title: host.say(node.title),
            extension: { id: host.id, type: node.id },
            data: wire(startingData(node.initialData)),
            ...node.dataVersion === undefined ? {} : { dataVersion: node.dataVersion }
          }, node.size ?? NEW_NODE);
        }
      });
    },
    defineCanvasOverlay(overlay) {
      assertLazy(overlay, `defineCanvasOverlay ${overlay.id}`);
      if (overlay.space !== undefined && overlay.space !== "screen" && overlay.space !== "canvas" && overlay.space !== "node") {
        throw new TypeError(`defineCanvasOverlay ${overlay.id}: space is screen, canvas or node`);
      }
      host.record("canvasOverlay", overlay);
    },
    defineFileViewer(viewer) {
      assertLazy(viewer, `defineFileViewer ${viewer.id}`);
      assertFileExtensions(`defineFileViewer ${viewer.id}`, viewer.extensions);
      host.record("fileViewer", viewer);
    },
    defineMarkdownBlock(block) {
      assertLazy(block, `defineMarkdownBlock ${block.language}`);
      host.record("markdownBlock", block);
    },
    defineOverlay(overlay) {
      assertLazy(overlay, `defineOverlay ${overlay.id}`);
      host.record("overlay", overlay);
      return {
        open: async (params) => {
          host.opened.push({ kind: "overlay", id: overlay.id, params });
          const answer = host.answers.overlays?.[overlay.id];
          return answer === undefined ? null : await answer(params) ?? null;
        },
        close: () => {
          return;
        }
      };
    },
    defineToolResult(result) {
      assertLazy(result, `defineToolResult ${result.id}`);
      host.record("toolResult", result);
    },
    definePaletteSource: (source) => host.record("paletteSource", source),
    defineDiffViewer(viewer) {
      assertLazy(viewer, `defineDiffViewer ${viewer.id}`);
      assertFileExtensions(`defineDiffViewer ${viewer.id}`, viewer.extensions);
      host.record("diffViewer", viewer);
    },
    defineLanguage(language) {
      mayProvide("defineLanguage", language.id);
      const problem = languageProblem(language);
      if (problem !== null) {
        throw new TypeError(problem);
      }
      host.record("language", language);
    },
    defineEditorDecoration(decoration) {
      mayProvide("defineEditorDecoration", decoration.id);
      host.record("editorDecoration", decoration);
      return {
        refresh: () => {
          for (const ask of [...host.editors]) {
            ask();
          }
        }
      };
    },
    defineFileIcon(icon) {
      assertFileExtensions("defineFileIcon", icon.extensions);
      host.record("fileIcon", icon);
    },
    defineVoiceAction: (action) => host.record("voiceAction", action),
    defineTemplate(template) {
      host.record("template", template);
      entry(template, {
        id: fullId(`template/${template.id}`),
        kind: "action",
        title: template.title,
        ...template.icon === undefined ? {} : { icon: template.icon },
        slots: { canvasMenu: true },
        run: template.create
      });
    },
    defineCommand: (command) => host.record("command", command),
    defineExtensionSettings(settings) {
      if (settings.tabs !== undefined) {
        const problem = settingsTabsProblem(settings.tabs);
        if (problem !== null) {
          throw new TypeError(`defineExtensionSettings ${host.id}: ${problem}`);
        }
        for (const tab of settings.tabs) {
          if ("component" in tab) {
            assertLazy(tab, `defineExtensionSettings ${host.id}, tab ${tab.id}`);
          }
        }
      } else if (settings.fields === undefined && settings.groups === undefined) {
        assertLazy(settings, `defineExtensionSettings ${host.id}`);
      }
      assertFields(`defineExtensionSettings ${host.id}`, settings);
      const { section } = settings;
      if (section !== undefined && section.group !== "workspace" && section.group !== "ai") {
        throw new TypeError(`defineExtensionSettings ${host.id}: a section stands in the group workspace or ai`);
      }
      if (section !== undefined) {
        host.logs.push("defineExtensionSettings: a section of its own in the settings is for the extensions Ruimte ships; this page stays under Extensions");
      }
      host.record("settings", settings);
    },
    defineProjectSettings(settings) {
      mayProvide("defineProjectSettings", settings.id);
      assertFields(`defineProjectSettings ${settings.id}`, settings);
      host.record("projectSettings", settings);
    },
    defineAction(action) {
      const problem = action.shortcut === undefined ? null : shortcutProblem(action.shortcut);
      if (problem !== null) {
        throw new Error(problem);
      }
      host.record("action", action);
      entry(action, {
        id: fullId(action.id),
        kind: "action",
        title: action.title,
        ...action.icon === undefined ? {} : { icon: action.icon },
        slots: action.slots ?? {},
        run: action.run
      });
      return actionHandle(fullId(action.id));
    },
    defineMenu(menu) {
      host.record("menu", menu);
      entry(menu, {
        id: fullId(menu.id),
        kind: "menu",
        title: menu.title,
        ...menu.icon === undefined ? {} : { icon: menu.icon },
        slots: menu.slots,
        items: menu.items
      });
    },
    defineWidget(widget) {
      assertLazy(widget, `defineWidget ${widget.id}`);
      host.record("widget", widget);
      entry(widget, { id: fullId(widget.id), kind: "widget", title: widget.id, slots: widget.slots });
    },
    useServer: (options = {}) => {
      useHost(host);
      const reloadOn = (options.reloadOn ?? []).join(`
`);
      react().useEffect(() => {
        const stops = (reloadOn === "" ? [] : reloadOn.split(`
`)).map((name) => host.listen(`server:${name}`, () => host.serverAnswers.drop()));
        return () => {
          for (const stop of stops) {
            stop();
          }
        };
      }, [reloadOn]);
      const [reads] = react().useState(() => {
        let reader = host.serverAnswers.reader();
        return { methods: serverClient(host, () => reader), draw: () => reader = host.serverAnswers.reader() };
      });
      const reader = reads.draw();
      react().useEffect(() => reader.hold(), [reader]);
      return reads.methods;
    },
    getServer: () => serverClient(host),
    useServerEvent,
    serverEvents: () => ({ useEvent: useServerEvent, on: onServerEvent }),
    onDispose(listener) {
      host.disposers.push(listener);
    },
    onServerEvent,
    useUsageLimits() {
      host.hookPermission("useUsageLimits");
      const limits = host.answerTo("usage.limits");
      return Array.isArray(limits) ? limits : [];
    },
    useNodeData() {
      const module = react();
      const nodeId = module.useContext(nodeContextOf(module));
      useHost(host);
      if (nodeId === null) {
        throw new Error("useNodeData only works in a node");
      }
      const data = host.nodes.get(nodeId)?.data;
      return [data, nodeDataSetter(host, nodeId, data)];
    },
    useStorage(key, initial, scope) {
      if (!Object.hasOwn(host.storage, scope)) {
        throw new TypeError(`useStorage ${key}: scope is computer, project or machine`);
      }
      assertStorageKey("useStorage", key);
      useHost(host);
      const projectId = host.project?.id ?? "";
      const read = () => {
        const value = host.drawnValue(scope, projectId, key);
        return value === undefined ? initial : value;
      };
      return [
        read(),
        (next) => {
          host.writeShown({ scope, projectId, key, value: typeof next === "function" ? next(read()) : next });
        }
      ];
    },
    useProject: () => {
      useHost(host);
      return host.baseContext().project;
    },
    currentProject: () => host.project === null ? null : { ...host.project },
    inProject: ({ id }) => projectAreas(host, () => host.assertInFront(id)),
    useActiveView: () => {
      useHost(host);
      return host.activeViewId === null ? null : { id: host.activeViewId };
    },
    useViews: () => {
      useHost(host);
      return host.views.map((view) => ({ ...view }));
    },
    useSelection: () => {
      useHost(host);
      return host.selection.map((id) => host.info(id));
    },
    useEditorSelection() {
      host.hookPermission("useEditorSelection");
      useHost(host);
      return host.selectionInFront();
    },
    useSetting(key) {
      useHost(host);
      return settingValue(host, "settings", key);
    },
    useProjectSetting(key) {
      useHost(host);
      return settingValue(host, "projectSettings", key);
    },
    useMachine: () => ({ id: host.machineId }),
    useTheme: () => ({ side: host.theme }),
    useChat({ id: chatId }) {
      host.hookPermission("useChat");
      useHost(host);
      const chat = host.chats.get(chatId);
      if (chat === undefined) {
        return null;
      }
      const agent = host.nodeAgent(chatId);
      const summary = {
        id: chatId,
        provider: agent?.provider ?? chat.provider,
        status: agent?.status ?? chat.status,
        model: null,
        cwd: agent?.cwd ?? host.project?.folder ?? ""
      };
      return extensionChatFor(summary, host.permissions.has("agents.status"));
    },
    Chat({ chat: { id } }) {
      host.hookPermission("Chat");
      useHost(host);
      const chat = host.chats.get(id);
      return react().createElement("section", { "aria-label": chat?.title ?? id }, chat === undefined ? `No chat ${id}` : chat.text);
    },
    FileDocument({ path }) {
      host.hookPermission("FileDocument");
      const module = react();
      const [read, setRead] = module.useState(null);
      module.useEffect(() => {
        let live = true;
        const settle = (text) => live && setRead({ text });
        Promise.resolve().then(() => runTestCall(host, "files.readText", [path])).then(settle, (e) => settle(e instanceof Error ? e.message : String(e)));
        return () => {
          live = false;
        };
      }, [path]);
      return module.createElement("article", { "aria-label": path, ...read === null ? { "data-render-pending": `the file ${path}` } : {} }, read?.text ?? "");
    },
    Markdown: ({ text }) => react().createElement("div", { "data-markdown": "" }, text),
    useNode: ({ id }) => {
      useHost(host);
      const canvas = useSurfaceCanvas(host);
      return host.nodes.get(id)?.viewId === canvas ? host.info(id) : host.unknownNode(id, canvas);
    },
    useNodes: (filter) => {
      useHost(host);
      const nodes = host.nodesInFront();
      return filter === undefined ? nodes : nodes.filter(filter);
    },
    useLocale() {
      useHost(host);
      const { words } = host;
      return {
        language: host.language,
        get format() {
          const format = formatModule();
          format.setFormatSource({ language: () => host.language, region: () => format.FORMAT_LANGUAGE, subscribe: () => () => {
            return;
          } });
          return format;
        },
        t: (key, values) => extensionWord(words, host.language, key, values)
      };
    },
    useEvent(name, listener) {
      const latest = useLatest(listener);
      react().useEffect(() => host.follow("useEvent", name, (event) => latest.current(event)), [name, latest]);
    },
    onEvent: (name, listener) => host.follow("onEvent", name, listener),
    useAgents() {
      host.hookPermission("useAgents");
      useHost(host);
      return host.agents();
    },
    useAgent(target) {
      host.hookPermission("useAgent");
      useHost(host);
      return host.agentOf(target.id, useSurfaceCanvas(host));
    },
    useSubagents(chat) {
      host.hookPermission("useSubagents");
      useHost(host);
      return host.subagentsOf(chat.id, useSurfaceCanvas(host));
    },
    useProviders() {
      useHost(host);
      return host.providers.map((provider) => ({ ...provider }));
    },
    storage: { computer: store(host, "computer"), machine: store(host, "machine"), project: store(host, "project") },
    useCanvasView(select) {
      useHost(host);
      return select(host.canvasView);
    },
    useInView(node) {
      useHost(host);
      const canvas = useSurfaceCanvas(host);
      const found = host.nodes.get(node.id);
      return found !== undefined && found.viewId === canvas && overlaps(found.bounds, host.canvasView.visible);
    },
    nodeColorValue(color) {
      const value = NODE_ACCENT_COLORS[color];
      if (value === undefined) {
        throw new TypeError(`nodeColorValue: ${String(color)} is no accent of Ruimte`);
      }
      return value;
    },
    ExtensionError,
    unwrap: unwrapExtensionResult,
    host: {
      async busy(work, run) {
        const tracked = { actionId: null, nodeIds: (work.nodes ?? []).map((node) => node.id) };
        const toast = work.toast === true ? busyToast(host, work.title) : null;
        host.runs.push(tracked);
        host.changed();
        try {
          const { signal } = new AbortController;
          return await (toast === null ? run(signal) : run(signal, toast));
        } finally {
          if (toast !== null) {
            settleToast(host, toast, { state: "closed" });
          }
          host.runs.splice(host.runs.indexOf(tracked), 1);
          host.changed();
        }
      },
      notify(text, options) {
        host.notifications.push({
          text: host.say(text),
          tone: options?.tone ?? "neutral",
          ...options?.action === undefined ? {} : { action: host.say(options.action.title) }
        });
      },
      pickFolder: (initial) => host.settle("host.pickFolder", [initial], () => {
        if (host.answers.pickFolder === undefined) {
          throw new Refused("unavailable", "Picking a folder needs the desktop app");
        }
        return host.ask("folder", initial ?? "", host.answers.pickFolder);
      }),
      saveFile: (file) => {
        assertShape(saveFileProblem(file, (toast) => host.toastOf.has(toast)));
        return host.settle("host.saveFile", [file], () => {
          if (file.bytes.length > EXTENSION_FILE_MAX_BYTES) {
            throw new Refused("limit", fileTooLargeMessage(file.name));
          }
          const answer = host.answers.saveFile;
          if (answer === undefined) {
            throw new Refused("unavailable", "Saving a file needs the desktop app");
          }
          const bytes = file.bytes.slice();
          const path = host.ask("save", file.name, typeof answer === "function" ? answer({ name: file.name, mime: file.mime, size: bytes.length }) : answer);
          if (path !== null) {
            host.saved.push({ name: file.name, mime: file.mime, bytes, path });
            if (file.announce !== undefined) {
              const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
              settleToast(host, file.announce, { state: "done", text: `Saved ${name}`, announced: true, reveal: true });
            }
          }
          return path;
        });
      },
      pickFile: (options) => {
        assertShape(pickFileProblem(options));
        const extensions = [...options?.extensions ?? []];
        return host.settle("host.pickFile", options === undefined ? [] : [options], () => {
          const answer = host.answers.pickFile;
          if (answer === undefined) {
            throw new Refused("unavailable", "Picking a file needs the desktop app");
          }
          const picked = typeof answer === "function" ? answer({ extensions }) : answer;
          host.ask("file", extensions.join(", "), picked === null ? null : picked.name);
          if (picked === null) {
            return null;
          }
          if (picked.bytes.length > EXTENSION_FILE_MAX_BYTES) {
            throw new Refused("limit", fileTooLargeMessage(picked.name));
          }
          return { name: picked.name, bytes: picked.bytes.slice(), ...picked.path === undefined ? {} : { path: picked.path } };
        });
      },
      render(target, options) {
        assertShape(renderProblem(target, options));
        return host.settle("host.render", [target, options], async () => {
          holdRender(host, target, options.format, "render");
          const answer = host.answers.render;
          if (answer === undefined) {
            throw options.format === "html" ? new Refused("unavailable", "The test host draws no HTML document: answer render under answers") : new Refused("unavailable", `Rendering to ${options.format.toUpperCase()} needs the desktop app`);
          }
          if ("file" in target) {
            host.inProject(target.file);
          }
          const bytes = await untilAborted(options.signal, async () => answer(target, options));
          if (!isUint8Array(bytes)) {
            throw new Refused("failed", "render under answers has to give a Uint8Array");
          }
          if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
            throw new Refused("limit", fileTooLargeMessage("The document"));
          }
          return new Uint8Array(bytes);
        });
      },
      print(target, options) {
        assertShape(printProblem(target, options));
        return host.settle("host.print", options === undefined ? [target] : [target, options], async () => {
          holdRender(host, target, "pdf", "print");
          const answer = host.answers.print;
          if (answer === undefined) {
            throw new Refused("unavailable", "Printing needs the desktop app");
          }
          if ("file" in target) {
            host.inProject(target.file);
          }
          return await answer(target, options ?? {}) !== false;
        });
      },
      openSettings() {
        host.opened.push({ kind: "settings" });
      },
      confirm: async (options) => {
        const title = host.say(options.title);
        const body = host.say(options.body);
        return host.ask("confirm", title, ask(host.answers.confirm, { ...options, title, body }, true), body);
      },
      prompt: async (options) => {
        const title = host.say(options.title);
        const placeholder = options.placeholder === undefined ? {} : { placeholder: host.say(options.placeholder) };
        return host.ask("prompt", title, ask(host.answers.prompt, { ...options, title, ...placeholder }, null));
      },
      async pick(options) {
        const title = host.say(options.title);
        const items = [...options.items];
        const labels = items.map((item) => host.say(options.label(item)));
        const answer = ask(host.answers.pick, { title, labels }, null);
        const at = typeof answer === "string" ? labels.indexOf(answer) : answer ?? -1;
        host.ask("pick", title, labels[at] ?? null);
        return items[at] ?? null;
      },
      openUrl(url) {
        host.opened.push({ kind: "url", id: url });
      },
      copy: (given) => {
        if (typeof given !== "string") {
          assertShape(copyContentProblem(given));
        }
        return host.settle("host.copy", [given], async () => {
          if (typeof given === "string") {
            await host.answers.copy?.(given);
            host.copied.push(given);
            return;
          }
          const refusal = copyContentRefusal(given);
          if (refusal !== null) {
            throw new Refused(refusal.code, refusal.message);
          }
          const entry = {
            ...given.text === undefined ? {} : { text: given.text },
            ...given.html === undefined ? {} : { html: given.html },
            ...given.png === undefined ? {} : { png: given.png.slice() }
          };
          await host.answers.copy?.({ ...entry, ...entry.png === undefined ? {} : { png: entry.png.slice() } });
          host.clipboard.push(entry);
        });
      }
    },
    ...project
  };
  return withKnownOptions("client", api);
}
function store(host, scope) {
  const path = `storage.${scope}`;
  const projectId = () => scope === "project" ? host.projectId() : "";
  return {
    get: async (key) => {
      assertStorageKey(`${path}.get`, key);
      return host.settle(`${path}.get`, [key], () => {
        const kept = host.valuesIn(scope, projectId());
        return Object.hasOwn(kept, key) ? kept[key] : undefined;
      });
    },
    set: async (key, value) => {
      assertStorageKey(`${path}.set`, key);
      return host.settle(`${path}.set`, [key, value], () => host.keep(scope, projectId(), key, value));
    },
    delete: async (key) => {
      assertStorageKey(`${path}.delete`, key);
      return host.settle(`${path}.delete`, [key], () => host.keep(scope, projectId(), key, undefined));
    },
    keys: async () => host.settle(`${path}.keys`, [], () => extensionKeysIn(Object.keys(host.valuesIn(scope, projectId())), null)),
    watch(key, listener) {
      assertStorageKey(`${path}.watch`, key);
      let text = JSON.stringify(host.storage[scope][key] ?? null);
      return host.subscribe(() => {
        const next = JSON.stringify(host.storage[scope][key] ?? null);
        if (next !== text) {
          text = next;
          host.runHeard(`${path}.watch`, listener);
        }
      });
    }
  };
}

// packages/contracts/src/extension-answers.ts
var LEFT_MS = 1000;
var AWAITED_MS = 60000;
var UNREAD_KEPT = 50;

class KeptAnswers {
  kept = new Map;
  changed;
  now;
  constructor(changed, now = Date.now) {
    this.changed = changed;
    this.now = now;
  }
  reader() {
    const read = new Set;
    const held = new Set;
    let onScreen = false;
    const hold = (key) => {
      const kept = this.kept.get(key);
      if (kept !== undefined && !held.has(kept)) {
        held.add(kept);
        kept.readers += 1;
      }
    };
    return {
      read: (key, ask) => {
        const answer = this.read(key, ask);
        read.add(key);
        if (onScreen) {
          hold(key);
        }
        return answer;
      },
      hold: () => {
        onScreen = true;
        read.forEach(hold);
        return () => {
          onScreen = false;
          for (const kept of held) {
            kept.readers -= 1;
            kept.readUntil = this.now() + LEFT_MS;
          }
          held.clear();
        };
      }
    };
  }
  read(key, ask) {
    const kept = this.kept.get(key) ?? { answer: null, settled: false, stale: true, asking: null, readers: 0, readUntil: 0 };
    this.kept.delete(key);
    this.kept.set(key, kept);
    this.forget();
    if (kept.settled && kept.asking === null && this.isUnread(kept)) {
      kept.stale = true;
    }
    if (kept.answer !== null && !kept.stale) {
      return kept.answer;
    }
    const asking = ask();
    this.settle(kept, asking);
    return kept.answer ?? asking;
  }
  async reload(key, ask) {
    const kept = this.kept.get(key);
    if (kept !== undefined) {
      await this.settle(kept, ask());
    }
  }
  drop() {
    if (this.kept.size === 0) {
      return;
    }
    for (const kept of this.kept.values()) {
      kept.stale = true;
    }
    this.changed();
  }
  isAsking() {
    return [...this.kept.values()].some((kept) => kept.asking !== null);
  }
  isUnread(kept) {
    return kept.readers === 0 && this.now() > kept.readUntil;
  }
  forget() {
    const unread = [...this.kept].filter(([, kept]) => kept.settled && kept.asking === null && this.isUnread(kept));
    for (const [key] of unread.slice(0, -UNREAD_KEPT)) {
      this.kept.delete(key);
    }
  }
  async settle(kept, asking) {
    kept.stale = false;
    kept.asking = asking;
    if (!kept.settled) {
      kept.answer = asking;
    }
    try {
      const value = await asking;
      Object.assign(asking, { status: "fulfilled", value });
    } catch (reason) {
      Object.assign(asking, { status: "rejected", reason });
    }
    if (kept.asking !== asking) {
      return;
    }
    const replaces = kept.answer !== asking;
    kept.answer = asking;
    kept.settled = true;
    kept.asking = null;
    kept.readUntil = this.now() + AWAITED_MS;
    if (replaces) {
      this.changed();
    }
  }
}

// apps/server/src/extensions/test-host.ts
var NODE_PLACES = ["node", "nodes", "from", "to"];
function wordsIn(folder, language) {
  const read = (name) => projectJson(folder, `locales/${name}.json`) ?? {};
  return wordsOver(read("en"), read(language));
}

class TestHost extends TestProject {
  folder;
  answers;
  tellsAgent = true;
  language;
  theme;
  machineId;
  viewAgents = new Map;
  providers;
  focused = [];
  editors = new Set;
  canvasView;
  revealed = [];
  definitions = [];
  entries = [];
  entryOf = new WeakMap;
  notifications = [];
  toasts = [];
  toastOf = new WeakMap;
  dialogs = [];
  opened = [];
  panels = {};
  copied = [];
  clipboard = [];
  saved = [];
  calls = [];
  storage;
  settings;
  fileWatches = new Set;
  words;
  spoken = [];
  serverAnswers = new KeptAnswers(() => this.redraw());
  disposers = [];
  runs = [];
  storageFailure = null;
  untaken = null;
  activeViewId;
  selection;
  openEditors = [];
  projectStorage = new Map;
  toServer;
  listeners = new Map;
  changes = new Set;
  version = 0;
  constructor(options, folder) {
    const server = options.answers?.server === undefined ? undefined : linkedServerOf.get(options.answers.server);
    super(options, folder, { id: "test-project", name: "Test", folder: "/test/project", view: "test-view" }, server?.machine);
    this.folder = folder;
    this.answers = options.answers ?? {};
    this.language = options.language ?? "en";
    setComponentLanguage(this.language);
    this.theme = options.theme ?? "dark";
    this.machineId = options.machine?.id ?? "local";
    this.activeViewId = this.views[0]?.id ?? null;
    this.providers = (options.providers ?? [{ id: "claude", name: "Claude" }]).map((provider) => ({ ...provider }));
    this.canvasView = {
      visible: { x: 0, y: 0, width: 1280, height: 800, ...options.canvas?.visible },
      zoom: options.canvas?.zoom ?? 1,
      gesture: options.canvas?.gesture ?? "none"
    };
    this.projectStorage.set(this.project?.id ?? "", wire(options.storage?.project ?? {}));
    const ofProject = () => this.valuesIn("project", this.project?.id ?? "");
    this.storage = {
      computer: wire(options.storage?.computer ?? {}),
      get project() {
        return ofProject();
      },
      machine: server === undefined ? wire(options.storage?.machine ?? {}) : Object.assign(server.values, wire(options.storage?.machine ?? {}))
    };
    this.toServer = server === undefined ? () => {
      return;
    } : (key) => server.changed(key);
    server?.subscribe(() => this.redraw());
    this.settings = { ...options.settings };
    this.words = wordsIn(folder, this.language);
    this.selection = [...options.selection ?? []];
  }
  valuesIn(scope, projectId) {
    if (scope !== "project") {
      return this.storage[scope];
    }
    const kept = this.projectStorage.get(projectId) ?? {};
    this.projectStorage.set(projectId, kept);
    return kept;
  }
  keep(scope, projectId, key, value) {
    if (this.storageFailure !== null) {
      const { storageFailure: failed } = this;
      throw failed instanceof Refused ? failed : new Refused("failed", failed.message);
    }
    const values = this.valuesIn(scope, projectId);
    if (value === undefined) {
      delete values[key];
    } else {
      const problem = scope === "computer" ? null : storedValueProblem(value);
      if (problem !== null) {
        throw new Refused("limit", problem);
      }
      values[key] = wire(value);
    }
    if (scope === "machine") {
      this.toServer(key);
    }
    this.changed();
  }
  drawnValue(scope, projectId, key) {
    const last = this.untaken?.findLast((write) => write.scope === scope && write.projectId === projectId && write.key === key);
    if (last !== undefined) {
      return last.value;
    }
    const values = this.valuesIn(scope, projectId);
    return Object.hasOwn(values, key) ? values[key] : undefined;
  }
  writeShown(write) {
    if (this.untaken !== null && write.scope !== "computer") {
      this.untaken.push(write);
      this.changed();
      return;
    }
    const { scope, projectId, key, value } = write;
    try {
      this.keep(scope, projectId, key, value);
    } catch (e) {
      if (!(e instanceof Refused)) {
        throw e;
      }
      this.logs.push(`useStorage: storage ${key}: ${e.message}`);
      this.notifications.push({ text: `${this.name} could not save its data`, detail: `storage ${key}: ${e.message}`, tone: "error" });
    }
  }
  holdStorage() {
    const held = [];
    this.untaken = held;
    return () => {
      if (this.untaken !== held) {
        return;
      }
      this.untaken = null;
      for (const write of held) {
        this.writeShown(write);
      }
      this.changed();
    };
  }
  watchFiles(path, changed) {
    const stop = super.watchFiles(path, changed);
    this.fileWatches.add(stop);
    return () => {
      this.fileWatches.delete(stop);
      stop();
    };
  }
  openProject(given) {
    const before = this.project;
    if (given === null && before === null || given !== null && (given.id ?? this.defaults.id) === before?.id) {
      return;
    }
    for (const stop of this.fileWatches) {
      stop();
    }
    this.fileWatches.clear();
    this.swapProject(given);
    this.openEditors = [];
    this.activeViewId = this.views[0]?.id ?? null;
    this.select([]);
    this.changed();
    if (before !== null) {
      this.deliver("project.closed", { project: { id: before.id } });
    }
    if (this.project !== null) {
      this.deliver("project.opened", { project: { ...this.project } });
    }
  }
  viewAgent(id) {
    return this.viewAgents.get(id)?.agent;
  }
  addChatView(title, provider, hidden = false) {
    const view = super.addChatView(title, provider, hidden);
    if (!hidden) {
      this.viewAgents.set(view.id, { agent: { provider, status: "running" } });
    }
    return view;
  }
  say(text) {
    return extensionText(this.words, this.language, text, (key) => {
      const line = `locales: there is no word ${key}`;
      if (!this.logs.includes(line)) {
        this.logs.push(line);
      }
    });
  }
  thrown(e) {
    const { code, text } = thrownFailure(e);
    return { code, message: this.say(text) };
  }
  speak(text, write) {
    const again = () => write(this.say(text()));
    this.spoken.push(again);
    again();
  }
  setLanguage(language) {
    this.language = language;
    setComponentLanguage(language);
    this.words = wordsIn(this.folder, language);
    for (const again of this.spoken) {
      again();
    }
    this.changed();
  }
  subscribe(listener) {
    this.changes.add(listener);
    return () => {
      this.changes.delete(listener);
    };
  }
  snapshot() {
    return this.version;
  }
  redraw() {
    this.version += 1;
    for (const listener of [...this.changes]) {
      listener();
    }
  }
  runHeard(what, listener) {
    runListener(listener, (e) => this.logs.push(`${what}: ${errorText(e)}`));
  }
  listen(name, listener) {
    const group = this.listeners.get(name) ?? new Set;
    group.add(listener);
    this.listeners.set(name, group);
    return () => {
      group.delete(listener);
    };
  }
  hear(state, name, payload) {
    if (state === this.state) {
      this.deliver(name, payload);
    }
  }
  heardFromServer(name, payload) {
    this.deliver(`server:${name}`, payload);
  }
  deliver(name, payload) {
    if (name === "terminal.exited") {
      this.terminalEnded(payload.terminal.id);
    }
    for (const listener of [...this.listeners.get(name) ?? []]) {
      listener(payload);
    }
  }
  record(kind, definition) {
    this.definitions.push({ kind, definition });
  }
  addEntry(definition, entry) {
    const at = this.entries.findIndex((each) => each.id === entry.id);
    if (at >= 0) {
      this.entries.splice(at, 1);
    }
    this.entries.push(entry);
    this.entryOf.set(definition, entry);
  }
  defined(kind, id) {
    const ofKind = this.definitions.filter((each) => each.kind === kind);
    const found = ofKind.find((each) => each.definition.id === id);
    if (found === undefined) {
      const ids = ofKind.map((each) => each.definition.id);
      throw new Error(`No ${kind} ${id}. ${ids.length === 0 ? `The extension defined no ${kind}` : `There is ${ids.join(", ")}`}`);
    }
    return found.definition;
  }
  hookPermission(hook) {
    const permission = extensionCallPermission(hook);
    if (permission !== null && !this.permissions.has(permission)) {
      throw new Error(missingPermissionMessage(this.name, permission));
    }
  }
  follow(what, event, listener) {
    const permission = extensionClientEventPermission(event);
    if (permission !== null && !this.permissions.has(permission)) {
      this.logs.push(`${what} ${event}: ${missingPermissionMessage(this.name, permission)}`);
      return () => {
        return;
      };
    }
    const heard = (payload) => this.runHeard(`${what} ${event}`, () => listener(payload));
    const stop = this.listen(event, heard);
    if (event === "project.opened" && this.project !== null) {
      const project = { ...this.project };
      let following = true;
      queueMicrotask(() => {
        if (following && this.project?.id === project.id) {
          heard({ project });
        }
      });
      return () => {
        following = false;
        stop();
      };
    }
    return stop;
  }
  assertInFront(projectId) {
    if (this.project?.id !== projectId) {
      throw new Refused("unavailable", "That project is no longer in front");
    }
  }
  refusalOf(what, args, e) {
    if (e instanceof TypeError) {
      throw e;
    }
    return this.failure(what, args, e);
  }
  failure(what, args, e) {
    const error = e instanceof Refused ? { code: e.code, message: e.message } : { code: "failed", message: errorText(e) };
    this.logs.push(`${what}: ${error.code}: ${error.message}`);
    this.calls.push({ method: what, args, result: { ok: false, error } });
    return { ok: false, error };
  }
  attempt(what, args, run) {
    try {
      this.permitCall(what);
      const value = run();
      this.calls.push({ method: what, args, result: { ok: true, value } });
      return { ok: true, value };
    } catch (e) {
      return this.refusalOf(what, args, e);
    }
  }
  async settle(what, args, run) {
    try {
      this.permitCall(what);
      const value = await run();
      this.calls.push({ method: what, args, result: { ok: true, value } });
      return { ok: true, value };
    } catch (e) {
      return this.refusalOf(what, args, e);
    }
  }
  canvasInFrontOrNull() {
    const view = this.views.find((each) => each.id === this.activeViewId);
    return view?.kind === "canvas" ? view.id : null;
  }
  definedNode(type) {
    const node = this.definitions.find((each) => each.kind === "node" && each.definition.id === type);
    if (node === undefined) {
      throw new TypeError(`${this.name} has no node ${type}`);
    }
    const { title, size, initialData, dataVersion } = node.definition;
    return { title: this.say(title ?? type), size: size ?? NEW_NODE, data: () => startingData(initialData), dataVersion };
  }
  agentPlace(place) {
    return super.agentPlace(place) ?? (this.canvasInFrontOrNull() === null ? null : this.placeOf());
  }
  confirms(title, body) {
    const { confirm = true } = this.answers;
    return this.ask("confirm", title, typeof confirm === "function" ? confirm({ title, body }) : confirm, body);
  }
  madeView(id) {
    this.openView(id);
  }
  made(id) {
    if (this.nodes.get(id)?.viewId === this.activeViewId) {
      this.select([id]);
    }
  }
  call(what, given, assertHeld) {
    const { args: named, signal } = extensionCallSignal(given);
    const args = givenArgs(named).map((value) => isUint8Array(value) && value.byteLength <= EXTENSION_FILE_MAX_BYTES ? value.slice() : value);
    return this.settle(what, args, () => {
      assertHeld();
      return runTestCall(this, what, args, signal);
    });
  }
  migrateNode(definition, nodeId) {
    const { dataVersion, migrate } = definition;
    const node = this.nodes.get(nodeId);
    if (node === undefined || typeof dataVersion !== "number" || typeof migrate !== "function") {
      return;
    }
    const from = node.dataVersion ?? 1;
    if (from < dataVersion) {
      this.changeNode(nodeId, { data: wire(migrate(node.data, from)), dataVersion });
    }
  }
  inFront(ids) {
    const viewId = this.canvasInFront();
    return [...new Set(ids)].filter((id) => (this.nodes.get(id) ?? this.texts.get(id))?.viewId === viewId);
  }
  remove(gone) {
    for (const id of gone) {
      this.texts.delete(id);
    }
    this.takeOut(gone);
    this.select([]);
  }
  viewGone(state, id, at) {
    if (state !== this.state || this.activeViewId !== id) {
      return;
    }
    const opens = (view) => view.kind !== "separator" && view.kind !== "subheader";
    const next = this.views.slice(at).find(opens) ?? this.views.filter(opens).at(-1);
    this.activeViewId = null;
    if (next !== undefined) {
      this.openView(next.id);
    }
  }
  select(ids) {
    if (ids.length === this.selection.length && ids.every((id, index) => id === this.selection[index])) {
      return;
    }
    this.selection = [...ids];
    this.changed();
    this.deliver("selection.changed", { nodes: this.selection.map((id) => this.info(id)) });
  }
  openView(id) {
    if (id === this.activeViewId) {
      return;
    }
    this.activeViewId = id;
    this.changed();
    this.deliver("view.opened", { view: { id } });
    this.select([]);
  }
  agentOf(id, canvas) {
    const node = this.nodes.get(id);
    if (node !== undefined) {
      return node.viewId === canvas ? this.nodeAgent(id) ?? null : null;
    }
    const view = this.views.find((each) => each.id === id);
    return view === undefined ? null : agentIn(view.kind, this.viewAgents.get(id)?.agent) ?? null;
  }
  subagentsOf(id, canvas) {
    const node = this.nodes.get(id);
    const kind = node?.kind ?? this.views.find((each) => each.id === id)?.kind;
    const subagents = node === undefined ? this.viewAgents.get(id)?.subagents : node.viewId === canvas ? node.subagents : undefined;
    if (kind !== "chat" && kind !== "design") {
      return [];
    }
    return (subagents ?? []).map((each) => ({ status: each.status ?? "running", node: each.node === undefined ? null : { id: each.node } }));
  }
  setAgent(id, agent) {
    const { subagents, ...info } = agent ?? {};
    const next = agent === null ? {} : { agent: info, ...subagents === undefined ? {} : { subagents } };
    const node = this.nodes.get(id);
    if (node !== undefined) {
      const { agent: _agent, subagents: _subagents, ...rest } = node;
      this.nodes.set(id, { ...rest, ...next });
    } else if (this.views.some((each) => each.id === id)) {
      this.viewAgents.set(id, next);
    } else {
      throw new Error(`No node or view ${id}`);
    }
    const chat = this.chats.get(id);
    if (chat !== undefined && info.status !== undefined) {
      this.chats.set(id, { ...chat, status: info.status });
    }
    this.changed();
  }
  nodesInFront() {
    return [...this.nodes.values()].filter((node) => node.viewId === this.activeViewId).map((node) => this.info(node.id));
  }
  baseContext() {
    const view = this.views.find((each) => each.id === this.activeViewId);
    return {
      project: { id: this.project?.id ?? "", name: this.project?.name ?? "", folder: this.project?.folder ?? null },
      view: view === undefined ? null : { ...view },
      machine: { id: this.machineId },
      theme: this.theme
    };
  }
  enterEditor(path) {
    const key = this.keyOf(path);
    const readable = !isClosedToExtensions(key);
    const entry = { selection: { path: key, line: 1, column: 1, endLine: 1, endColumn: 1, text: "" } };
    const enter = () => {
      if (readable) {
        this.openEditors = [...this.openEditors.filter((each) => each !== entry), entry];
        this.changed();
      }
    };
    enter();
    return {
      select: ({ line, column = 1, endLine = line, endColumn = column, text = "" }) => {
        const next = { path: key, line, column, endLine, endColumn, text };
        if (JSON.stringify(next) !== JSON.stringify(entry.selection)) {
          entry.selection = next;
        }
        enter();
      },
      close: () => {
        this.openEditors = this.openEditors.filter((each) => each !== entry);
        this.changed();
      }
    };
  }
  selectionInFront() {
    return this.openEditors.at(-1)?.selection ?? null;
  }
  context(place, extra = {}) {
    if (!isExtensionSlotName(place)) {
      throw new TypeError(`${place} is no slot. The slots are ${EXTENSION_SLOT_NAMES.join(", ")}`);
    }
    const current = (value) => {
      if (Array.isArray(value)) {
        return value.map(current);
      }
      if (typeof value === "string") {
        return this.info(value);
      }
      return typeof value === "object" && value !== null && typeof value.id === "string" ? this.info(value.id) : value;
    };
    const told = Object.fromEntries(Object.entries(extra).map(([key, value]) => [key, NODE_PLACES.includes(key) ? current(value) : value]));
    const selected = () => this.selection.map((id) => this.info(id));
    const defaults = {};
    if (place === "selectionBar" || place === "commandPalette") {
      defaults.nodes = selected();
    }
    if (place === "canvasMenu") {
      defaults.at = { x: 0, y: 0 };
    }
    if (place === "nodeMenu" && told.node !== undefined && told.nodes === undefined) {
      const { id } = told.node;
      defaults.nodes = this.selection.includes(id) ? selected() : [told.node];
    }
    if (place === "editorToolbar" || place === "editorMenu") {
      const file = told.file;
      defaults.selection = this.openEditors.findLast(({ selection }) => file !== undefined && file.path !== null && selection.path === file.path)?.selection ?? null;
      if (!this.permissions.has("editor.read")) {
        delete defaults.selection;
        delete told.selection;
      }
    }
    return { ...this.baseContext(), ...defaults, ...told };
  }
  shown(entry, place, context) {
    const slot = entry.slots[place];
    if (slot === undefined) {
      return null;
    }
    try {
      const answer = slot === true ? true : slot(context);
      if (answer === false) {
        return null;
      }
      const details = answer === true ? {} : answer;
      return {
        title: details.title === undefined ? entry.title : this.say(details.title),
        icon: details.icon ?? entry.icon ?? null,
        disabled: typeof details.disabled === "object" ? this.say(details.disabled) : details.disabled ?? false,
        badge: details.badge === undefined ? null : this.say(details.badge),
        order: details.order ?? 0
      };
    } catch (e) {
      this.logs.push(`${entry.id}: ${errorText(e)}`);
      return null;
    }
  }
  entry(definition) {
    const entry = this.entryOf.get(definition);
    if (entry === undefined) {
      throw new TypeError("This is no action, menu, widget or node the extension defined. Take one from host.action(id) and its kind");
    }
    return entry;
  }
  async runEntry(entry, title, context, slot) {
    const nodeIds = (context.nodes ?? (context.node === undefined ? [] : [context.node])).map((node) => node.id);
    const run = entry.run;
    const busy = this.runs.some((each) => each.actionId === entry.id && (nodeIds.length === 0 || each.nodeIds.length === 0 || each.nodeIds.some((id) => nodeIds.includes(id))));
    if (run === undefined || busy) {
      return { ok: false, error: { code: "refused", message: `${title} is running on these nodes already` } };
    }
    const tracked = { actionId: entry.id, nodeIds };
    this.runs.push(tracked);
    this.changed();
    try {
      await run({ ...context, slot, signal: new AbortController().signal });
      return { ok: true, value: undefined };
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        return { ok: true, value: undefined };
      }
      const error = this.thrown(e);
      this.notifications.push({ text: title, detail: error.message, tone: "error" });
      this.logs.push(`${entry.id.slice(this.id.length + 1)}: ${error.message}`);
      return { ok: false, error };
    } finally {
      this.runs.splice(this.runs.indexOf(tracked), 1);
      this.changed();
    }
  }
  slot(definition, place, extra) {
    const context = this.context(place, extra);
    return this.shown(this.entry(definition), place, context);
  }
  async run(definition, place, extra) {
    const context = this.context(place, extra);
    const entry = this.entry(definition);
    if (entry.kind !== "action") {
      throw new TypeError(`${entry.title} is no action`);
    }
    const shown = this.shown(entry, place, context);
    if (shown === null) {
      return { ok: false, error: { code: "refused", message: `${entry.title} does not show in ${place} here` } };
    }
    if (shown.disabled !== false) {
      return {
        ok: false,
        error: { code: "refused", message: typeof shown.disabled === "string" ? shown.disabled : `${shown.title} is disabled in ${place} here` }
      };
    }
    return this.runEntry(entry, shown.title, context, place);
  }
  menuItems(menu, place, extra) {
    const context = this.context(place, extra);
    const entry = this.entry(menu);
    if (entry.kind !== "menu") {
      throw new TypeError(`${entry.title} is no menu`);
    }
    if (this.shown(entry, place, context) === null) {
      return { ok: false, error: { code: "refused", message: `${entry.title} does not show in ${place} here` } };
    }
    try {
      const items = typeof entry.items === "function" ? entry.items(context) : entry.items ?? [];
      return { ok: true, value: this.rows(items, context, place) };
    } catch (e) {
      const error = this.thrown(e);
      this.logs.push(`${entry.id.slice(this.id.length + 1)}: ${error.message}`);
      return { ok: false, error };
    }
  }
  rows(items, context, place) {
    return items.flatMap((item) => {
      if (item === "separator") {
        return ["separator"];
      }
      if (typeof item === "object" && item !== null && "actionId" in item) {
        const action = this.entries.find((each) => each.id === item.actionId);
        return action === undefined ? [] : [{ title: action.title, run: () => this.runEntry(action, action.title, context, place) }];
      }
      const row = item;
      if (row.items !== undefined) {
        return [{ title: this.say(row.title), items: this.rows(row.items, context, place) }];
      }
      return [
        {
          title: this.say(row.title),
          ...row.checked === undefined ? {} : { checked: row.checked },
          run: async () => {
            try {
              row.run?.();
              return { ok: true, value: undefined };
            } catch (e) {
              return { ok: false, error: this.thrown(e) };
            }
          }
        }
      ];
    });
  }
  ask(kind, title, answer, body) {
    this.dialogs.push({ kind, title, ...body === undefined ? {} : { body }, answer });
    return answer;
  }
}

// apps/server/src/extensions/test-settings.ts
function takes(field, value) {
  switch (field.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value) && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity);
    case "time":
      return isTimeOfDay(value);
    default:
      return true;
  }
}
function control(host, of, field) {
  const { createElement } = react();
  const label = host.say(field.label);
  const value = settingValue(host, of, field.key);
  const choose = (next) => {
    if (takes(field, next)) {
      chooseSetting(host, of, field.key, next);
    }
  };
  const onChange = ({ target }) => choose(field.type === "number" ? target.value.trim() === "" ? Number.NaN : Number(target.value) : target.value);
  if (field.type === "boolean") {
    return createElement("button", {
      type: "button",
      role: "switch",
      "aria-checked": value === true,
      "aria-label": label,
      onClick: () => choose(value !== true)
    });
  }
  if (field.type === "select") {
    return createElement("select", { "aria-label": label, value: String(value), onChange }, field.options.map((option) => createElement("option", { key: option.value, value: option.value }, host.say(option.label))));
  }
  return createElement("input", { type: field.type, "aria-label": label, value: String(value), onChange });
}
function sections(host, of, { fields, groups = [] }) {
  const { createElement } = react();
  return (fields === undefined ? groups : [{ fields }]).map((group, index) => createElement("section", { key: index }, group.title === undefined ? null : createElement("h3", null, host.say(group.title)), group.description === undefined ? null : createElement("p", null, host.say(group.description)), group.fields.map((field) => createElement("div", { key: field.key }, createElement("span", null, host.say(field.label)), field.description === undefined ? null : createElement("p", null, host.say(field.description)), control(host, of, field)))));
}
function settingsPage(host, of) {
  const pages = host.definitions.filter(({ kind }) => kind === of).map(({ definition }) => definition);
  if (pages.length === 0) {
    throw new Error(`The extension defined no ${of === "settings" ? "settings" : "project settings"}`);
  }
  if (of === "projectSettings") {
    return function ProjectSettings() {
      const { createElement } = react();
      useHost(host);
      return pages.map((page) => createElement("section", { key: page.id }, createElement("h2", null, host.say(page.title ?? host.name)), page.description === undefined ? null : createElement("p", null, host.say(page.description)), sections(host, of, page)));
    };
  }
  const page = pages.at(-1);
  if (page.component !== undefined) {
    return page;
  }
  const loaded = new Map;
  return function ExtensionSettings() {
    const { createElement, use, useState } = react();
    const [picked, setPicked] = useState(page.tabs?.[0]?.id);
    useHost(host);
    const tab = page.tabs?.find((each) => each.id === picked);
    if (tab === undefined) {
      return sections(host, of, page);
    }
    let body;
    if (tab.component === undefined) {
      body = sections(host, of, tab);
    } else {
      const component = loaded.get(tab.id) ?? tab.component();
      loaded.set(tab.id, component);
      body = createElement(use(component).default);
    }
    return [
      createElement("div", { key: "tabs", role: "tablist" }, page.tabs.map((each) => createElement("button", { key: each.id, type: "button", role: "tab", "aria-selected": each === tab, onClick: () => setPicked(each.id) }, host.say(each.label ?? "")))),
      createElement("div", { key: `body-${tab.id}`, role: "tabpanel" }, body)
    ];
  };
}

// apps/server/src/extensions/test-hosts.ts
var current2 = null;
function currentApi() {
  if (current2 === null) {
    const host = new TestHost({}, process.cwd());
    current2 = { host, api: clientApi(host) };
  }
  return current2.api;
}
function follows(base, target) {
  return new Proxy(base, {
    get: (_base, key) => {
      const now = target();
      const value = Reflect.get(now, key);
      return typeof value === "function" ? value.bind(now) : value;
    }
  });
}
function forwarded() {
  const template = clientApi(new TestHost({}, process.cwd()));
  const forward = (name, member) => {
    if (member === ExtensionError) {
      return member;
    }
    if (typeof member === "function") {
      return (...args) => currentApi()[name](...args);
    }
    return follows(member, () => currentApi()[name]);
  };
  return Object.fromEntries(Object.entries(template).map(([name, member]) => [name, forward(name, member)]));
}
var client = forwarded();
function entryIn(folder, entry) {
  if (entry !== undefined) {
    return resolve2(folder, entry);
  }
  return ["index.ts", "index.tsx"].map((name) => join6(folder, "client", name)).find((path) => existsSync2(path)) ?? null;
}
function publicHost(host, api) {
  const created = () => host.createdIds.filter((id) => host.nodes.has(id)).map((id) => host.info(id));
  return {
    definitions: host.definitions,
    action: (id) => host.defined("action", id),
    menu: (id) => host.defined("menu", id),
    widget: (id) => host.defined("widget", id),
    panel: (id) => host.defined("panel", id),
    view: (id) => host.defined("view", id),
    node: (id) => host.defined("node", id),
    card: (id) => host.defined("sidebarCard", id),
    overlay: (id) => host.defined("overlay", id),
    languageOf(path) {
      const languages = host.definitions.flatMap(({ kind, definition }) => kind === "language" ? [{ id: String(definition.id), extensions: definition.extensions, filenames: definition.filenames ?? [] }] : []);
      return definedLanguageOf(languages, path)?.id ?? null;
    },
    fileIconOf(path) {
      const end = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
      const icon = host.definitions.findLast(({ kind, definition }) => kind === "fileIcon" && definition.extensions.some((each) => each.toLowerCase() === end));
      return icon === undefined ? null : String(icon.definition.path);
    },
    openEditor(path) {
      const full = host.inProject(path);
      const name = full.slice(Math.max(full.lastIndexOf("/"), full.lastIndexOf("\\")) + 1);
      const dot = name.lastIndexOf(".");
      const file = { path: host.keyOf(path), absolutePath: full, name, extension: dot <= 0 ? "" : name.slice(dot + 1).toLowerCase() };
      const editor = host.enterEditor(path);
      const marks = new Map;
      const text = host.files?.[host.keyOf(path)];
      let asked = 0;
      let open = true;
      const draw = (turn, id, found) => {
        if (open && turn === asked) {
          marks.set(id, found);
          host.changed();
        }
      };
      const marksOf = async (source) => {
        const provide = source.provide;
        const found = editorDecorationsOf(await provide({ ...file }, host.baseContext()));
        return (typeof text === "string" ? decorationsWithin(found, text) : found).map((mark) => ({ decoration: source.id, ...mark }));
      };
      const ask = () => {
        const turn = ++asked;
        for (const { kind, definition } of host.definitions) {
          if (kind === "editorDecoration") {
            marksOf(definition).then((found) => draw(turn, definition.id, found), (e) => {
              host.logs.push(`defineEditorDecoration ${definition.id}: ${e instanceof Error ? e.message : String(e)}`);
              draw(turn, definition.id, []);
            });
          }
        }
      };
      host.editors.add(ask);
      ask();
      return {
        decorations: () => [...marks.values()].flat().map((mark) => ({ ...mark })),
        select: (selection) => drawn(() => editor.select(selection)),
        close() {
          open = false;
          editor.close();
          host.editors.delete(ask);
        }
      };
    },
    context: (place, extra) => host.context(place, extra),
    slot: (definition, place, extra) => host.slot(definition, place, extra),
    run: (definition, place, extra) => host.run(definition, place, extra),
    menuItems: (menu, place, extra) => host.menuItems(menu, place, extra),
    fire: (name, payload) => host.deliver(name, payload),
    showChat: (id) => host.deliver("agents.onShow", { id }),
    emit: (name, payload) => host.deliver(`server:${name}`, payload),
    select: (ids) => host.select(ids),
    setLanguage: (language) => host.setLanguage(language),
    say: (text) => host.say(text),
    setSetting: (key, value) => chooseSetting(host, "settings", key, value),
    setProjectSetting: (key, value) => chooseSetting(host, "projectSettings", key, value),
    openProject: (project) => host.openProject(project),
    setAgent: (id, agent) => host.setAgent(id, agent),
    setCanvasView(view) {
      host.canvasView = { ...host.canvasView, ...view, visible: { ...host.canvasView.visible, ...view.visible } };
      host.changed();
    },
    focused: host.focused,
    setStorage(scope, key, value) {
      host.keep(scope, host.project?.id ?? "", key, value);
    },
    holdStorage: () => host.holdStorage(),
    failStorage(error) {
      host.storageFailure = error;
    },
    changeFile: (path) => host.changeFile(path),
    reconnect() {
      host.serverAnswers.drop();
    },
    async dispose() {
      for (const listener of host.disposers.splice(0)) {
        try {
          await listener();
        } catch (e) {
          host.logs.push(`onDispose: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    },
    render: (drawable, options) => {
      current2 = { host, api };
      if (options?.node !== undefined) {
        host.migrateNode(drawable, options.node);
      }
      return render(drawable, withOwnNode(host, drawable, options), () => host.serverAnswers.isAsking());
    },
    async renderSettings(of = "extension") {
      current2 = { host, api };
      return render(settingsPage(host, of === "project" ? "projectSettings" : "settings"), {}, () => host.serverAnswers.isAsking());
    },
    canvas: {
      ...host.canvasShown(),
      notes: () => host.canvasShown().notes(),
      links: () => host.canvasShown().links(),
      nodes: () => host.nodesInFront(),
      created,
      selection: () => [...host.selection],
      revealed: () => [...host.revealed]
    },
    views: () => host.views.map((view) => ({ ...view, active: view.id === host.activeViewId })),
    notifications: host.notifications,
    toasts: host.toasts,
    dialogs: host.dialogs,
    opened: host.opened,
    panels: host.panels,
    copied: host.copied,
    clipboard: host.clipboard,
    saved: host.saved,
    server: {
      get calls() {
        return host.calls.filter((call) => call.method.startsWith("server "));
      }
    },
    agents: {
      get calls() {
        return host.calls.filter((call) => call.method.startsWith("agents."));
      }
    },
    calls: host.calls,
    get terminals() {
      return host.terminals;
    },
    storage: host.storage,
    get settings() {
      return settingsSet(host);
    },
    logs: host.logs
  };
}
var OPTIONS = Object.keys({
  manifest: true,
  provenance: true,
  entry: true,
  project: true,
  files: true,
  selection: true,
  machine: true,
  theme: true,
  language: true,
  settings: true,
  storage: true,
  providers: true,
  canvas: true,
  answers: true
});
var PERSON_ANSWERS = Object.keys({
  confirm: true,
  prompt: true,
  pick: true,
  pickFolder: true,
  saveFile: true,
  pickFile: true,
  render: true,
  copy: true,
  print: true,
  overlays: true,
  server: true,
  "agents.stream": true
});
var ANSWERS = [...PERSON_ANSWERS, ...EXTENSION_PROJECT_CALL_NAMES.filter((call) => call !== "files.watch")];
function withOwnNode(host, drawable, options = {}) {
  const definition = host.definitions.find((each) => each.kind === "node" && each.definition === drawable)?.definition;
  if (definition === undefined) {
    return options;
  }
  if (options.node === undefined) {
    throw new TypeError(`render draws the node ${definition.id} for a node on the canvas: name its id under node`);
  }
  return { ...options, props: { node: { id: options.node }, ...options.props } };
}
function assertKnownOptions(options) {
  const unknown = Object.keys(options).filter((key) => !OPTIONS.includes(key));
  for (const key of unknown) {
    if (ANSWERS.includes(key)) {
      throw new TypeError(`createTestHost takes ${key} under answers, not beside it`);
    }
  }
  if (unknown.length > 0) {
    throw new TypeError(`createTestHost has no option ${unknown.join(", ")}. It takes ${OPTIONS.join(", ")}`);
  }
  const unanswered = Object.keys(options.answers ?? {}).filter((key) => !ANSWERS.includes(key));
  if (unanswered.length > 0) {
    throw new TypeError(`createTestHost answers nothing under ${unanswered.join(", ")}. It answers ${ANSWERS.join(", ")}`);
  }
}
async function createTestHost(options = {}) {
  assertKnownOptions(options);
  const folder = process.cwd();
  const host = new TestHost(options, folder);
  const api = clientApi(host);
  const entry = entryIn(folder, options.entry);
  current2 = { host, api };
  if (host.notLoaded !== null) {
    throw new Error(host.notLoaded);
  }
  if (entry !== null) {
    await loadFresh(entry, { "@ruimte/extension/client": api });
  }
  for (const [key, value] of Object.entries(options.settings ?? {})) {
    if (settingField2(host, "settings", key)?.scope === "machine") {
      delete host.settings[key];
      chooseSetting(host, "settings", key, value);
    }
  }
  return publicHost(host, api);
}

// apps/server/src/extensions/test-runtime.ts
function proposedModule(module, load) {
  let proposed = [];
  try {
    proposed = JSON.parse(readFileSync3(join7(process.cwd(), "manifest.json"), "utf8")).proposed ?? [];
  } catch {}
  const refused = proposedModuleRefusal({ proposed }, module);
  if (refused !== null) {
    throw new Error(refused);
  }
  return load();
}
function through(name) {
  return (...args) => currentServer()[name](...args);
}
function forwarded2(name) {
  return follows({}, () => currentServer()[name]);
}
var server = {
  defineServer: through("defineServer"),
  onEvent: through("onEvent"),
  emit: through("emit"),
  serverEvents: through("serverEvents"),
  onDispose: through("onDispose"),
  defineNodeContext: through("defineNodeContext"),
  defineAgentTool: through("defineAgentTool"),
  schedule: through("schedule"),
  defineTerminalProfile: through("defineTerminalProfile"),
  defineLaunchSource: through("defineLaunchSource"),
  defineProblemSource: through("defineProblemSource"),
  defineMachineSource: through("defineMachineSource"),
  defineNotificationChannel: through("defineNotificationChannel"),
  defineUiSource: through("defineUiSource"),
  defineReference: through("defineReference"),
  defineSlashCommand: through("defineSlashCommand"),
  defineAgentProvider: through("defineAgentProvider"),
  projects: forwarded2("projects"),
  inProject: through("inProject"),
  storage: forwarded2("storage"),
  secrets: forwarded2("secrets"),
  machine: forwarded2("machine"),
  languageServers: forwarded2("languageServers"),
  log: forwarded2("log"),
  settings: forwarded2("settings"),
  callerProject: through("callerProject"),
  unwrap: through("unwrap"),
  ExtensionError
};
var testing = { createTestHost, createTestServer, refusal };
afterEach(unmountAll);
afterEach(restoreTime);
afterAll(removeTestFolders);
plugin({
  name: "ruimte-extension-fakes",
  setup(build) {
    build.module("@ruimte/extension/client", () => ({ exports: client, loader: "object" }));
    build.module("@ruimte/extension/server", () => ({ exports: server, loader: "object" }));
    build.module("@ruimte/extension/testing", () => ({ exports: testing, loader: "object" }));
    build.module("@ruimte/extension/ui", () => ({ exports: uiModule(), loader: "object" }));
    build.module("@ruimte/extension/charts", () => ({ exports: proposedModule("@ruimte/extension/charts", chartsModule), loader: "object" }));
    build.module("@ruimte/extension/agents-ui", () => ({ exports: proposedModule("@ruimte/extension/agents-ui", agentsUiModule), loader: "object" }));
  }
});
