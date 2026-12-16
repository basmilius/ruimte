import { expect, test } from 'bun:test';
import { EndpointInfoSchema } from './auth.ts';
import { DirectChallengeFrameSchema, DirectVerdictFrameSchema } from './direct.ts';
import { PROTOCOL_VERSION, acceptsOfferedProtocol, protocolMismatch, protocolOfRefusal, protocolRefusalReason } from './protocol.ts';

test.each([
    [3, 3, null],
    [2, 3, 'daemon-older'],
    [4, 3, 'daemon-newer'],
    [undefined, 1, 'daemon-older']
] as const)('a daemon on version %p against a client on %p is %p', (daemon, client, mismatch) => {
    expect(protocolMismatch(daemon, client)).toBe(mismatch);
});

test('the daemon takes its own version and a socket that offers none', () => {
    expect(acceptsOfferedProtocol(String(PROTOCOL_VERSION))).toBe(true);
    expect(acceptsOfferedProtocol(null)).toBe(true);
    expect(acceptsOfferedProtocol('2', 1)).toBe(false);
    expect(acceptsOfferedProtocol('nonsense', 1)).toBe(false);
});

test('the close reason carries the daemon version and reads back', () => {
    expect(protocolOfRefusal(protocolRefusalReason(7))).toBe(7);
    expect(protocolOfRefusal('Access revoked')).toBeNull();
});

test('an endpoint.info and a challenge from before versions still parse', () => {
    const info = { id: 'd', label: 'Mac', platform: 'darwin', version: '0.1.0', reachability: 'loopback', authenticated: true };
    expect(EndpointInfoSchema.parse(info).protocol).toBeUndefined();
    const challenge = { type: 'direct.challenge', challenge: 'c', daemon: { id: 'd', publicKey: 'k', signature: 's' } };
    expect(DirectChallengeFrameSchema.parse(challenge).protocol).toBeUndefined();
    expect(DirectVerdictFrameSchema.parse({ type: 'direct.refused', reason: 'no', protocol: 2 })).toEqual({
        type: 'direct.refused',
        reason: 'no',
        protocol: 2
    });
});
