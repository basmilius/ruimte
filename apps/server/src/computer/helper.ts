import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { CodedError } from '@adecore/agents';
import { homeFolder } from '@ruimte/service/home';
import { computerUseAppPath } from '@ruimte/service/runtime';
import type { z } from 'zod';
import { readLocalSecret } from '../auth/local-secret.ts';
import { errorText } from '../error-text.ts';
import { realTimers, type Timers } from '../timers.ts';
import { FilmDecoder, type FilmMessage } from './film-protocol.ts';
import { FilmKeyResultSchema, HelperReplySchema, type HelperRequest } from './helper-protocol.ts';
import { timeHelperCall } from './timings.ts';

/* The helper's code for a request that does not carry the secret of the home it serves. */
const HOME_REFUSED = 'home-refused';

type HelperFailureCode = 'unavailable' | 'helper-unreachable' | 'helper-busy' | 'helper-error' | 'helper-invalid';

export class HelperFailure extends CodedError<HelperFailureCode> {
    /* The helper's own code for a refusal, when it gave one. */
    readonly helperCode: string | null;

    constructor(code: HelperFailureCode, message: string, helperCode: string | null = null) {
        super(code, message);
        this.helperCode = helperCode;
    }
}

function unreachable(error: unknown): HelperFailure {
    return new HelperFailure('helper-unreachable', errorText(error));
}

/* A helper from before `home-refused` says it in words only, and one may still run for another Ruimte on this Mac. */
function legacyHelperCode(message: string): string | null {
    return message.startsWith('refused:') ? HOME_REFUSED : null;
}

const UNKNOWN_SHAPE = 'The computer use helper answered in a shape this machine does not know';

/* Nothing listens on the socket: the helper is not running, or went away between two requests. */
export class HelperUnreachable extends Error {}

export interface HelperTransport {
    /* One request over one connection, answered with the helper's reply as it came. */
    send(request: HelperRequest, canSend?: () => void): Promise<unknown>;
    /* One request whose connection stays open while the helper writes; resolves once it is made. The result closes it. */
    stream(request: HelperRequest, reader: HelperReader): Promise<() => void>;
}

export interface HelperReader {
    data(chunk: Uint8Array): void;
    /* The connection is gone, whoever closed it. Heard once. */
    closed(): void;
}

export interface FilmReader {
    message(message: FilmMessage): void;
    /* The helper stopped filming without being asked. Heard once, and only after `film` resolved. */
    ended(): void;
}

/* How long the helper may take to say that it films. */
const FILM_START_MS = 5_000;

/* An action waits up to 5 s for a window and 3 s for the UI to settle, so past this the helper is stuck, not slow. */
const REQUEST_TIMEOUT_MS = 20_000;

/* `cu` gives a fresh helper the same time to open its socket. */
const START_WAIT_MS = 10_000;
const START_POLL_MS = 100;

export function helperDirectory(home: string): string {
    return homeFolder(home, 'computerUse');
}

function helperSocketPath(home: string): string {
    return join(helperDirectory(home), 'agent.sock');
}

/*
 * Where the helper app is: in Ruimte.app two levels up from the daemon (`Contents/Resources/bin`), in
 * a checkout where `apps/computer-use` builds it. Null on any other platform and for a daemon from npm.
 */
export function locateHelperApp(options: { platform: string; compiled: boolean; execPath: string; sourceDir: string }): string | null {
    if (options.platform !== 'darwin') {
        return null;
    }

    const path = computerUseAppPath(options.compiled ? { resources: dirname(dirname(options.execPath)) } : { apps: resolve(options.sourceDir, '..', '..') });

    return existsSync(path) ? path : null;
}

/* What one typed or pressed key may take: the helper's slowest is a key combo at about 85 ms, and a typed Return takes about 65 ms. */
const KEY_MS = 100;

function keysOf(request: HelperRequest): number {
    return request.command === 'type' ? (request.text?.length ?? 0) : request.command === 'key' ? (request.combos?.length ?? 0) : 0;
}

/* How long a request may go without an answer: a `wait` gets the time it waits for on top, a `type` or `key` the time its keys take. */
export function answerWithinMs(request: HelperRequest): number {
    if (request.command === 'sequence-step' || request.command === 'sequence-state') {
        return Math.max(1, Math.ceil((request.timeout ?? 0) * 1000));
    }

    return REQUEST_TIMEOUT_MS + (request.timeout ?? 0) * 1000 + keysOf(request) * KEY_MS;
}

function notListening(error: NodeJS.ErrnoException): boolean {
    return error.code === 'ENOENT' || error.code === 'ECONNREFUSED';
}

/* One request per connection: write the JSON, half-close, read until the helper closes. */
function socketTransport(socketPath: string): HelperTransport {
    return {
        stream: (request, reader) =>
            new Promise<() => void>((settle, fail) => {
                const socket = connect(socketPath);
                socket.on('connect', () => {
                    socket.end(JSON.stringify(request));
                    settle(() => socket.destroy());
                });
                socket.on('data', (chunk: Buffer) => reader.data(chunk));
                socket.on('error', (error: NodeJS.ErrnoException) => fail(notListening(error) ? new HelperUnreachable(error.message) : error));
                socket.on('close', () => reader.closed());
            }),
        send: (request, canSend) =>
            new Promise<unknown>((settle, fail) => {
                const socket = connect(socketPath);
                const chunks: Buffer[] = [];
                let connected = false;
                const limitMs = answerWithinMs(request);
                socket.setTimeout(limitMs, () => socket.destroy(new Error(`the computer use helper did not answer within ${limitMs / 1000} s`)));
                socket.on('connect', () => {
                    // A grant can be revoked while connect is pending. Never send even one byte then.
                    try {
                        canSend?.();
                    } catch (error) {
                        socket.destroy();
                        fail(error);

                        return;
                    }

                    connected = true;
                    socket.end(JSON.stringify(request));
                });
                socket.on('data', (chunk: Buffer) => chunks.push(chunk));
                socket.on('error', (error: NodeJS.ErrnoException) => {
                    if (!connected && notListening(error)) {
                        fail(new HelperUnreachable(error.message));
                        return;
                    }
                    fail(error);
                });
                socket.on('close', () => {
                    if (!connected) {
                        return;
                    }
                    const text = Buffer.concat(chunks).toString('utf8');
                    try {
                        settle(JSON.parse(text));
                    } catch {
                        fail(
                            new Error(
                                text === ''
                                    ? 'the computer use helper closed the connection without an answer'
                                    : 'the computer use helper answered with something that is not JSON'
                            )
                        );
                    }
                });
            })
    };
}

/* `open` hands the app to launchd, so it runs as the person's app and not as a child of the daemon. */
async function openApp(appPath: string, home: string): Promise<void> {
    const flags = process.env.RUIMTE_COMPUTER_OBSERVER === '0' ? ['--poll-only'] : [];

    if (process.env.RUIMTE_COMPUTER_SEQUENCE === '0') {
        flags.push('--no-sequence');
    }

    const child = Bun.spawn(['open', '-g', appPath, '--args', '--home', home, ...flags], { stdout: 'ignore', stderr: 'pipe' });
    const code = await child.exited;
    if (code !== 0) {
        const stderr = (await new Response(child.stderr).text()).trim();
        throw new Error(`open exited with ${code}${stderr === '' ? '' : `: ${stderr}`}`);
    }
}

interface ComputerHelperOptions {
    home: string;
    /* The helper app; null on a machine that has none. */
    appPath: string | null;
    transport?: HelperTransport;
    launch?: (appPath: string, home: string) => Promise<void>;
    secret?: () => Promise<string | null>;
    sleep?: (ms: number) => Promise<void>;
    timers?: Timers;
}

/*
 * The daemon's side of the helper app: starts it on demand, puts the local secret on every request
 * and hands back what it answered, checked against a schema. Only a film keeps a connection open.
 */
export class ComputerHelper {
    readonly appPath: string | null;
    private readonly home: string;
    private readonly transport: HelperTransport;
    private readonly launch: (appPath: string, home: string) => Promise<void>;
    private readonly secret: () => Promise<string | null>;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly timers: Timers;
    private starting: Promise<void> | null = null;

    constructor(options: ComputerHelperOptions) {
        this.home = options.home;
        this.appPath = options.appPath;
        this.transport = options.transport ?? socketTransport(helperSocketPath(options.home));
        this.launch = options.launch ?? openApp;
        this.secret = options.secret ?? (() => readLocalSecret(options.home));
        this.sleep = options.sleep ?? ((ms) => Bun.sleep(ms));
        this.timers = options.timers ?? realTimers;
    }

    get present(): boolean {
        return this.appPath !== null;
    }

    /* Only the initial status check can launch a helper. An app request belongs to one running process. */
    async request<Schema extends z.ZodType>(request: HelperRequest, schema: Schema, canSend?: () => void): Promise<z.infer<Schema>> {
        const reply = await timeHelperCall(request.command, () => this.deliver(request, true, canSend));

        return this.resultOf(reply, schema);
    }

    /* The same, but only to a helper that already runs; null when none does. */
    async ask<Schema extends z.ZodType>(request: HelperRequest, schema: Schema, canSend?: () => void): Promise<z.infer<Schema> | null> {
        const reply = await timeHelperCall(request.command, () => this.deliver(request, false, canSend));

        return reply === null ? null : this.resultOf(reply, schema);
    }

    /* Films until the result is called, over a connection of its own to a helper that already runs. */
    async film(request: HelperRequest, reader: FilmReader): Promise<() => void> {
        const secret = this.appPath === null ? null : await this.secret();

        if (secret === null) {
            throw new HelperFailure('unavailable', 'No computer use helper runs on this machine');
        }

        const decoder = new FilmDecoder();
        let state: 'starting' | 'filming' | 'over' = 'starting';
        let close: () => void = () => undefined;
        const started = Promise.withResolvers<void>();
        // The connection may close before anybody waits for the start.
        started.promise.catch(() => undefined);
        const cancelLimit = this.timers.set(() => started.reject(unreachable('The computer use helper did not start filming')), FILM_START_MS);

        const end = (): void => {
            const filming = state === 'filming';
            state = 'over';

            if (filming) {
                reader.ended();
            } else {
                started.reject(this.refusalOf(decoder.refusal));
            }
        };

        try {
            close = await this.transport.stream(
                { ...request, secret },
                {
                    data: (chunk) => {
                        if (state === 'over') {
                            return;
                        }

                        try {
                            const messages = decoder.push(chunk);

                            if (decoder.started && state === 'starting') {
                                state = 'filming';
                                started.resolve();
                            }

                            messages.forEach((message) => reader.message(message));
                        } catch (error) {
                            console.warn('The film of the computer use helper could not be read:', errorText(error));
                            close();
                            end();
                        }
                    },
                    closed: () => {
                        if (state !== 'over') {
                            end();
                        }
                    }
                }
            );
            await started.promise;
        } catch (error) {
            state = 'over';
            close();

            throw error instanceof HelperFailure ? error : unreachable(error);
        } finally {
            cancelLimit();
        }

        return () => {
            state = 'over';
            close();
        };
    }

    /* Why the helper would not film, from the JSON it closed with. */
    private refusalOf(text: string): HelperFailure {
        try {
            this.resultOf(JSON.parse(text), FilmKeyResultSchema);
        } catch (error) {
            if (error instanceof HelperFailure) {
                return error;
            }
        }

        return new HelperFailure('helper-invalid', UNKNOWN_SHAPE);
    }

    /* Stops a running helper; one that is not running stays that way. */
    async quit(): Promise<void> {
        await this.deliver({ command: 'quit' }, false).catch(() => null);
    }

    /* Quits a running helper and waits until its socket is closed, so the next request starts a fresh one rather than reaching the one on its way out. */
    async quitAndWait(): Promise<void> {
        await this.quit();
        const gone = await this.pollUntil(async () => {
            const answered = await this.deliver({ command: 'doctor', prompt: false }, false)
                .then((reply) => reply !== null)
                .catch(() => false);
            return !answered;
        });
        if (!gone) {
            throw new HelperFailure('helper-unreachable', `Ruimte Computer Use did not quit within ${START_WAIT_MS / 1000} s`);
        }
    }

    /* Asks `done` every `START_POLL_MS` for as long as a helper may take to open or close its socket. */
    private async pollUntil(done: () => Promise<boolean>): Promise<boolean> {
        for (let waited = 0; waited < START_WAIT_MS; waited += START_POLL_MS) {
            if (await done()) {
                return true;
            }
            await this.sleep(START_POLL_MS);
        }
        return false;
    }

    private resultOf<Schema extends z.ZodType>(reply: unknown, schema: Schema): z.infer<Schema> {
        const parsed = HelperReplySchema.safeParse(reply);
        if (!parsed.success) {
            throw new HelperFailure('helper-invalid', UNKNOWN_SHAPE);
        }
        if (!parsed.data.ok) {
            const message = parsed.data.error;
            const code = parsed.data.code ?? legacyHelperCode(message);
            // The helper serves one home at a time and checks the secret of its own before anything else.
            if (code === HOME_REFUSED) {
                throw new HelperFailure('helper-busy', 'Another Ruimte on this Mac is using Ruimte Computer Use. Quit that one first');
            }
            throw new HelperFailure('helper-error', message, code);
        }
        const result = schema.safeParse(parsed.data.result);
        if (!result.success) {
            throw new HelperFailure('helper-invalid', UNKNOWN_SHAPE);
        }
        return result.data;
    }

    private async deliver(request: HelperRequest, start: boolean, canSend?: () => void): Promise<unknown> {
        if (this.appPath === null) {
            throw new HelperFailure('unavailable', 'Computer use needs Ruimte for macOS on this machine');
        }
        const secret = await this.secret();
        if (secret === null) {
            throw new HelperFailure('helper-unreachable', `There is no local secret in ${this.home} yet`);
        }
        const signed = { ...request, secret };
        canSend?.();
        let refused = false;

        const check = () => {
            refused = true;
            canSend?.();
            refused = false;
        };

        try {
            return await this.transport.send(signed, canSend && check);
        } catch (error) {
            if (refused) {
                throw error;
            }

            if (!(error instanceof HelperUnreachable)) {
                throw unreachable(error);
            }
            if (!start) {
                return null;
            }
        }
        if (request.command !== 'doctor') {
            throw new HelperFailure('helper-unreachable', 'The helper closed before the request was sent. Read a fresh computer_state.');
        }

        canSend?.();
        await this.start(this.appPath);
        canSend?.();

        return this.transport.send(signed, canSend && check).catch((error: unknown) => {
            throw refused ? error : unreachable(error);
        });
    }

    /* One launch for every request that finds the socket closed at the same moment. */
    private start(appPath: string): Promise<void> {
        this.starting ??= this.launchAndWait(appPath).finally(() => {
            this.starting = null;
        });
        return this.starting;
    }

    private async launchAndWait(appPath: string): Promise<void> {
        try {
            await this.launch(appPath, this.home);
        } catch (error) {
            throw new HelperFailure('helper-unreachable', `Ruimte Computer Use did not start: ${errorText(error)}`);
        }
        const secret = await this.secret();
        const open = await this.pollUntil(async () => {
            try {
                await this.transport.send({ command: 'doctor', prompt: false, ...(secret === null ? {} : { secret }) });
                return true;
            } catch (error) {
                if (!(error instanceof HelperUnreachable)) {
                    throw unreachable(error);
                }
                return false;
            }
        });
        if (!open) {
            throw new HelperFailure(
                'helper-unreachable',
                `Ruimte Computer Use started but did not open its socket within ${START_WAIT_MS / 1000} s; a copy running for another Ruimte keeps this one from starting`
            );
        }
    }
}
