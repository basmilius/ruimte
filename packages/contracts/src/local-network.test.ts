import { expect, test } from 'bun:test';
import { isLocalNetworkUrl } from './local-network.ts';

test.each([
    'https://localhost:5173/',
    'https://app.localhost/',
    'https://127.0.0.1:8443/a',
    'https://0.0.0.0:3000/',
    'https://[::1]:3000/',
    'https://[::]:3000/',
    'https://10.1.2.3/',
    'https://172.31.0.1/',
    'https://192.168.1.5:8006/',
    'https://169.254.1.1/',
    'https://[fd12:3456::1]/',
    'https://[fe80::1]/',
    'https://Mac-Mini.local/',
    'https://shop.test/',
    'https://nas:5001/'
])('%s is on this computer or its network', (url) => {
    expect(isLocalNetworkUrl(url)).toBe(true);
});

test.each([
    'https://example.com/',
    'https://127.example.com/',
    'https://10.0.0.1.example.com/',
    'https://192.168.example.com/',
    'https://localhost.example.com/',
    'https://notlocalhost.com/',
    'https://172.32.0.1/',
    'https://8.8.8.8/',
    'https://[2001:4860::8888]/',
    'https://user@example.com:443/#.local',
    'https://com./',
    'https://nas.:5001/',
    'https://mac-mini.local./',
    'about:blank',
    'not an address',
    ''
])('%s is not', (url) => {
    expect(isLocalNetworkUrl(url)).toBe(false);
});
