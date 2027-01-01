import { describe, expect, test } from 'bun:test';
import { agentAddressProblem, normalizeUrl } from './browser-url.ts';

describe('the address of a page', () => {
    test('gets a scheme when it has none: http for a local host, https for the rest', () => {
        expect(normalizeUrl('localhost:3000/demo')).toBe('http://localhost:3000/demo');
        expect(normalizeUrl('192.168.1.5:8080')).toBe('http://192.168.1.5:8080');
        expect(normalizeUrl('[::1]:5173/demo')).toBe('http://[::1]:5173/demo');
        expect(normalizeUrl('[FE80::1]')).toBe('http://[FE80::1]');
        expect(normalizeUrl('  example.com/a ')).toBe('https://example.com/a');
        expect(normalizeUrl('')).toBe('about:blank');
    });

    test('reads a name with a port as a host, never as a scheme', () => {
        expect(normalizeUrl('mac-mini.local:3000')).toBe('http://mac-mini.local:3000');
        expect(normalizeUrl('app.localhost:3000/demo')).toBe('http://app.localhost:3000/demo');
        expect(normalizeUrl('mac-mini:8080')).toBe('http://mac-mini:8080');
        expect(normalizeUrl('example.com:8443/a')).toBe('https://example.com:8443/a');
    });

    test('takes a query or a fragment right after the host', () => {
        expect(normalizeUrl('localhost:3000?x=1')).toBe('http://localhost:3000?x=1');
        expect(normalizeUrl('localhost#top')).toBe('http://localhost#top');
        expect(normalizeUrl('example.com?q=localhost:3000')).toBe('https://example.com?q=localhost:3000');
    });

    test('keeps the scheme it has', () => {
        expect(normalizeUrl('about:blank')).toBe('about:blank');
        expect(normalizeUrl('data:text/html,hello')).toBe('data:text/html,hello');
        expect(normalizeUrl('mailto:bas@example.com')).toBe('mailto:bas@example.com');
        expect(normalizeUrl('http://example.com')).toBe('http://example.com');
        expect(normalizeUrl('file:///etc/hosts')).toBe('file:///etc/hosts');
    });

    test('is open to an agent when it is a web address or the blank page', () => {
        expect(agentAddressProblem('https://example.com')).toBeNull();
        expect(agentAddressProblem('http://localhost:3000')).toBeNull();
        expect(agentAddressProblem('about:blank')).toBeNull();
        expect(agentAddressProblem('file:///etc/hosts')).toBe('scheme');
        expect(agentAddressProblem('javascript:alert(1)')).toBe('scheme');
        expect(agentAddressProblem('https://')).toBe('invalid');
    });
});
