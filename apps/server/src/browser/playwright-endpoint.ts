import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodedError } from '@adecore/agents';
import { CONTROL_COMMAND_BYTES, CONTROL_REPLY_BYTES, VirtualBrowser, type ControlPagePort, type VirtualPage } from '@ruimte/browser-control';
import type { BrowserControlTarget } from '@ruimte/contracts';
import { reservedPorts } from '../ports/reserved-ports.ts';
import type { BrowserDriver, BrowserReservation } from './drive.ts';

export const PLAYWRIGHT_PROOF_MS = 60_000;
const SESSION_CHECK_MS = 1_000;
const LOOPBACK = '127.0.0.1';
const BUFFER_BYTES = 2 * CONTROL_REPLY_BYTES;

const VERSION: VirtualPage = {
    product: 'Chrome/150.0.0.0',
    userAgent: 'Mozilla/5.0 Chrome/150.0.0.0 Safari/537.36',
    protocolVersion: '1.3',
    revision: '',
    jsVersion: ''
};

const PROXY_HEADERS = [
    'origin',
    'forwarded',
    'via',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-port',
    'x-forwarded-proto',
    'cf-ray',
    'cf-connecting-ip'
];

function unavailable(): never {
    throw new CodedError('browser-control-unavailable', 'Browser control is unavailable');
}

export class PlaywrightEndpoint {
    private readonly active = new Set<() => void>();
    private stopped = false;

    private readonly driver: Pick<BrowserDriver, 'reserve'>;

    constructor(driver: Pick<BrowserDriver, 'reserve'>) {
        this.driver = driver;
    }

    async connect(target: BrowserControlTarget, generation: string, agentName: string, current: () => boolean): Promise<string> {
        if (this.stopped || !current()) {
            unavailable();
        }

        let directory: string | undefined;
        let server: Bun.Server<undefined> | undefined;
        let socket: Bun.ServerWebSocket<undefined> | undefined;
        let releasePort: (() => void) | undefined;
        let proofTimer: ReturnType<typeof setTimeout> | undefined;
        let sessionTimer: ReturnType<typeof setInterval> | undefined;
        let reservation: BrowserReservation | undefined;
        let browser: VirtualBrowser | undefined;
        let closed = false;
        let used = false;
        let event: Parameters<ControlPagePort['subscribe']>[0] | undefined;

        function removeProof(): void {
            if (directory !== undefined) {
                rmSync(directory, { recursive: true, force: true });
                directory = undefined;
            }
        }

        const close = () => {
            if (closed) {
                return;
            }
            closed = true;
            this.active.delete(close);
            clearTimeout(proofTimer);
            clearInterval(sessionTimer);
            browser?.close();
            socket?.terminate();
            if (server) {
                const release = releasePort;
                void server.stop(true).then(release, release);
            }
            reservation?.release();
            try {
                removeProof();
            } catch {
                console.error('Could not remove a retired browser connection file');
            }
        };
        this.active.add(close);

        try {
            reservation = await this.driver.reserve(target, agentName, {
                expectedGeneration: generation,
                onClose: close,
                onEvent: ({ method, params }) => {
                    if (current()) {
                        event?.({ method, params });
                    } else {
                        close();
                    }
                }
            });
        } catch (error) {
            close();
            throw error;
        }

        if (closed || !current()) {
            close();
            reservation.release();
            unavailable();
        }
        const held = reservation;
        // Playwright's command-line client repeats its endpoint in the child process arguments and output.
        const proof = 'Bearer ' + randomBytes(32).toString('base64url');
        const proofBytes = Buffer.from(proof);

        try {
            const expiresAt = Date.now() + PLAYWRIGHT_PROOF_MS;
            server = Bun.serve<undefined>({
                hostname: LOOPBACK,
                port: 0,
                maxRequestBodySize: 0,
                fetch(request, listener) {
                    const address = LOOPBACK + ':' + listener.port;
                    const authorization = Buffer.from(request.headers.get('authorization') ?? '');
                    if (
                        request.method !== 'GET' ||
                        request.headers.get('host') !== address ||
                        request.headers.get('upgrade')?.toLowerCase() !== 'websocket' ||
                        listener.requestIP(request)?.address !== LOOPBACK ||
                        PROXY_HEADERS.some((header) => request.headers.has(header)) ||
                        request.url !== 'http://' + address + '/connect' ||
                        authorization.length !== proofBytes.length ||
                        !timingSafeEqual(authorization, proofBytes)
                    ) {
                        return new Response(null, { status: 404 });
                    }
                    if (used || closed || Date.now() >= expiresAt || !current()) {
                        return new Response(null, { status: 404 });
                    }
                    try {
                        removeProof();
                        used = true;
                        clearTimeout(proofTimer);
                        if (listener.upgrade(request, { data: undefined })) {
                            return;
                        }
                    } catch {
                        // A failed upgrade retires the proof without exposing the address in a diagnostic.
                    }
                    close();
                    return new Response(null, { status: 404 });
                },
                websocket: {
                    maxPayloadLength: CONTROL_COMMAND_BYTES,
                    backpressureLimit: BUFFER_BYTES,
                    closeOnBackpressureLimit: true,
                    perMessageDeflate: false,
                    open(connection) {
                        socket = connection;
                        if (closed || !current()) {
                            connection.terminate();
                            close();
                            return;
                        }
                        browser = new VirtualBrowser(
                            {
                                async send(call) {
                                    if (!current()) {
                                        close();
                                        unavailable();
                                    }
                                    const reply = await held.drive(call);
                                    if (closed || !current()) {
                                        close();
                                        unavailable();
                                    }
                                    if ('error' in reply) {
                                        throw new Error('Browser control command failed');
                                    }
                                    return reply.result;
                                },
                                subscribe(onEvent) {
                                    event = onEvent;
                                    return () => {
                                        event = undefined;
                                    };
                                },
                                close
                            },
                            {
                                write(message) {
                                    if (!current()) {
                                        return false;
                                    }
                                    return connection.sendText(message) > 0;
                                },
                                close
                            },
                            VERSION
                        );
                    },
                    message(_connection, message) {
                        if (typeof message !== 'string' || !current()) {
                            close();
                            return;
                        }
                        void browser?.receive(message).catch(close);
                    },
                    close
                }
            });
            const port = server.port;
            if (port === undefined) {
                unavailable();
            }
            releasePort = reservedPorts.reserve(port);
            directory = mkdtempSync(join(tmpdir(), 'ruimte-browser-'));
            const path = join(directory, 'connection.json');
            writeFileSync(
                path,
                JSON.stringify({ browser: { cdpEndpoint: 'ws://' + LOOPBACK + ':' + port + '/connect', cdpHeaders: { Authorization: proof } } }),
                { mode: 0o600, flag: 'wx' }
            );
            proofTimer = setTimeout(close, Math.max(0, expiresAt - Date.now()));
            proofTimer.unref();
            sessionTimer = setInterval(() => {
                if (!current()) {
                    close();
                }
            }, SESSION_CHECK_MS);
            sessionTimer.unref();
            return path;
        } catch {
            close();
            throw new CodedError('browser-local-unavailable', 'Could not open a private local browser connection on this machine');
        }
    }

    stop(): void {
        this.stopped = true;
        for (const close of this.active) {
            close();
        }
    }
}
