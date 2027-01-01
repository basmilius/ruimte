import { describe, expect, test } from 'bun:test';
import type { NetworkInterfaceInfo } from 'node:os';
import { lanAddresses, outboundAddresses } from './lan-addresses.ts';

function ipv4(address: string, internal = false): NetworkInterfaceInfo {
    return {
        address,
        netmask: '255.255.255.0',
        family: 'IPv4',
        mac: '00:00:00:00:00:00',
        internal,
        cidr: `${address}/24`
    };
}

function ipv6(address: string): NetworkInterfaceInfo {
    return {
        address,
        netmask: 'ffff:ffff:ffff:ffff::',
        family: 'IPv6',
        mac: '00:00:00:00:00:00',
        internal: false,
        cidr: `${address}/64`,
        scopeid: 0
    };
}

describe('lanAddresses', () => {
    test('the local network first, then a tailnet, and nothing a client elsewhere cannot reach', () => {
        expect(
            lanAddresses({
                lo0: [ipv4('127.0.0.1', true)],
                utun4: [ipv4('100.101.102.103')],
                en0: [ipv4('192.168.1.20'), ipv6('fd00::20')],
                en1: [ipv4('10.0.0.5'), ipv4('169.254.10.10')],
                en2: [ipv4('172.20.0.4'), ipv4('172.32.0.4'), ipv4('203.0.113.9')],
                docker0: [ipv4('172.17.0.1')],
                'br-3f2a': [ipv4('172.18.0.1')],
                bridge100: [ipv4('192.168.64.1')],
                vethab12: [ipv4('10.1.0.1')],
                'kube-ipvs0': [ipv4('10.233.0.1'), ipv4('10.233.0.3')],
                tunl0: [ipv4('10.234.5.1')],
                cali1a2b3c4d5e6: [ipv4('10.234.5.2')]
            })
        ).toEqual(['192.168.1.20', '10.0.0.5', '172.20.0.4', '100.101.102.103']);
    });

    test('one address on two interfaces is tried once, and a machine without a network has none', () => {
        expect(lanAddresses({ en0: [ipv4('192.168.1.20')], en5: [ipv4('192.168.1.20')] })).toEqual(['192.168.1.20']);
        expect(lanAddresses({ lo0: [ipv4('127.0.0.1', true)] })).toEqual([]);
    });
});

describe('outboundAddresses', () => {
    test('every address a connection may leave from, without loopback, link-local and container bridges', () => {
        expect(
            outboundAddresses({
                lo0: [ipv4('127.0.0.1', true)],
                en0: [ipv4('192.168.1.20'), ipv6('2001:db8::20'), ipv6('fe80::1')],
                awdl0: [ipv6('fe80::2')],
                en5: [ipv4('169.254.10.1')],
                utun3: [ipv4('100.64.0.2')],
                docker0: [ipv4('172.17.0.1')]
            })
        ).toEqual(['192.168.1.20', '2001:db8::20', '100.64.0.2']);
    });
});
