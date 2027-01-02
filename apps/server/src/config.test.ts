import { describe, expect, test } from 'bun:test';
import { forgetInheritedSession, parseServerArgs } from './config.ts';

describe('forgetInheritedSession', () => {
    test('drops the session variables and keeps the rest', () => {
        const env: Record<string, string | undefined> = {
            RUIMTE_HOOK_URL: 'http://127.0.0.1:4210/hooks',
            RUIMTE_HOOK_TOKEN: 'hook',
            RUIMTE_CONTEXT_URL: 'http://127.0.0.1:4210/context',
            RUIMTE_CONTEXT_TOKEN: 'context',
            RUIMTE_MCP_URL: 'http://127.0.0.1:4210/mcp',
            RUIMTE_SESSION_ID: 'node-1',
            RUIMTE_HOME: '/tmp/ruimte-dev',
            RUIMTE_LABEL: 'box',
            PATH: '/usr/bin'
        };
        forgetInheritedSession(env);
        expect(env).toEqual({ RUIMTE_HOME: '/tmp/ruimte-dev', RUIMTE_LABEL: 'box', PATH: '/usr/bin' });
    });
});

describe('parseServerArgs', () => {
    test('asks the default server for STUN unless --stun or --no-stun says otherwise', () => {
        expect(parseServerArgs([], {}).stun).toEqual(['stun:stun.cloudflare.com:3478']);
        expect(parseServerArgs(['--stun', 'stun:a.example.com:3478'], {}).stun).toEqual(['stun:a.example.com:3478']);
        expect(parseServerArgs(['--no-stun'], {}).stun).toEqual([]);
    });

    test('reads --host and --port', () => {
        const config = parseServerArgs(['--host', '0.0.0.0', '--port', '5000'], {});
        expect(config.host).toBe('0.0.0.0');
        expect(config.port).toBe(5000);
        expect(config.home.endsWith('.ruimte')).toBe(true);
    });

    test('reads the endpoint flags and the commands', () => {
        const config = parseServerArgs(['status', '--label', 'box'], {});
        expect(config.command).toBe('status');
        expect(config.label).toBe('box');
        expect(parseServerArgs([], { RUIMTE_LABEL: 'named' }).label).toBe('named');
        expect(() => parseServerArgs(['dance'], {})).toThrow('Unknown command');
        expect(() => parseServerArgs(['context', 'read', 'abc'], {})).toThrow('Unknown command');
        expect(parseServerArgs(['--version'], {}).command).toBe('version');
        expect(parseServerArgs(['service', 'install', '--port', '4300', '--no-broker'], {})).toMatchObject({
            command: 'service',
            port: 4300,
            args: ['install', '--port', '4300', '--no-broker']
        });
        expect(() => parseServerArgs(['service'], {})).toThrow('Usage: ruimte service');
        expect(parseServerArgs(['closed-lid', 'install', '--port', '4211'], {})).toMatchObject({ command: 'closed-lid', args: ['install'], port: 4211 });
        expect(() => parseServerArgs(['closed-lid'], {})).toThrow('Usage: ruimte closed-lid');
        expect(parseServerArgs(['voice', 'key', 'set'], {})).toMatchObject({ command: 'voice', args: ['key', 'set'] });
        // A key given as an argument would stay in the shell's history, so the command refuses one without echoing it.
        expect(() => parseServerArgs(['voice', 'key', 'set', 'sk-test-in-history'], {})).toThrow(/^Usage: ruimte voice key set\|clear\|status$/);
        expect(parseServerArgs(['notify', '--node', 'chat-1', 'Build', 'done'], {})).toMatchObject({
            command: 'notify',
            node: 'chat-1',
            args: ['Build', 'done']
        });
        expect(() => parseServerArgs(['status', '--node', 'chat-1'], {})).toThrow('--node only goes with notify');
        expect(parseServerArgs(['status', '--json', '--check'], {})).toMatchObject({ command: 'status', json: true, check: true });
        expect(parseServerArgs(['status'], {}).json).toBeUndefined();
        expect(parseServerArgs(['join', 'account-1'], {})).toMatchObject({ command: 'join', args: ['account-1'] });
        expect(() => parseServerArgs(['join'], {})).toThrow('Usage: ruimte join <account id>');
        expect(() => parseServerArgs(['login', '--json'], {})).toThrow('--json and --check only go with status');
        expect(() => parseServerArgs(['--port', '1', 'service', 'install'], {})).toThrow('Usage: ruimte service');
        expect(parseServerArgs(['extension', 'pack', '--port=1'], {})).toMatchObject({ command: 'extension', args: ['pack', '--port=1'] });
    });

    test('the door on the local network listens ten ports above the daemon unless a flag says otherwise', () => {
        expect(parseServerArgs([], {})).toMatchObject({ lanPort: 4220, lanDoorOff: false });
        expect(parseServerArgs(['--port', '4211'], {}).lanPort).toBe(4221);
        expect(parseServerArgs(['--port', '0'], {}).lanPort).toBe(0);
        expect(parseServerArgs(['--port', '65530'], {}).lanPort).toBe(0);
        expect(parseServerArgs(['--lan-port', '5000'], {}).lanPort).toBe(5000);
        expect(parseServerArgs(['--no-lan'], {}).lanDoorOff).toBe(true);
        expect(() => parseServerArgs(['--lan-port', '4210'], {})).toThrow('Invalid --lan-port');
        expect(() => parseServerArgs(['--lan-port', 'door'], {})).toThrow('Invalid --lan-port');
    });

    test('the listener for external clients listens twenty ports above the daemon, and lets the system pick where the door took that port', () => {
        expect(parseServerArgs([], {}).externalPort).toBe(4230);
        expect(parseServerArgs(['--lan-port', '4230'], {})).toMatchObject({ lanPort: 4230, externalPort: 0 });
        expect(() => parseServerArgs(['--lan-port', '4230', '--external-port', '4230'], {})).toThrow('Invalid --external-port: 4230');
    });

    test('no broker flag leaves it to the machine, and the flag or the environment forces one', () => {
        expect(parseServerArgs([], {})).toMatchObject({ broker: null, brokerAdvertise: null });
        // An unset compose variable arrives as an empty string, which says nothing either.
        expect(parseServerArgs([], { RUIMTE_BROKER_URL: '', RUIMTE_BROKER_ADVERTISE_URL: '' })).toMatchObject({ broker: null, brokerAdvertise: null });
        expect(
            parseServerArgs(['--broker', 'wss://broker.example.com'], {
                RUIMTE_BROKER_URL: 'ws://127.0.0.1:1',
                RUIMTE_BROKER_ADVERTISE_URL: 'ws://127.0.0.1:4400'
            })
        ).toMatchObject({ broker: { mode: 'custom', url: 'wss://broker.example.com' }, brokerAdvertise: 'ws://127.0.0.1:4400' });
        expect(parseServerArgs([], { RUIMTE_BROKER_URL: 'ws://host.docker.internal:4420' }).broker).toEqual({
            mode: 'custom',
            url: 'ws://host.docker.internal:4420'
        });
        expect(() => parseServerArgs(['--broker', 'https://broker.example.com'], {})).toThrow('Invalid --broker');
        expect(() => parseServerArgs(['--broker', 'ws://broker.example.com'], {})).toThrow('Invalid --broker');
        expect(() => parseServerArgs([], { RUIMTE_BROKER_ADVERTISE_URL: 'not a url' })).toThrow('Invalid --broker-advertise');
    });

    test('--no-broker and off turn the broker off, over a URL as well', () => {
        expect(parseServerArgs(['--no-broker'], {}).broker).toEqual({ mode: 'off' });
        expect(parseServerArgs(['--no-broker', '--broker', 'wss://broker.example.com'], {}).broker).toEqual({ mode: 'off' });
        expect(parseServerArgs([], { RUIMTE_BROKER_URL: 'off' }).broker).toEqual({ mode: 'off' });
        expect(parseServerArgs(['--broker', 'off'], {}).broker).toEqual({ mode: 'off' });
    });

    test('--host-role keeps the machine on loopback with no door, no broker and no hooks, whatever else is asked', () => {
        const config = parseServerArgs(
            ['--host-role', '--host', '0.0.0.0', '--broker', 'wss://broker.example.com', '--broker-advertise', 'wss://b.example.com'],
            {
                RUIMTE_BROKER_URL: 'wss://broker.example.com'
            }
        );

        expect(config.hostRole).toBe(true);
        expect(config.host).toBe('127.0.0.1');
        expect(config.broker).toEqual({ mode: 'off' });
        expect(config.brokerAdvertise).toBeNull();
        expect(config.lanDoorOff).toBe(true);
        expect(config.installHooks).toBe(false);
        expect(parseServerArgs([], {}).hostRole).toBe(false);
    });

    test('rejects a port that is not a number and an unknown flag', () => {
        expect(() => parseServerArgs(['--port', 'abc'], {})).toThrow('Invalid --port');
        expect(() => parseServerArgs(['--nope'], {})).toThrow();
    });
});
