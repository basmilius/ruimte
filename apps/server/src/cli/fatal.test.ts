import { describe, expect, test } from 'bun:test';
import { homeInUseMessage, isAddressInUse, portInUseMessage } from './fatal.ts';

describe('isAddressInUse', () => {
    test('reads the code Bun puts on a failed listen', () => {
        expect(isAddressInUse(Object.assign(new Error('Failed to start server. Is port 4210 in use?'), { code: 'EADDRINUSE' }))).toBe(true);
        expect(isAddressInUse(Object.assign(new Error('denied'), { code: 'EACCES' }))).toBe(false);
        expect(isAddressInUse(null)).toBe(false);
    });
});

describe('portInUseMessage', () => {
    test('another program', () => {
        expect(portInUseMessage(4210, null)).toBe('Port 4210 is in use by another program. Stop that program, or start Ruimte on a free port with --port.');
    });

    test('the background service', () => {
        const message = portInUseMessage(4210, { version: '0.4.0', service: true });
        expect(message).toStartWith('A Ruimte machine is already running on port 4210 (version 0.4.0, as the background service).\n');
        expect(message).toContain('`ruimte service status` checks on it');
        expect(message).toContain('`ruimte login` puts it on your account');
    });

    test('a machine started by hand does not point at the service', () => {
        const message = portInUseMessage(4210, { version: '0.4.0', service: false });
        expect(message).toStartWith('A Ruimte machine is already running on port 4210 (version 0.4.0).\n');
        expect(message).not.toContain('service status');
    });

    test('a machine that is still starting is not another program', () => {
        const message = portInUseMessage(4290, { version: '0.4.0', service: null, starting: true });
        expect(message).toStartWith('A Ruimte machine is already starting on port 4290 (version 0.4.0)');
        expect(message).toContain('`ruimte status --port 4290`');
        expect(message).not.toContain('another program');
    });

    test('another port rides along with every command', () => {
        const message = portInUseMessage(4290, { version: '0.4.0', service: true });
        expect(message).toContain('`ruimte service status --port 4290`');
        expect(message).toContain('`ruimte login --port 4290`');
        expect(message).toContain('`ruimte status --port 4290`');
    });
});

describe('homeInUseMessage', () => {
    test('names the port in the command that asks the machine that has the home', () => {
        const message = homeInUseMessage('/data', { pid: 812, port: 4300 }, { version: '0.4.0', service: false });
        expect(message).toStartWith('A Ruimte machine already uses /data on port 4300 (process 812, version 0.4.0).\n');
        expect(message).toContain('`ruimte status --port 4300`');
    });

    test('a holder that wrote nothing down yet', () => {
        expect(homeInUseMessage('/data', { pid: null, port: null }, null)).toStartWith('/data is in use by another process, which does not answer.');
    });
});
