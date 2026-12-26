import { describe, expect, test } from 'bun:test';
import type { NetworkInterfaceInfo } from 'node:os';
import { ipv6Routes, type SourceAddressLookup } from './ipv6-routes.ts';

function ipv6(address: string, internal = false): NetworkInterfaceInfo {
    return {
        address,
        netmask: 'ffff:ffff:ffff:ffff::',
        family: 'IPv6',
        mac: '00:00:00:00:00:00',
        internal,
        cidr: `${address}/64`,
        scopeid: 0
    };
}

const HOME = ['2001:db8:1:1::a', '2001:db8:1:1::b', '2001:db8:1:1::c', '2001:db8:1:1::d'];

/* A system that sends from `near` to a host in the home network and from `far` to any other. */
function system(far: string | null, near: string | null): SourceAddressLookup {
    return async (destination) => (destination.startsWith('2001:db8:1:1:') ? near : far);
}

describe('ipv6Routes', () => {
    test('one network keeps the source for a far client and the one for a client in it', async () => {
        const interfaces = { lo0: [ipv6('::1', true)], en0: [ipv6('fe80::1'), ...HOME.map((address) => ipv6(address))] };

        expect(await ipv6Routes(system(HOME[3]!, HOME[0]!), interfaces)).toEqual([HOME[0]!, HOME[3]!]);
        expect(await ipv6Routes(system(HOME[2]!, HOME[2]!), interfaces)).toEqual([HOME[2]!]);
    });

    test('every address of another network stays', async () => {
        const others = ['fd00:1:1:1::a', 'fd00:1:1:1::b', 'fd00:1:1:1::c', '2001:db8:1:2::a', '2001:db8::1:0:0:1'];

        expect(
            await ipv6Routes(system(HOME[3]!, HOME[0]!), { en0: HOME.map((address) => ipv6(address)), utun4: others.map((address) => ipv6(address)) })
        ).toEqual([HOME[0]!, HOME[3]!, ...others]);
    });

    test('a machine with two addresses offers both without asking the system', async () => {
        const asked: string[] = [];
        const lookup: SourceAddressLookup = async (destination) => {
            asked.push(destination);
            return HOME[0]!;
        };

        expect(await ipv6Routes(lookup, { en0: [ipv6(HOME[0]!), ipv6(HOME[1]!)] })).toBeNull();
        expect(asked).toEqual([]);
    });

    test.each<[string, SourceAddressLookup]>([
        ['a lookup that fails', () => Promise.reject(new Error('too many open files'))],
        ['no source for a far client', system(null, HOME[0]!)],
        ['no source for a near client', system(HOME[3]!, null)],
        ['a source the interfaces do not have', system('::', HOME[0]!)],
        ['a near source the interfaces do not have', system(HOME[3]!, '2001:db8:1:1::e')]
    ])('%s offers every address', async (_case, lookup) => {
        expect(await ipv6Routes(lookup, { en0: HOME.map((address) => ipv6(address)) })).toBeNull();
    });
});
