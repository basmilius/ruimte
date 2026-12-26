import { BlockList, isIP } from 'node:net';

/*
 * Cloudflare's published ranges, from https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6
 * (checked 2026-09-15). They change rarely; a range missing here only means a client behind that edge
 * is counted against the edge's address, never that a header is believed from someone else.
 */
const CLOUDFLARE_RANGES = [
    '173.245.48.0/20',
    '103.21.244.0/22',
    '103.22.200.0/22',
    '103.31.4.0/22',
    '141.101.64.0/18',
    '108.162.192.0/18',
    '190.93.240.0/20',
    '188.114.96.0/20',
    '197.234.240.0/22',
    '198.41.128.0/17',
    '162.158.0.0/15',
    '104.16.0.0/13',
    '104.24.0.0/14',
    '172.64.0.0/13',
    '131.0.72.0/22',
    '2400:cb00::/32',
    '2606:4700::/32',
    '2803:f800::/32',
    '2405:b500::/32',
    '2405:8100::/32',
    '2a06:98c0::/29',
    '2c0f:f248::/32'
] as const;

const ranges = new BlockList();

for (const range of CLOUDFLARE_RANGES) {
    const [network = '', prefix] = range.split('/');
    ranges.addSubnet(network, Number(prefix), isIP(network) === 4 ? 'ipv4' : 'ipv6');
}

/* The eight groups of an IPv6 address, `::` and a trailing IPv4 part spelled out. */
export function ipv6GroupsOf(address: string): number[] {
    const groupsIn = (part: string): number[] =>
        part === ''
            ? []
            : part.split(':').flatMap((group) => {
                  if (!group.includes('.')) {
                      return [Number.parseInt(group, 16)];
                  }
                  const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number);
                  return [a * 256 + b, c * 256 + d];
              });
    const [head = '', tail] = address.split('::');
    const front = groupsIn(head);
    if (tail === undefined) {
        return front;
    }
    const back = groupsIn(tail);
    return [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back];
}

/* Whether an address belongs to Cloudflare's edge; an IPv4-mapped IPv6 address counts as its IPv4 half. */
export function isCloudflareAddress(address: string): boolean {
    const family = isIP(address);

    return family !== 0 && ranges.check(address, family === 4 ? 'ipv4' : 'ipv6');
}
