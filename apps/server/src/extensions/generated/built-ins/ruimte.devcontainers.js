// @bun
// Generated from extensions/devcontainers/server by apps/server/scripts/generate-extension-runtimes.ts. Do not edit.
var __create = Object.create;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toESMCache_node;
var __toESMCache_esm;
var __toESM = (mod, isNodeMode, target) => {
  var canCache = mod != null && typeof mod === "object";
  if (canCache) {
    var cache = isNodeMode ? __toESMCache_node ??= new WeakMap : __toESMCache_esm ??= new WeakMap;
    var cached = cache.get(mod);
    if (cached)
      return cached;
  }
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to = isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", { value: mod, enumerable: true }) : target;
  if (mod && typeof mod === "object" || typeof mod === "function") {
    for (let key of __getOwnPropNames(mod))
      if (!__hasOwnProp.call(to, key))
        __defProp(to, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true
        });
  }
  if (canCache)
    cache.set(mod, to);
  return to;
};
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);

// ruimte-host:@ruimte/extension/server
var require_server = __commonJS(function(exports, module) {
  module.exports = globalThis.__ruimteExtension.for("ruimte.devcontainers", import.meta.url).server;
});

// packages/devcontainer/src/jsonc.ts
function parseJsonc(text) {
  let plain = "";
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"') {
      const end = stringEnd(text, i);
      plain += text.slice(i, end);
      i = end;
    } else if (char === "/" && next === "/") {
      const end = text.indexOf(`
`, i);
      i = end === -1 ? text.length : end;
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      plain += " ";
      i = end === -1 ? text.length : end + 2;
    } else if (char === "," && closesAfter(text, i + 1)) {
      i += 1;
    } else {
      plain += char;
      i += 1;
    }
  }
  return JSON.parse(plain);
}
function stringEnd(text, start) {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') {
    i += text[i] === "\\" ? 2 : 1;
  }
  return Math.min(i + 1, text.length);
}
function closesAfter(text, from) {
  let i = from;
  while (i < text.length) {
    const char = text[i];
    if (char === "/" && text[i + 1] === "/") {
      const end = text.indexOf(`
`, i);
      i = end === -1 ? text.length : end;
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
    } else if (/\s/.test(char)) {
      i += 1;
    } else {
      return char === "}" || char === "]";
    }
  }
  return false;
}

// packages/devcontainer/src/devcontainer.ts
var DEVCONTAINER_FILES = [".devcontainer/devcontainer.json", ".devcontainer.json"];
var READ = [
  "name",
  "image",
  "build",
  "workspaceFolder",
  "workspaceMount",
  "mounts",
  "containerEnv",
  "remoteUser",
  "forwardPorts",
  "postCreateCommand"
];
var READ_OF_BUILD = ["dockerfile", "context", "args"];
var NEEDED = [
  "features",
  "dockerComposeFile",
  "initializeCommand",
  "onCreateCommand",
  "updateContentCommand",
  "postStartCommand",
  "postAttachCommand"
];
var KEPT_OUT = /(^|\/)(\.ruimte(-dev)?|\.claude(\.json)?|\.codex|\.grok|\.gemini|docker\.sock)(\/|$)/;

class Unsupported extends Error {
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isEmpty(value) {
  return value === undefined || value === null || value === "" || Array.isArray(value) && value.length === 0 || isRecord(value) && Object.keys(value).length === 0;
}
function textOf(value, key) {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== "string" || value.trim() === "") {
    throw new Unsupported(`"${key}" is not a text`);
  }
  return value;
}
function textsOf(value, key) {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value) || Object.values(value).some((entry) => typeof entry !== "string")) {
    throw new Unsupported(`"${key}" is not a list of names with a text each`);
  }
  return value;
}
function variablesOf(value, key) {
  const variables = textsOf(value, key);
  const wrong = Object.keys(variables).find((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
  if (wrong !== undefined) {
    throw new Unsupported(`"${key}" names ${JSON.stringify(wrong)}, which is no name of a variable`);
  }
  return variables;
}
function fromProject(file, path) {
  const parts = [];
  for (const part of [...file.split("/").slice(0, -1), ...path.split("/")]) {
    if (part === "..") {
      if (parts.length === 0) {
        throw new Unsupported(`"${path}" is outside the project folder`);
      }
      parts.pop();
    } else if (part !== "" && part !== ".") {
      parts.push(part);
    }
  }
  return parts.length === 0 ? "." : parts.join("/");
}
function baseName(folder) {
  return folder.split(/[\\/]/).findLast((part) => part !== "") ?? "project";
}
function mountOf(entry, fill) {
  const mount = isRecord(entry) ? ["type", "source", "target"].flatMap((key) => typeof entry[key] === "string" ? [`${key}=${entry[key]}`] : []).join(",") : entry;
  if (typeof mount !== "string" || mount === "") {
    throw new Unsupported('"mounts" holds a mount that is no text and has no type, source and target');
  }
  const filled = fill(mount);
  const source = /(?:^|,)(?:source|src)=([^,]*)/.exec(filled)?.[1] ?? "";
  if (KEPT_OUT.test(source.replaceAll("\\", "/"))) {
    throw new Unsupported(`"mounts" brings in ${source}, which Dev Containers keeps out of a container`);
  }
  return filled;
}
function portOf(entry) {
  const port = typeof entry === "string" && /^\d+$/.test(entry) ? Number(entry) : entry;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Unsupported(`"forwardPorts" holds ${JSON.stringify(entry)}, and only a port number is forwarded`);
  }
  return port;
}
function commandOf(value) {
  if (value === undefined) {
    return null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    return value;
  }
  if (Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string")) {
    return value;
  }
  throw new Unsupported('"postCreateCommand" is neither one line nor a program with its arguments');
}
function buildOf(value, file) {
  if (value === undefined) {
    return { build: null, ignored: [] };
  }
  if (!isRecord(value)) {
    throw new Unsupported('"build" is not a list of names');
  }
  if (!isEmpty(value.target)) {
    throw new Unsupported('it needs "build.target", which is not supported yet');
  }
  const dockerfile = textOf(value.dockerfile, "build.dockerfile");
  const ignored = Object.keys(value).filter((key) => !READ_OF_BUILD.includes(key) && key !== "target").map((key) => `build.${key}`);
  if (dockerfile === null) {
    return { build: null, ignored };
  }
  return {
    build: {
      dockerfile: fromProject(file, dockerfile),
      context: fromProject(file, textOf(value.context, "build.context") ?? "."),
      args: variablesOf(value.args, "build.args")
    },
    ignored
  };
}
function readDevcontainer(text, place) {
  try {
    return { ok: true, value: read(text, place) };
  } catch (e) {
    if (e instanceof Unsupported) {
      return { ok: false, reason: e.message };
    }
    return { ok: false, reason: "it is no JSON" };
  }
}
function read(text, { file, folder }) {
  const json = parseJsonc(text);
  if (!isRecord(json)) {
    throw new Unsupported("it is no JSON");
  }
  const needed = NEEDED.filter((key) => !isEmpty(json[key]));
  if (needed.length > 0) {
    throw new Unsupported(`it needs ${needed.map((key) => `"${key}"`).join(", ")}, which ${needed.length === 1 ? "is" : "are"} not supported yet`);
  }
  const { build, ignored } = buildOf(json.build, file);
  const image = textOf(json.image, "image");
  if (image === null && build === null) {
    throw new Unsupported('it names no "image" and no "build.dockerfile"');
  }
  const base = baseName(folder);
  const mount = textOf(json.workspaceMount, "workspaceMount");
  const given = textOf(json.workspaceFolder, "workspaceFolder");
  if (mount !== null && given === null) {
    throw new Unsupported('it has a "workspaceMount" and no "workspaceFolder"');
  }
  if (mount === null && folder.includes(",")) {
    throw new Unsupported("the project folder has a comma in its name, which the engine cannot mount");
  }
  const local = { localWorkspaceFolder: folder, localWorkspaceFolderBasename: base };
  const workspaceFolder = given === null ? `/workspaces/${base}` : filled(given, local);
  const known = { ...local, containerWorkspaceFolder: workspaceFolder, containerWorkspaceFolderBasename: baseName(workspaceFolder) };
  const fill = (value) => filled(value, known);
  const command = commandOf(json.postCreateCommand);
  if (json.mounts !== undefined && !Array.isArray(json.mounts)) {
    throw new Unsupported('"mounts" is not a list');
  }
  if (json.forwardPorts !== undefined && !Array.isArray(json.forwardPorts)) {
    throw new Unsupported('"forwardPorts" is not a list');
  }
  return {
    name: textOf(json.name, "name"),
    image: build === null ? image : null,
    build,
    workspaceFolder,
    workspaceMount: mount === null ? `type=bind,source=${folder},target=/workspaces/${base}` : mountOf(mount, fill),
    mounts: (json.mounts ?? []).map((entry) => mountOf(entry, fill)),
    containerEnv: Object.fromEntries(Object.entries(variablesOf(json.containerEnv, "containerEnv")).map(([key, value]) => [key, fill(value)])),
    remoteUser: textOf(json.remoteUser, "remoteUser"),
    forwardPorts: [...new Set((json.forwardPorts ?? []).map(portOf))],
    postCreateCommand: typeof command === "string" ? fill(command) : command?.map(fill) ?? null,
    ignored: [...Object.keys(json).filter((key) => !READ.includes(key) && !NEEDED.includes(key) && !key.startsWith("$")), ...ignored].toSorted()
  };
}
function filled(text, known) {
  return text.replace(/\$\{([^}]*)\}/g, (_whole, name) => {
    const value = known[name];
    if (value === undefined) {
      throw new Unsupported(`it uses \${${name}}, which is not supported yet`);
    }
    return value;
  });
}
// packages/devcontainer/src/names.ts
var FIRST_PORT = 44000;
var PORT_BLOCKS = 500;
var PORTS = 10;
async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function namesOf(folder) {
  const last = folder.split(/[\\/]/).findLast((part) => part !== "") ?? "";
  const readable = last.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "") || "project";
  const digest = (await sha256(folder)).slice(0, 8);
  const container = `ruimte-devcontainer-${readable}-${digest}`;
  const first = FIRST_PORT + Number.parseInt(digest, 16) % PORT_BLOCKS * PORTS;
  return {
    container,
    image: container,
    machineVolume: `${container}-machine`,
    loginVolume: `${container}-logins`,
    ports: { first, last: first + PORTS - 1 }
  };
}
// packages/devcontainer/src/steps.ts
var MACHINE_FOLDER = "/opt/ruimte";
var STATE_FOLDER = "/var/lib/ruimte";
var LOGIN_FOLDER = "/var/lib/ruimte-logins";
var MADE_FROM_LABEL = "app.ruimte.devcontainer";
var CREATED_MARK = "/var/lib/ruimte-container/post-create";
var LOGIN_FOLDERS = {
  CLAUDE_CONFIG_DIR: `${LOGIN_FOLDER}/claude`,
  CODEX_HOME: `${LOGIN_FOLDER}/codex`,
  GROK_HOME: `${LOGIN_FOLDER}/grok`,
  GEMINI_HOME: `${LOGIN_FOLDER}/gemini`
};
var PULL = 'docker image inspect "$0" >/dev/null 2>&1 || exec docker pull "$0"';
var CREATE = [
  `if [ "$(docker container inspect -f '{{ index .Config.Labels "${MADE_FROM_LABEL}" }}' "$0" 2>/dev/null)" = "$1" ]; then exit 0; fi`,
  'docker rm -f "$0" >/dev/null 2>&1',
  "shift",
  'exec docker "$@"'
].join(`
`);
var STAY_UP = "while sleep 1000; do :; done";
var PREPARE = [
  "set -e",
  "owner=${1:-$(stat -c %u /proc/1)}",
  `mkdir -p ${STATE_FOLDER}/home ${Object.values(LOGIN_FOLDERS).join(" ")} ${CREATED_MARK.slice(0, CREATED_MARK.lastIndexOf("/"))} /usr/local/bin`,
  `chown -R "$owner" ${STATE_FOLDER} ${LOGIN_FOLDER} ${CREATED_MARK.slice(0, CREATED_MARK.lastIndexOf("/"))}`,
  `ln -sf ${MACHINE_FOLDER}/ruimte /usr/local/bin/ruimte`
].join(`
`);
var POST_CREATE = '[ -e "$0" ] || { "$@" && : > "$0"; }';
var RUN_MACHINE = `exec ruimte --no-lan --direct-ports "$0" --direct-host-address 127.0.0.1 >>${STATE_FOLDER}/machine.log 2>&1`;
function docker(...args) {
  return { command: "docker", args };
}
function sh(script, ...args) {
  return { command: "sh", args: ["-c", script, ...args] };
}
function imageStep(devcontainer, names) {
  const { build, image } = devcontainer;
  if (build === null) {
    return { title: `Pull ${image ?? ""}, unless it is here already`, spawn: sh(PULL, image ?? "") };
  }
  return {
    title: `Build the image from ${build.dockerfile}`,
    spawn: docker("build", "--tag", names.image, "--file", build.dockerfile, ...Object.entries(build.args).flatMap(([name, value]) => ["--build-arg", `${name}=${value}`]), build.context)
  };
}
function createArgs(devcontainer, names, origin, label) {
  const { first, last } = names.ports;
  const env = { ...devcontainer.containerEnv, RUIMTE_HOME: `${STATE_FOLDER}/home`, RUIMTE_LABEL: label, ...LOGIN_FOLDERS };
  return [
    "--init",
    "--workdir",
    devcontainer.workspaceFolder,
    "--mount",
    devcontainer.workspaceMount,
    "--mount",
    `type=volume,source=${names.machineVolume},target=${STATE_FOLDER}`,
    "--mount",
    `type=volume,source=${names.loginVolume},target=${LOGIN_FOLDER}`,
    "--mount",
    `type=bind,source=${origin.folder},target=${MACHINE_FOLDER},readonly`,
    ...devcontainer.mounts.flatMap((mount) => ["--mount", mount]),
    "--publish",
    `127.0.0.1:${first}-${last}:${first}-${last}/udp`,
    ...devcontainer.forwardPorts.flatMap((port) => ["--publish", `127.0.0.1:${port}:${port}`]),
    ...Object.entries(env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
    "--entrypoint",
    "/bin/sh",
    devcontainer.build === null ? devcontainer.image ?? "" : names.image,
    "-c",
    STAY_UP
  ];
}
async function describeStart({ devcontainer, names, origin, label, fingerprint }) {
  const { container } = names;
  const as = devcontainer.remoteUser === null ? [] : ["--user", devcontainer.remoteUser];
  const create = createArgs(devcontainer, names, origin, label);
  const madeFrom = (await sha256(JSON.stringify([create, fingerprint]))).slice(0, 32);
  const command = devcontainer.postCreateCommand;
  return {
    steps: [
      origin.step,
      imageStep(devcontainer, names),
      {
        title: `Create the container ${container}, unless it is there as described`,
        spawn: sh(CREATE, container, madeFrom, "create", "--name", container, "--label", `${MADE_FROM_LABEL}=${madeFrom}`, ...create)
      },
      { title: "Start the container", spawn: docker("start", container) },
      {
        title: "Prepare the container for Ruimte",
        spawn: docker("exec", "--user", "0", container, "sh", "-c", PREPARE, "sh", ...devcontainer.remoteUser === null ? [] : [devcontainer.remoteUser])
      },
      ...command === null ? [] : [
        {
          title: "Run postCreateCommand, once per container",
          spawn: docker("exec", ...as, container, "sh", "-c", POST_CREATE, CREATED_MARK, ...typeof command === "string" ? ["sh", "-c", command] : command)
        }
      ],
      { title: "Check that Ruimte runs in the container", spawn: docker("exec", ...as, container, "ruimte", "--version") },
      {
        title: "Start Ruimte in the container",
        spawn: docker("exec", "--detach", ...as, "--env", "RUIMTE_BROKER_URL", "--env", "RUIMTE_BROKER_ADVERTISE_URL", container, "sh", "-c", RUN_MACHINE, `${names.ports.first}-${names.ports.last}`)
      }
    ],
    inside: docker("exec", ...as, container),
    folder: devcontainer.workspaceFolder,
    fingerprint
  };
}

// packages/devcontainer/src/project.ts
async function findDevcontainer(folder, readText) {
  for (const file of DEVCONTAINER_FILES) {
    const text = await readText(file);
    if (text.ok) {
      return { file, text: text.value, read: readDevcontainer(text.value, { file, folder }) };
    }
  }
  return null;
}
async function fingerprintOf(found, devcontainer, readText) {
  const named = devcontainer.build === null ? [] : [devcontainer.build.dockerfile];
  const texts = await Promise.all(named.map(async (path) => {
    const text = await readText(path);
    if (!text.ok) {
      throw new Error(`${found.file} names ${path}, which cannot be read: ${text.error.message}`);
    }
    return [path, text.value];
  }));
  return sha256(JSON.stringify([[found.file, found.text], ...texts]));
}
async function describeDevcontainer({ folder, found, devcontainer, label, origin, readText }) {
  return describeStart({
    devcontainer,
    names: await namesOf(folder),
    origin,
    label,
    fingerprint: await fingerprintOf(found, devcontainer, readText)
  });
}
// extensions/devcontainers/server/index.ts
var import_server = __toESM(require_server(), 1);
var SOURCE = "devcontainer";
var CANDIDATE = "devcontainer";
function readerOf(project) {
  const { files } = import_server.inProject(project);
  return (path) => files.readText(path);
}
import_server.defineMachineSource({
  id: SOURCE,
  title: "Dev Containers",
  async list(project) {
    const found = await findDevcontainer(project.folder, readerOf(project));
    if (found === null) {
      return [];
    }
    const title = (found.read.ok ? found.read.value.name : null) ?? project.name;
    const place = found.read.ok ? (await namesOf(project.folder)).container : `Cannot start ${found.file}: ${found.read.reason}`;
    return [{ id: CANDIDATE, title, place: place.slice(0, 200), running: false }];
  },
  async start(candidate, { project, report }) {
    const found = await findDevcontainer(project.folder, readerOf(project));
    if (found === null) {
      throw new Error("This project has no devcontainer.json anymore");
    }
    report(`Reading ${found.file}`);
    if (!found.read.ok) {
      throw new Error(`Dev Containers cannot start ${found.file}: ${found.read.reason}`);
    }
    const devcontainer = found.read.value;
    if (devcontainer.ignored.length > 0) {
      const ignored = `Ignoring what Dev Containers does not read in ${found.file}: ${devcontainer.ignored.join(", ")}`;
      report(ignored);
      import_server.log.info(ignored);
    }
    const runtime = await import_server.machine.linuxRuntime();
    if (!runtime.ok) {
      throw new Error(runtime.error.message);
    }
    const origin = { step: runtime.value.step, folder: runtime.value.folder };
    return describeDevcontainer({ folder: project.folder, found, devcontainer, label: candidate.title, origin, readText: readerOf(project) });
  }
});
export {
  CANDIDATE,
  SOURCE
};
