import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { cliMcpServers, connectApiMcp, expandMcpEnvironment, readApiMcpConfigSync, RUIMTE_MCP_LIMITS, type ApiHttpMcpServer } from './api-mcp.ts';

const SERVER: ApiHttpMcpServer = { type: 'http', url: 'http://127.0.0.1:4210/mcp', headers: {} };
const PICTURE = Buffer.alloc(800 * 1024, 7).toString('base64');

const original = globalThis.fetch;
let hung: (request: Request) => void;

/* An MCP server in this process, answered through `fetch`, with a tool that hands back a picture and one that never answers. */
async function answer(request: Request): Promise<Response> {
    const server = new Server({ name: 'test', version: '1' }, { capabilities: { tools: {} } });

    server.setRequestHandler('tools/list', async () => ({
        tools: [
            { name: 'shot', inputSchema: { type: 'object' as const } },
            { name: 'hang', inputSchema: { type: 'object' as const } }
        ]
    }));
    server.setRequestHandler('tools/call', async (call) => {
        if (call.params.name === 'hang') {
            hung(request);

            return new Promise(() => {});
        }

        return { content: [{ type: 'image' as const, data: PICTURE, mimeType: 'image/png' }] };
    });

    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);

    return transport.handleRequest(request);
}

beforeEach(() => {
    hung = () => {};
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => answer(new Request(input, init))) as typeof fetch;
});

afterEach(() => {
    globalThis.fetch = original;
});

describe('connectApiMcp', () => {
    test('HTTP responses are capped by the limit the caller supplies', async () => {
        const signal = new AbortController().signal;
        const own = await connectApiMcp(SERVER, {}, signal, RUIMTE_MCP_LIMITS);
        const limited = await connectApiMcp(SERVER, {}, signal, { callTimeoutMs: 30_000, responseBytes: 1024 * 1024 });

        try {
            expect((await own.call('shot', {}, signal)).content).toEqual([{ type: 'image', data: PICTURE, mimeType: 'image/png' }]);
            await expect(limited.call('shot', {}, signal)).rejects.toThrow();
        } finally {
            await own.close();
            await limited.close();
        }
    });

    test('a canceled call ends its request', async () => {
        const connection = await connectApiMcp(SERVER, {}, new AbortController().signal, RUIMTE_MCP_LIMITS);
        const turn = new AbortController();
        const reached = new Promise<Request>((resolve) => {
            hung = resolve;
        });

        try {
            const call = connection.call('hang', {}, turn.signal);
            const request = await reached;
            turn.abort();

            await expect(call).rejects.toThrow();
            expect(request.signal.aborted).toBe(true);
        } finally {
            await connection.close();
        }
    });
});

describe('api-mcp.json', () => {
    test('loads only enabled servers and expands explicitly named account variables', async () => {
        const home = await mkdtemp(join(tmpdir(), 'ruimte-api-mcp-config-'));

        try {
            await writeFile(
                join(home, 'api-mcp.json'),
                JSON.stringify({
                    mcpServers: { enabled: { command: 'server', env: { TOKEN: '${TEST_TOKEN}' } }, disabled: { command: 'disabled', enabled: false } }
                })
            );

            expect(Object.keys(readApiMcpConfigSync(home))).toEqual(['enabled']);
            expect(expandMcpEnvironment({ TOKEN: '${TEST_TOKEN}', STATIC: 'literal' }, { TEST_TOKEN: 'secret' })).toEqual({
                TOKEN: 'secret',
                STATIC: 'literal'
            });
            expect(() => expandMcpEnvironment({ TOKEN: '${MISSING_TOKEN}' }, {})).toThrow('MISSING_TOKEN');
        } finally {
            await rm(home, { recursive: true, force: true });
        }
    });

    describe('a config pasted from another client', () => {
        const read = async (mcpServers: Record<string, unknown>): Promise<{ servers: string[]; skipped: string[] }> => {
            const home = await mkdtemp(join(tmpdir(), 'ruimte-api-mcp-config-'));

            try {
                await writeFile(join(home, 'api-mcp.json'), JSON.stringify({ mcpServers }));
                const skipped: string[] = [];
                const servers = readApiMcpConfigSync(home, (name, type) => skipped.push(`${name}:${type}`));

                return { servers: Object.keys(servers), skipped };
            } finally {
                await rm(home, { recursive: true, force: true });
            }
        };

        test('"disabled": true turns a server off, like "enabled": false', async () => {
            const result = await read({
                on: { type: 'http', url: 'https://example.com/mcp' },
                off: { type: 'http', url: 'https://example.com/other', disabled: true },
                'off-stdio': { command: 'server', disabled: true },
                'still-on': { command: 'server', disabled: false }
            });

            expect(result).toEqual({ servers: ['on', 'still-on'], skipped: [] });
        });

        test('a server of an unsupported type is skipped and the others still load', async () => {
            const result = await read({
                events: { type: 'sse', url: 'https://example.com/sse' },
                socket: { type: 'ws', url: 'wss://example.com/ws' },
                local: { command: 'server' }
            });

            expect(result).toEqual({ servers: ['local'], skipped: ['events:sse', 'socket:ws'] });
        });

        test('a turned off server of an unsupported type is not reported', async () => {
            expect(await read({ events: { type: 'sse', url: 'https://example.com/sse', disabled: true } })).toEqual({ servers: [], skipped: [] });
        });

        test('a server of a supported type with a wrong shape still fails the file', async () => {
            await expect(read({ broken: { type: 'http' } })).rejects.toThrow('Invalid api-mcp.json');
        });
    });

    test('a server the CLI does not get is named in a warning', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);

        try {
            const servers = cliMcpServers({
                docs: { url: 'https://example.com/mcp', headers: {} },
                local: { command: 'server', args: [], env: {} },
                narrow: { url: 'https://example.com/narrow', headers: {}, allowedTools: ['search'] }
            });

            expect(servers.map((server) => server.name)).toEqual(['docs']);
            expect(warn.mock.calls.map(([line]) => line)).toEqual([
                'Skipped MCP server local in api-mcp.json: type stdio is not supported, use http.',
                'Skipped MCP server narrow in api-mcp.json: allowedTools is not supported.'
            ]);
        } finally {
            warn.mockRestore();
        }
    });
});
