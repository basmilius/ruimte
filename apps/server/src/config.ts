import { hostname } from 'node:os';
import { parseArgs } from 'node:util';
import { RUIMTE_SESSION_VARIABLES } from '@adecore/agents/host';
import { DEFAULT_STUN_SERVER, brokerUrlProblem, type BrokerOverride } from '@ruimte/pulsar';
import { DEFAULT_PORT, ruimteHome } from '@ruimte/service/runtime';
import { MCP_URL_VARIABLE } from './ruimte-mcp.ts';

const COMMANDS = ['serve', 'login', 'logout', 'join', 'status', 'extension', 'service', 'closed-lid', 'notify', 'voice', 'version'] as const;
type Command = (typeof COMMANDS)[number];

function isCommand(value: string): value is Command {
    return (COMMANDS as readonly string[]).includes(value);
}

export interface ServerConfig {
    host: string;
    port: number;
    home: string;
    // Whether to put the status hooks into the CLIs' settings files at startup.
    installHooks: boolean;
    // What this daemon calls itself towards clients.
    label: string;
    // Whether the daemon may ask LiteLLM for the price table; off leaves it on the bundled snapshot.
    priceFetch: boolean;
    // Whether the daemon may ask the address book for newer model catalogs; off leaves the shipped ones.
    modelFetch: boolean;
    // The STUN servers a direct connection gathers its public address from; empty announces the interfaces only.
    stun: string[];
    // The UDP ports a direct connection binds, for a firewall or a container that publishes a fixed range.
    directPorts: [number, number] | null;
    // Addresses announced as candidates on top of the interfaces, such as the one a container is published on.
    directHostAddresses: string[];
    // A broker forced by `--broker`, `--no-broker` or `RUIMTE_BROKER_URL`; null leaves it to the machine's setting and then the default.
    broker: BrokerOverride;
    // The broker URL clients are told to dial, when it is not the one this machine dials (a container reaching the host by another name).
    brokerAdvertise: string | null;
    // The port of the door on the local network (`src/pulsar/lan-door.ts`); 0 lets the system pick one.
    lanPort: number;
    // `--no-lan`: the door stays closed whatever the machine's setting says.
    lanDoorOff: boolean;
    // The port of the listener for external MCP clients (`src/tunnels`), on loopback and only while a person turned the MCP on; 0 lets the system pick one.
    externalPort: number;
    // Started by the background service (`RUIMTE_SERVICE=1` in its definition), which starts it again when it exits.
    underService: boolean;
    // `--host-role`: the quiet machine of a desktop app in machine mode `none` (`src/host-role.ts`).
    hostRole: boolean;
    // `login` puts it on an account with a code; `join` signs it onto the account whoever started it names; `status` says how the running daemon is reached;
    // `service` installs, removes or reports the background service; `closed-lid` installs or removes the sudoers rule behind keep awake
    // with the lid closed; `notify` raises a notification; `voice` sets the key of Voice run by the daemon; `version` prints the version.
    command: Command;
    // What follows the command: the words of `extension` and `notify`, and the action of `service` followed by the daemon flags its service runs with.
    args: string[];
    // `notify --node`: the node the notification opens.
    node?: string;
    // `status --json`: the answer as JSON for a script or an agent; `status --check`: check how others reach the machine first.
    json?: true;
    check?: true;
}

/*
 * What a session hands its shell. A daemon started from inside another daemon's terminal inherits
 * them, and its own sessions and usage probes would then report into that other daemon's node.
 */
const SESSION_VARIABLES = [...RUIMTE_SESSION_VARIABLES, MCP_URL_VARIABLE];

/** Removes the variables of a session this process was started from; a daemon never belongs to one. */
export function forgetInheritedSession(env: Record<string, string | undefined>): void {
    for (const name of SESSION_VARIABLES) {
        delete env[name];
    }
}

const DEFAULT_HOST = '127.0.0.1';

/* The ` --port N` a command a person copies needs, empty on the default port. */
export function portFlag(port: number): string {
    return port === DEFAULT_PORT ? '' : ` --port ${port}`;
}

// The door on the local network listens this far above the daemon's port: 4220 beside 4210, 4221 beside a dev daemon on 4211.
export const LAN_PORT_OFFSET = 10;

// The external MCP listener sits above the door: 4230 beside 4210, 4231 beside a dev daemon on 4211.
export const EXTERNAL_PORT_OFFSET = 20;

/* 0, so the system picks one, where that port does not exist or the daemon's own is one the system picked. */
function portAbove(port: number, offset: number): number {
    return port === 0 || port + offset > 65535 ? 0 : port + offset;
}

/* The system picks one where a flag gave that port to the door. */
function defaultExternalPort(port: number, lanPort: number): number {
    const above = portAbove(port, EXTERNAL_PORT_OFFSET);
    return above === lanPort ? 0 : above;
}

/* `4330-4339` as the first and last port; one port on its own is a range of one. */
export function parsePortRange(value: string): [number, number] {
    const [first, last = first] = value.split('-').map((part) => Number(part.trim()));
    const valid = (port: number | undefined): port is number => port !== undefined && Number.isInteger(port) && port > 0 && port <= 65535;
    if (!valid(first) || !valid(last) || last < first) {
        throw new Error(`Invalid --direct-ports: ${value}`);
    }
    return [first, last];
}

/* A broker URL, or null for nothing at all; an empty value is nothing, so compose can pass an unset variable through. */
function parseBrokerUrl(value: string | undefined, flag: string): string | null {
    const trimmed = value?.trim() ?? '';
    if (trimmed === '') {
        return null;
    }
    const problem = brokerUrlProblem(trimmed);
    if (problem !== null) {
        throw new Error(`Invalid ${flag}: ${trimmed} (${problem})`);
    }
    return trimmed;
}

/* `--no-broker` and the word `off` turn the broker off whatever the machine's setting says; a URL picks one. */
function parseBrokerOverride(noBroker: boolean, value: string | undefined): BrokerOverride {
    if (noBroker || value?.trim().toLowerCase() === 'off') {
        return { mode: 'off' };
    }
    const url = parseBrokerUrl(value, '--broker');
    return url === null ? null : { mode: 'custom', url };
}

export function parseServerArgs(argv: string[], env: Record<string, string | undefined> = process.env): ServerConfig {
    // Everything after `extension` belongs to that CLI, whose flags it parses itself, not this.
    const cli = argv[0] === 'extension';
    const { values, positionals } = parseArgs({
        args: cli ? argv.slice(0, 1) : argv,
        options: {
            host: { type: 'string', default: DEFAULT_HOST },
            port: { type: 'string', default: String(DEFAULT_PORT) },
            'no-hooks': { type: 'boolean', default: false },
            label: { type: 'string' },
            'no-price-fetch': { type: 'boolean', default: false },
            'no-model-fetch': { type: 'boolean', default: false },
            stun: { type: 'string', multiple: true, default: [] },
            'no-stun': { type: 'boolean', default: false },
            'direct-ports': { type: 'string' },
            'direct-host-address': { type: 'string', multiple: true, default: [] },
            broker: { type: 'string' },
            'no-broker': { type: 'boolean', default: false },
            'broker-advertise': { type: 'string' },
            'lan-port': { type: 'string' },
            'no-lan': { type: 'boolean', default: false },
            'external-port': { type: 'string' },
            'host-role': { type: 'boolean', default: false },
            node: { type: 'string' },
            json: { type: 'boolean', default: false },
            check: { type: 'boolean', default: false },
            version: { type: 'boolean', short: 'v', default: false }
        },
        strict: true,
        allowPositionals: true
    });
    const command = values.version ? 'version' : (positionals[0] ?? 'serve');
    if (!isCommand(command)) {
        throw new Error(`Unknown command: ${command}`);
    }
    // The flags after `service install` are the ones the service runs the daemon with, so they are kept as written.
    const service = command === 'service';
    if (service && (argv[0] !== 'service' || positionals.length !== 2)) {
        throw new Error('Usage: ruimte service install|uninstall|status [machine flags]');
    }

    if (values.node !== undefined && command !== 'notify') {
        throw new Error('--node only goes with notify');
    }

    if ((values.json || values.check) && command !== 'status') {
        throw new Error('--json and --check only go with status');
    }

    if (command === 'voice' && positionals.length !== 3) {
        throw new Error('Usage: ruimte voice key set|clear|status');
    }

    if (command === 'join' && positionals.length !== 2) {
        throw new Error('Usage: ruimte join <account id>');
    }

    if (command === 'closed-lid' && positionals.length !== 2) {
        throw new Error('Usage: ruimte closed-lid install|remove');
    }

    const port = Number(values.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid --port: ${values.port}`);
    }
    const lanPort = values['lan-port'] === undefined ? portAbove(port, LAN_PORT_OFFSET) : Number(values['lan-port']);
    if (!Number.isInteger(lanPort) || lanPort < 0 || lanPort > 65535 || (lanPort !== 0 && lanPort === port)) {
        throw new Error(`Invalid --lan-port: ${values['lan-port']}`);
    }

    const externalPort = values['external-port'] === undefined ? defaultExternalPort(port, lanPort) : Number(values['external-port']);
    if (
        !Number.isInteger(externalPort) ||
        externalPort < 0 ||
        externalPort > 65535 ||
        (externalPort !== 0 && (externalPort === port || externalPort === lanPort))
    ) {
        throw new Error(`Invalid --external-port: ${values['external-port']}`);
    }

    const hostRole = values['host-role'];

    // The host role reaches nobody but the app beside it, whatever else the flags or the environment say.
    return {
        host: hostRole ? DEFAULT_HOST : values.host,
        port,
        home: ruimteHome(env),
        installHooks: !values['no-hooks'] && !hostRole,
        label: values.label ?? env.RUIMTE_LABEL ?? hostname(),
        priceFetch: !values['no-price-fetch'],
        modelFetch: !values['no-model-fetch'],
        stun: values['no-stun'] ? [] : values.stun.length > 0 ? values.stun : [DEFAULT_STUN_SERVER],
        directPorts: values['direct-ports'] === undefined ? null : parsePortRange(values['direct-ports']),
        directHostAddresses: values['direct-host-address'],
        broker: hostRole ? { mode: 'off' } : parseBrokerOverride(values['no-broker'], values.broker ?? env.RUIMTE_BROKER_URL),
        brokerAdvertise: hostRole ? null : parseBrokerUrl(values['broker-advertise'] ?? env.RUIMTE_BROKER_ADVERTISE_URL, '--broker-advertise'),
        lanPort,
        lanDoorOff: values['no-lan'] || hostRole,
        externalPort,
        underService: env.RUIMTE_SERVICE === '1',
        hostRole,
        command,
        args: cli || service ? argv.slice(1) : positionals.slice(1),
        ...(values.node === undefined ? {} : { node: values.node }),
        ...(values.json ? { json: true as const } : {}),
        ...(values.check ? { check: true as const } : {})
    };
}
