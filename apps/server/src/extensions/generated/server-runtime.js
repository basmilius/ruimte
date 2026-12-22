// @bun
// Generated from apps/server/src/extensions/server-runtime.ts by apps/server/scripts/generate-extension-runtimes.ts. Do not edit.
// apps/server/src/extensions/server-runtime.ts
import { Console } from "console";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { join } from "path";

// packages/contracts/src/extension-permissions.ts
var EXTENSION_ACTIONS = {
  "launch.list": "launches.read",
  "launch.read": "launches.read",
  "launch.start": "launches.run",
  "launch.restart": "launches.run",
  "launch.stop": "launches.run",
  "launch.create": "launches.write",
  "launch.edit": "launches.write",
  "routine.list": "routines.read",
  "routine.run": "routines.run",
  "routine.pause": "routines.run",
  "routine.resume": "routines.run",
  "artifact.list": "artifacts.read",
  "artifact.read": "artifacts.read",
  "artifact.publish": "artifacts.write",
  "browser.inspect": "browser.read",
  "browser.navigate": "browser.control",
  "browser.back": "browser.control",
  "browser.forward": "browser.control",
  "browser.reload": "browser.control",
  "browser.screenshot": "browser.read",
  "device.list": "devices.read",
  "device.inspect": "devices.read",
  "device.screenshot": "devices.read",
  "device.tap": "devices.control",
  "device.launch": "devices.control",
  "chat.inspect": "chats.read"
};
function extensionActionPermission(action) {
  return Object.hasOwn(EXTENSION_ACTIONS, action) ? EXTENSION_ACTIONS[action] ?? null : null;
}

// packages/contracts/src/extension-client.ts
var EXTENSION_NODE_DATA_MAX_BYTES = 256 * 1024;
var MACHINE_AREAS = {
  launch: "launches",
  routine: "routines",
  artifact: "artifacts",
  browser: "browser",
  device: "devices",
  chat: "chats"
};
function extensionActionCall(action) {
  const dot = action.indexOf(".");
  return `${MACHINE_AREAS[action.slice(0, dot)] ?? action.slice(0, dot)}${action.slice(dot)}`;
}
function fileExtensionsProblem(call, extensions) {
  const named = (each) => typeof each === "string" && each !== "" && !each.startsWith(".") && !/[\\/]/.test(each);
  return Array.isArray(extensions) && extensions.every(named) ? null : `${call} takes extensions without the dot, such as ts or md`;
}
var PICTURE_ACTIONS = ["browser.screenshot", "device.screenshot"];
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
  if (!PICTURE_ACTIONS.includes(action)) {
    return output;
  }
  const { path: _path, ...picture } = output;
  if (typeof picture.png !== "string") {
    return picture;
  }
  return { ...picture, png: Uint8Array.from(atob(picture.png), (char) => char.charCodeAt(0)) };
}
var EXTENSION_CLIENT_PERMISSIONS = {
  "files.readText": "files.read",
  "files.readBytes": "files.read",
  "files.write": "files.write",
  "files.writeBytes": "files.write",
  "files.list": "files.read",
  "files.find": "files.read",
  "files.watch": "files.read",
  "git.status": "git.read",
  "git.diff": "git.read",
  "git.log": "git.read",
  "terminals.read": "terminals.read",
  "terminals.open": "terminals.control",
  "terminals.write": "terminals.control",
  "database.connections": "database.read",
  "database.query": "database.read",
  "chats.list": "chats.read",
  "chats.read": "chats.read",
  "chats.send": "chats.send",
  "views.createCanvas": "views.write",
  "views.rename": "views.write",
  "context.read": "context.read",
  "agents.run": "agents.run",
  "agents.stream": "agents.run",
  "agents.start": "agents.start",
  "canvas.createNote": "canvas.write",
  "canvas.createFile": "canvas.write",
  "canvas.createBrowser": "canvas.write",
  "canvas.createNode": "canvas.write",
  "canvas.update": "canvas.write",
  "canvas.writeNote": "canvas.write",
  "canvas.arrange": "canvas.write",
  "canvas.remove": "canvas.write",
  "canvas.group": "canvas.write",
  "canvas.link": "canvas.write",
  "canvas.unlink": "canvas.write",
  useAgents: "agents.status",
  useAgent: "agents.status",
  useSubagents: "agents.status",
  useChat: "chats.read",
  useUsageLimits: "usage.read",
  Chat: "agents.start",
  FileDocument: "files.read",
  ...Object.fromEntries(Object.entries(EXTENSION_ACTIONS).map(([action, permission]) => [extensionActionCall(action), permission]))
};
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
  "host.saveFile",
  "host.pickFile",
  "files.open",
  "views.open",
  "views.focus",
  "canvas.select",
  "canvas.reveal",
  "canvas.nodes",
  "agents.onShow",
  "storage.computer.get",
  "storage.computer.set",
  "storage.computer.delete",
  "storage.computer.watch",
  "storage.machine.get",
  "storage.machine.set",
  "storage.machine.delete",
  "storage.machine.watch",
  "storage.project.get",
  "storage.project.set",
  "storage.project.delete",
  "storage.project.watch",
  "secrets.get",
  "secrets.set",
  "secrets.delete",
  "projectSettings.get",
  "machine.run",
  "log.info",
  "log.error"
];
var EXTENSION_SERVER_PERMISSIONS = {
  "problems.report": "problemSources.provide",
  "problems.clear": "problemSources.provide",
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
function unwrapExtensionResult(result) {
  if (result.ok) {
    return result.value;
  }
  throw Object.assign(new Error(result.error.message), { code: result.error.code });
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
var FILE_NAME_BYTES = new TextEncoder;
var EXTENSION_IMAGE_MAX_PIXELS = 32 * 1000 * 1000;

// packages/contracts/src/extension-providers.ts
var EXTENSION_POINTS = {
  terminalProfiles: { define: "defineTerminalProfile", side: "server", permission: "terminalProfiles.provide", proposed: true },
  launchSources: { define: "defineLaunchSource", side: "server", permission: "launchSources.provide", proposed: true },
  problemSources: { define: "defineProblemSource", side: "server", permission: "problemSources.provide", proposed: false },
  machineSources: { define: "defineMachineSource", side: "server", permission: "machineSources.provide", proposed: false },
  notificationChannels: { define: "defineNotificationChannel", side: "server", permission: "notificationChannels.provide", proposed: true },
  uiSources: { define: "defineUiSource", side: "server", permission: "uiSources.provide", proposed: true },
  references: { define: "defineReference", side: "server", permission: "references.provide", proposed: false },
  slashCommands: { define: "defineSlashCommand", side: "server", permission: "slashCommands.provide", proposed: false },
  agentProviders: { define: "defineAgentProvider", side: "server", permission: "agentProviders.provide", proposed: true },
  projectSettings: { define: "defineProjectSettings", side: "client", permission: "projectSettings.provide", proposed: false },
  languages: { define: "defineLanguage", side: "client", permission: "languages.provide", proposed: true },
  editorDecorations: { define: "defineEditorDecoration", side: "client", permission: "editorDecorations.provide", proposed: true }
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
function projectSettingKey(projectId, key) {
  return `project:${projectId}:setting.${key}`;
}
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
// apps/server/src/extensions/policy.ts
function missingPermission(id, permission, permissions) {
  if (permissions.has(permission)) {
    return null;
  }
  return { code: "permission-denied", message: missingPermissionMessage(id, permission) };
}
function actionRefusal(id, action, permissions) {
  const permission = extensionActionPermission(action);
  if (permission === null) {
    return { code: "not-found", message: `An extension cannot ask for ${action}` };
  }
  return missingPermission(id, permission, permissions);
}
var STORAGE_ASKS = new Set(["storage.get", "storage.set", "storage.delete"]);
function askRefusal(id, method, args, permissions) {
  if (STORAGE_ASKS.has(method) || EXTENSION_CALLS_WITHOUT_PERMISSION.includes(method)) {
    return null;
  }
  if (method === "action") {
    return actionRefusal(id, String(args[1]), permissions);
  }
  if (method === "languages.add") {
    return missingPermission(id, "languageServers.provide", permissions);
  }
  if (method === "files.unwatch") {
    return missingPermission(id, "files.read", permissions);
  }
  return missingPermission(id, extensionCallPermission(method) ?? method, permissions);
}
var SCHEDULE_NEEDS_CLOCK = "schedule needs the permission clock in manifest.json";
var UNITS = { s: 1000, m: 60000, h: 3600000 };
var MIN_EVERY_MS = 1e4;
var MAX_EVERY_MS = 2 ** 31 - 1;
function everyMs(every) {
  const match = /^(\d+)([smh])$/.exec(every);
  const ms = match === null ? 0 : Number(match[1]) * UNITS[match[2]];
  if (!Number.isFinite(ms) || ms < MIN_EVERY_MS || ms > MAX_EVERY_MS) {
    throw new Error(`schedule takes something like 30s, 5m or 1h, of at least 10 seconds and at most 596h, not ${every}`);
  }
  return ms;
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
function cancelledAsk() {
  return { ok: false, error: { code: "cancelled", message: "The call was stopped" } };
}
function ownValue(values, key) {
  return Object.hasOwn(values, key) ? values[key] : undefined;
}
function callHandler(handlers, method, args) {
  const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;
  if (typeof handler !== "function") {
    throw new MissingHandler(`No method ${method}`);
  }
  return handler(...args);
}
function createServerApi(options) {
  const { ask, send, permissions, provides } = options;
  const listeners = new Map;
  const tools = new Map;
  const nodeContexts = new Map;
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
  const fileWatches = new Map;
  let nextFileWatch = 1;
  const disposers = [];
  const typed = (method, args, signal) => ask(method, args, signal);
  const writeFile = async (method, project, path, contents) => mapResult(await typed(method, [{ projectId: project.id, path, ...contents }]), (written) => written.version);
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
  const server = {
    machine: {
      platform: options.platform,
      dataFolder: options.dataFolder,
      run: async (project, action, input) => mapResult(await typed("action", [project.id, action, input ?? {}]), (output) => extensionActionOutputOf(action, output)),
      linuxRuntime: (wanted = {}) => typed("machine.linuxRuntime", [wanted])
    },
    languageServers: {
      add: async (languageServer) => mapResult(await ask("languages.add", [languageServer]), () => {
        return;
      })
    },
    agents: {
      run: ({ signal, ...runOptions }) => typed("agents.run", [runOptions], signal),
      async start({
        project,
        folder,
        view,
        near,
        prompt,
        provider,
        title,
        mode,
        hidden
      }) {
        if (project === undefined === (folder === undefined)) {
          throw new TypeError("agents.start needs a project or a folder, not both");
        }
        const beside = near?.[0]?.id;
        const placed = folder === undefined && hidden !== true;
        const started = await typed("agents.start", [
          {
            projectId: project?.id ?? "",
            ...folder === undefined ? {} : { folder },
            ...view === undefined || !placed ? {} : { viewId: view.id },
            ...beside === undefined || !placed ? {} : { beside },
            ...prompt === undefined ? {} : { prompt },
            ...provider === undefined ? {} : { provider },
            ...title === undefined ? {} : { title },
            ...mode === undefined ? {} : { mode },
            ...hidden === true ? { hidden: true } : {}
          }
        ]);
        return mapResult(started, ({ nodeId }) => ({ id: nodeId }));
      }
    },
    chats: {
      list: () => typed("chats.list", []),
      read: (chat, readOptions = {}) => typed("chats.read", readOptions.since === undefined ? [chat.id] : [chat.id, readOptions.since]),
      send: async (chat, text) => mapResult(await ask("chats.send", [chat.id, text]), () => {
        return;
      })
    },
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
    problems: {
      report: async (project, source, reported) => mapResult(await ask("problems.report", [project.id, source, reported]), () => {
        return;
      }),
      clear: async (project, source) => mapResult(await ask("problems.clear", [project.id, source]), () => {
        return;
      })
    },
    files: {
      readText: async (project, path, options) => mapResult(await typed("files.readText", [project.id, path]), ({ text, version }) => options?.version === true ? { text, version } : text),
      readBytes: async (project, path, options) => mapResult(await typed("files.readBytes", [project.id, path]), ({ data, version }) => {
        const bytes = new Uint8Array(Buffer.from(data, "base64"));
        return options?.version === true ? { bytes, version } : bytes;
      }),
      write: (project, path, text, options) => writeFile("files.write", project, path, { text, version: options?.version }),
      writeBytes: (project, path, bytes, options) => {
        const problem = writeBytesProblem(bytes, options);
        if (problem !== null) {
          throw new TypeError(problem);
        }
        if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
          const refused = askRefusal(provides.id, "files.writeBytes", [], permissions) ?? {
            code: "limit",
            message: `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes`
          };
          return Promise.resolve({ ok: false, error: refused });
        }
        const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
        return writeFile("files.writeBytes", project, path, { data, replace: options?.replace, version: options?.version });
      },
      list: (project, folder) => typed("files.list", [project.id, folder]),
      find: async (project, { folder, globs, extensions, limit } = {}) => {
        const problem = extensions === undefined ? null : fileExtensionsProblem("files.find", extensions);
        if (problem !== null) {
          throw new TypeError(problem);
        }
        return typed("files.find", [
          {
            ...folder === undefined ? {} : { folder },
            ...globs === undefined ? {} : { globs },
            ...extensions === undefined ? {} : { extensions },
            ...limit === undefined ? {} : { limit },
            projectId: project.id
          }
        ]);
      },
      async watch(project, path, listener) {
        const watch = nextFileWatch;
        nextFileWatch += 1;
        fileWatches.set(watch, listener);
        const watching = await ask("files.watch", [project.id, path, watch]);
        if (!watching.ok) {
          fileWatches.delete(watch);
          return watching;
        }
        const stop = () => {
          if (fileWatches.delete(watch)) {
            ask("files.unwatch", [watch]);
          }
        };
        return { ok: true, value: stop };
      }
    },
    terminals: {
      read: (terminal) => typed("terminals.read", [terminal.id]),
      async open({ project, profile, title, cwd, near }) {
        const beside = near?.[0]?.id;
        const opened = await typed("terminals.open", [
          {
            projectId: project.id,
            ...profile === undefined ? {} : { profile },
            ...title === undefined ? {} : { title },
            ...cwd === undefined ? {} : { cwd },
            ...beside === undefined ? {} : { beside }
          }
        ]);
        return mapResult(opened, ({ nodeId }) => ({ id: nodeId }));
      },
      write: async (terminal, text) => mapResult(await ask("terminals.write", [terminal.id, text]), () => {
        return;
      })
    },
    defineAgentTool(tool) {
      tools.set(tool.id, tool);
      send({ type: "tool", name: tool.id, description: tool.description, parameters: tool.parameters ?? { type: "object", properties: {} } });
    },
    schedule(task) {
      if (!permissions.has("clock")) {
        throw new Error(SCHEDULE_NEEDS_CLOCK);
      }
      options.clock.every(everyMs(task.every), () => (async () => {
        await task.run();
      })().catch((e) => options.log.error(`${task.id} failed:`, e)));
    },
    defineServer: (api) => api,
    onEvent(name, listener, filter) {
      const group = listeners.get(name) ?? new Set;
      const only = filter?.project?.id;
      const heard = only === undefined ? listener : (payload) => {
        if (payload.project?.id === only) {
          listener(payload);
        }
      };
      group.add(heard);
      listeners.set(name, group);
      send({ type: "subscribe", name });
      return () => {
        group.delete(heard);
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
    canvas: {
      nodes: (project, nodesOptions = {}) => typed("canvas.nodes", nodesOptions.type === undefined ? [project.id] : [project.id, nodesOptions.type]),
      update: async (project, node, patch) => mapResult(await ask("canvas.update", [project.id, node.id, patch]), () => {
        return;
      })
    },
    defineNodeContext(nodeType, read) {
      nodeContexts.set(nodeType, read);
    },
    storage: {
      machine: {
        get: async (key) => await options.storage.get(key),
        set: (key, value) => options.storage.set(key, value),
        delete: (key) => options.storage.delete(key)
      }
    },
    projectSettings: {
      async get(project, key) {
        return await options.storage.get(projectSettingKey(project.id, key));
      }
    },
    secrets: {
      get: async (key) => await options.secrets.get(key),
      set: (key, value) => options.secrets.set(key, value),
      delete: (key) => options.secrets.delete(key)
    },
    unwrap: unwrapExtensionResult,
    log: options.log
  };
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
    readNodeContext: (nodeType, data) => nodeContexts.get(nodeType)?.({ data }) ?? [],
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
        launchWatches.set(key, await source.watch(project, () => send({ type: "launchesChanged", source: id, projectId: project.id })));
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
      for (const listener of listeners.get(name) ?? []) {
        listener(payload);
      }
    },
    fileChanged(watch, paths) {
      fileWatches.get(watch)?.({ paths });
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
    delete: (key) => done("storage.delete", [key])
  };
}
var core = createServerApi({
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
  for: () => ({ server: core.server })
};
process.once("SIGTERM", () => {
  core.dispose().finally(() => process.exit(0));
});
var { promise: loaded, resolve: resolveLoaded } = Promise.withResolvers();
async function answer(id, run) {
  try {
    send({ type: "result", id, result: await run() ?? null });
  } catch (e) {
    send({ type: "result", id, error: e instanceof Error ? e.message : String(e), ...e instanceof MissingHandler ? { code: "not-found" } : {} });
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
    answer(message.id, async () => callHandler(await loaded, message.method, message.args));
  } else if (message.type === "event") {
    core.deliver(message.name, message.payload);
  } else if (message.type === "tool") {
    answer(message.id, async () => {
      await loaded;
      return core.runTool(message.method, message.payload, message.context);
    });
  } else if (message.type === "profile") {
    answer(message.id, async () => {
      await loaded;
      return core.askProfile(message.profile, message.method, message.input);
    });
  } else if (message.type === "launchSource") {
    answer(message.id, async () => {
      await loaded;
      return core.askLaunchSource(message.source, message.method, message.input);
    });
  } else if (message.type === "machineSource") {
    answer(message.id, async () => {
      await loaded;
      return core.askMachineSource(message.source, message.method, message.input);
    });
  } else if (message.type === "notificationChannel") {
    answer(message.id, async () => {
      await loaded;
      return core.deliverNotification(message.channel, message.input);
    });
  } else if (message.type === "uiSource") {
    answer(message.id, async () => {
      await loaded;
      const { args, project } = message.input;
      return core.readUiSource(message.source, args, project);
    });
  } else if (message.type === "reference") {
    answer(message.id, async () => {
      await loaded;
      return core.askReference(message.source, message.method, message.input);
    });
  } else if (message.type === "slashCommand") {
    answer(message.id, async () => {
      await loaded;
      const { args, project } = message.input;
      return core.expandCommand(message.source, args, project);
    });
  } else if (message.type === "machineAbort") {
    loaded.then(() => core.abortMachineStart(message.run));
  } else if (message.type === "fileChanged") {
    core.fileChanged(message.watch, message.paths ?? null);
  } else if (message.type === "nodeContext") {
    answer(message.id, async () => {
      await loaded;
      return core.readNodeContext(message.node, message.data);
    });
  }
}
var buffered = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffered += chunk;
  for (let end = buffered.indexOf(`
`);end >= 0; end = buffered.indexOf(`
`)) {
    const line = buffered.slice(0, end);
    buffered = buffered.slice(end + 1);
    handle(JSON.parse(line));
  }
});
var module = await import(entry);
resolveLoaded(module.default ?? {});
send({ type: "ready" });
