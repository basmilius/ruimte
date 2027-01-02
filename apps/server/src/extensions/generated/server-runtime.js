// @bun
// Generated from apps/server/src/extensions/server-runtime.ts by apps/server/scripts/generate-extension-runtimes.ts. Do not edit.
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

// apps/server/src/extensions/server-runtime.ts
import { Console } from "console";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";

// apps/server/src/extensions/server-api.ts
import { AsyncLocalStorage } from "async_hooks";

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

// packages/contracts/src/extension-client.ts
var EXTENSION_NODE_DATA_MAX_BYTES = 256 * 1024;
var EXTENSION_CANVAS_TEXT_MAX_BYTES = 256 * 1024;
function fileExtensionsProblem(call, extensions) {
  const named = (each) => typeof each === "string" && each !== "" && !each.startsWith(".") && !/[\\/]/.test(each);
  return Array.isArray(extensions) && extensions.every(named) ? null : `${call} takes extensions without the dot, such as ts or md`;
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
var EXTENSION_FILE_MAX_BYTES = 32 * 1024 * 1024;
var EXTENSION_TEXT_MAX_BYTES = 2 * 1024 * 1024;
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
var FILE_NAME_BYTES = new TextEncoder;
var EXTENSION_IMAGE_MAX_PIXELS = 32 * 1000 * 1000;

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
var MAX_AGENT_KIND = 32;
function extensionAgentKind(extension, provider) {
  const kind = `x-${`${extension}-${provider}`.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
  return kind.length <= MAX_AGENT_KIND ? kind : null;
}
var MAX_LANGUAGE_GRAMMAR_BYTES = 512 * 1024;
var EXTENSION_PROPOSED_CONTRACTS = {
  viewAccessory: "The viewAccessory slot",
  canvasFloors: "Reading data-canvas-floor",
  charts: "Importing @ruimte/extension/charts",
  agentsUi: "Importing @ruimte/extension/agents-ui"
};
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
function extensionPointRefusal(manifest, side, define, id, proposedAllowed) {
  const found = extensionPointOf(side, define);
  if (found === null) {
    return `${define} registers nothing this Ruimte takes from an extension`;
  }
  const { kind } = found;
  return proposedPartRefusal(manifest, kind, proposedAllowed) ?? ((manifest.provides?.[kind] ?? []).includes(id) ? null : `${define} got ${id}, which manifest.json does not list under provides.${kind}`);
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
function isRef(value) {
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
  return settle(inst, result);
}
function settle(inst, answer) {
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
        if (!isRef(input))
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
  return backEdges !== undefined && isRef(value) && backEdges.has(value);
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
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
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
// @adecore/agent-contracts/dist/ids.js
var SessionIdSchema = string2().min(1);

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

// packages/contracts/src/agent.ts
var SubagentStopPayloadSchema = ChatStopSubagentPayloadSchema.extend({ childId: string2().min(1).optional() });

// packages/contracts/src/extension-results.ts
function isExtensionErrorCode(code) {
  return EXTENSION_ERROR_CODES.includes(code);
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

// apps/server/src/extensions/policy.ts
function missingPermission(id, permission, permissions) {
  if (permissions.has(permission)) {
    return null;
  }
  return { code: "permission-denied", message: missingPermissionMessage(id, permission) };
}
var STORAGE_ASKS = new Set(["storage.get", "storage.set", "storage.delete", "storage.keys"]);
var TOOL_NEEDS_PERMISSION = "defineAgentTool needs the permission tools.provide in manifest.json";
var SCHEDULE_NEEDS_CLOCK = "schedule needs the permission clock in manifest.json";
var UNITS = { s: 1000, m: 60000, h: 3600000 };
var MIN_EVERY_MS = 1e4;
var MAX_EVERY_MS = 2 ** 31 - 1;
function everyMs(every) {
  const match = /^(\d+)([smh])$/.exec(every);
  const ms = match === null ? 0 : Number(match[1]) * UNITS[match[2]];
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
function parseKeyValues(text) {
  try {
    const values = JSON.parse(text);
    return typeof values === "object" && values !== null && !Array.isArray(values) ? values : null;
  } catch {
    return null;
  }
}
function ownValue(values, key) {
  return Object.hasOwn(values, key) ? values[key] : undefined;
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

// apps/server/src/extensions/server-runtime.ts
var PRINTING_METHODS = [
  "log",
  "info",
  "debug",
  "dir",
  "dirxml",
  "table",
  "count",
  "countReset",
  "group",
  "groupCollapsed",
  "groupEnd",
  "time",
  "timeLog",
  "timeEnd",
  "trace",
  "assert"
];
var [entry, dataFolder] = process.argv.slice(2);
if (entry === undefined || dataFolder === undefined) {
  throw new Error("Expected the extension entry and its data folder");
}
var folder = dataFolder;
var protocol = process.stdout.write.bind(process.stdout);
function send(message) {
  protocol(`${JSON.stringify(message)}
`);
}
var toStderr = new Console({ stdout: process.stderr, stderr: process.stderr });
for (const name of PRINTING_METHODS) {
  console[name] = toStderr[name].bind(toStderr);
}
process.stdout.write = process.stderr.write.bind(process.stderr);
var asked = new Map;
var nextAsk = 1;
function ask(method, args, signal) {
  const id = nextAsk;
  nextAsk += 1;
  if (signal?.aborted === true) {
    return Promise.resolve(cancelledAsk());
  }
  return new Promise((resolve, reject) => {
    const abandon = () => {
      asked.delete(id);
      send({ type: "abandon", id });
      resolve(cancelledAsk());
    };
    signal?.addEventListener("abort", abandon, { once: true });
    asked.set(id, {
      resolve: (value) => {
        signal?.removeEventListener("abort", abandon);
        resolve(value);
      },
      reject: (error) => {
        signal?.removeEventListener("abort", abandon);
        reject(error);
      }
    });
    send({ type: "ask", id, method, args });
  });
}
function jsonFile(name) {
  let text;
  try {
    text = readFileSync(join(folder, name), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") {
      return {};
    }
    throw e;
  }
  const values = parseKeyValues(text);
  if (values === null) {
    throw new Error(`${name} is damaged, so nothing is read or written until it is fixed or removed`);
  }
  return values;
}
function writeJsonFile(name, value) {
  const file = join(folder, name);
  const temporary = `${file}.${process.pid}.tmp`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(temporary, JSON.stringify(value), { mode: 384 });
  renameSync(temporary, file);
}
async function fileResult(run) {
  try {
    return { ok: true, value: run() };
  } catch (e) {
    return { ok: false, error: { code: "failed", message: e instanceof Error ? e.message : String(e) } };
  }
}
function secretValues() {
  const name = "secrets.json";
  return {
    get: (key) => fileResult(() => ownValue(jsonFile(name), key)),
    set: (key, value) => fileResult(() => writeJsonFile(name, { ...jsonFile(name), [key]: value })),
    delete: (key) => fileResult(() => {
      const { [key]: _gone, ...rest } = jsonFile(name);
      writeJsonFile(name, rest);
    })
  };
}
function storageValues() {
  const done = async (method, args) => {
    const answer = await ask(method, args);
    return answer.ok ? { ok: true, value: undefined } : answer;
  };
  return {
    async get(key) {
      const answer = await ask("storage.get", [key]);
      return answer.ok ? { ok: true, value: answer.value.value } : answer;
    },
    set: (key, value) => done("storage.set", [key, value]),
    delete: (key) => done("storage.delete", [key]),
    keys: async () => await ask("storage.keys", [])
  };
}
var core2 = createServerApi({
  dataFolder: folder,
  platform: process.platform,
  permissions: new Set(JSON.parse(process.env.RUIMTE_EXTENSION_PERMISSIONS ?? "[]")),
  provides: { id: process.env.RUIMTE_EXTENSION_ID ?? "", ...JSON.parse(process.env.RUIMTE_EXTENSION_PROVIDES ?? "{}") },
  proposedAllowed: process.env.RUIMTE_EXTENSION_PROPOSED === "1",
  ask,
  clock: { every: (ms, run) => void setInterval(run, ms) },
  send,
  storage: storageValues(),
  secrets: secretValues(),
  log: {
    info: (message) => console.error(message),
    error: (message, error) => console.error(message, error ?? "")
  }
});
globalThis.__ruimteExtension = {
  for: () => ({ server: core2.server })
};
process.once("SIGTERM", () => {
  core2.dispose().finally(() => process.exit(0));
});
var { promise: loaded, resolve: resolveLoaded } = Promise.withResolvers();
async function answer(id, run) {
  try {
    send({ type: "result", id, result: await run() ?? null });
  } catch (e) {
    const { code, text } = thrownFailure(e);
    send({ type: "result", id, error: text, code });
  }
}
function handle(message) {
  if (message.type === "answer") {
    const waiting = asked.get(message.id);
    const { result, error, code = "failed" } = message;
    asked.delete(message.id);
    if (error === undefined) {
      waiting?.resolve({ ok: true, value: result });
    } else if (code === "invalid-input") {
      waiting?.reject(new TypeError(error));
    } else {
      waiting?.resolve({ ok: false, error: { code, message: error } });
    }
  } else if (message.type === "call") {
    answer(message.id, async () => callHandler(await loaded, message.method, message.args, message.caller));
  } else if (message.type === "event") {
    core2.deliver(message.name, message.payload);
  } else if (message.type === "tool") {
    answer(message.id, async () => {
      await loaded;
      return core2.runTool(message.method, message.payload, message.context);
    });
  } else if (message.type === "profile") {
    answer(message.id, async () => {
      await loaded;
      return core2.askProfile(message.profile, message.method, message.input);
    });
  } else if (message.type === "launchSource") {
    answer(message.id, async () => {
      await loaded;
      return core2.askLaunchSource(message.source, message.method, message.input);
    });
  } else if (message.type === "machineSource") {
    answer(message.id, async () => {
      await loaded;
      return core2.askMachineSource(message.source, message.method, message.input);
    });
  } else if (message.type === "notificationChannel") {
    answer(message.id, async () => {
      await loaded;
      return core2.deliverNotification(message.channel, message.input);
    });
  } else if (message.type === "uiSource") {
    answer(message.id, async () => {
      await loaded;
      const { args, project } = message.input;
      return core2.readUiSource(message.source, args, project);
    });
  } else if (message.type === "reference") {
    answer(message.id, async () => {
      await loaded;
      return core2.askReference(message.source, message.method, message.input);
    });
  } else if (message.type === "slashCommand") {
    answer(message.id, async () => {
      await loaded;
      const { args, project } = message.input;
      return core2.expandCommand(message.source, args, project);
    });
  } else if (message.type === "machineAbort") {
    loaded.then(() => core2.abortMachineStart(message.run));
  } else if (message.type === "fileChanged") {
    core2.fileChanged(message.watch, message.paths ?? null);
  } else if (message.type === "agentPiece") {
    core2.agentPiece(message.run, message.text);
  } else if (message.type === "storageChanged") {
    core2.storageChanged(message.key);
  } else if (message.type === "nodeContext") {
    answer(message.id, async () => {
      await loaded;
      return core2.readNodeContext(message.node, message.project);
    });
  }
}
var buffered = "";
var resting = false;
function readLines() {
  for (let end = buffered.indexOf(`
`);end >= 0 && !resting; end = buffered.indexOf(`
`)) {
    const message = JSON.parse(buffered.slice(0, end));
    buffered = buffered.slice(end + 1);
    if (message.type === "answer") {
      resting = true;
      setImmediate(() => {
        resting = false;
        readLines();
      });
    }
    handle(message);
  }
}
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffered += chunk;
  readLines();
});
var module = await import(entry);
resolveLoaded(module.default ?? {});
send({ type: "ready" });
