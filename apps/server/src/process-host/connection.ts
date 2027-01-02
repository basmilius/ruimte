import { connect, type Socket } from 'node:net';
import type { PtyProcess, PtySpawnOptions } from '../pty/pty.ts';
import { aboutChat, type ChatMessage, type HeldChat } from './chat-protocol.ts';
import { encodeMessage, frameReader, HOST_PROTOCOL, type HostedProcess, type HostMessage, type HostRequest } from './protocol.ts';

/* The host went away under its processes, which ended with it. */
const HUNG_UP = 129;

export class HostedPty implements PtyProcess {
    readonly id: number;
    readonly pid: number;
    readonly outlives: boolean;
    private readonly send: (request: HostRequest) => void;
    private dataCallback: ((data: Uint8Array) => void) | null = null;
    private exitCallback: ((exitCode: number) => void) | null = null;
    /* What came in before the session listens. */
    private early: Uint8Array[] = [];
    private exitCode: number | null = null;

    constructor(id: number, pid: number, outlives: boolean, send: (request: HostRequest) => void) {
        this.id = id;
        this.pid = pid;
        this.outlives = outlives;
        this.send = send;
    }

    write(data: string): void {
        this.send({ type: 'write', id: this.id, data });
    }

    resize(cols: number, rows: number): void {
        this.send({ type: 'resize', id: this.id, cols, rows });
    }

    kill(signal: NodeJS.Signals = 'SIGHUP'): void {
        this.send({ type: 'kill', id: this.id, signal });
    }

    /* A kill is the host's work, which goes on without this daemon; on Windows, where one can be cut off, there is no host. */
    killSettled(): Promise<void> {
        return Promise.resolve();
    }

    remember(note: string): void {
        this.send({ type: 'remember', id: this.id, note });
    }

    read(offset: number): void {
        this.send({ type: 'read', id: this.id, offset });
    }

    saved(offset: number): void {
        this.send({ type: 'saved', id: this.id, offset });
    }

    onData(callback: (data: Uint8Array) => void): void {
        this.dataCallback = callback;

        for (const bytes of this.early.splice(0)) {
            callback(bytes);
        }
    }

    onExit(callback: (exitCode: number) => void): void {
        this.exitCallback = callback;

        if (this.exitCode !== null) {
            const exitCode = this.exitCode;
            // Later, as a real exit would come: who asks is still setting up what it does with one.
            setImmediate(() => callback(exitCode));
        }
    }

    received(bytes: Uint8Array): void {
        if (this.dataCallback === null) {
            this.early.push(bytes.slice());
        } else {
            this.dataCallback(bytes);
        }
    }

    exited(exitCode: number): void {
        if (this.exitCode !== null) {
            return;
        }

        this.exitCode = exitCode;
        this.send({ type: 'forget', id: this.id });
        this.exitCallback?.(exitCode);
    }
}

/* Who hears what a host says about one chat. */
export interface ChatListener {
    receive(message: ChatMessage): void;
    /* The host went away under it. */
    closed(): void;
}

/* The daemon's end of one host: the processes it holds and those it starts for this daemon. */
export class HostConnection {
    readonly build: string | null;
    readonly pid: number;
    /* What it held when this daemon connected. */
    readonly held: readonly HostedProcess[];
    readonly heldChats: readonly HeldChat[];
    /* Whether it goes on when this daemon ends. */
    readonly outlives: boolean;
    private isRetired = false;
    private readonly socket: Socket;
    private readonly ptys = new Map<number, HostedPty>();
    private readonly chats = new Map<string, ChatListener>();
    private readonly spawning = new Map<number, { resolve(pty: HostedPty): void; reject(error: Error): void }>();
    private nextRequest = 1;
    private closed = false;
    private closeListeners: (() => void)[] = [];

    private constructor(socket: Socket, hello: Extract<HostMessage, { type: 'hello' }>, outlives: boolean) {
        this.socket = socket;
        this.build = hello.build;
        this.pid = hello.pid;
        this.held = hello.processes;
        this.heldChats = hello.chats ?? [];
        this.outlives = outlives;
    }

    /*
     * `gone` when nobody answers there, `unusable` when another daemon holds that host or it speaks a
     * protocol this build does not. `outlives` says whether a host goes on when this daemon ends.
     */
    static open(path: string, outlives: (pid: number) => boolean): Promise<HostConnection | 'gone' | 'unusable'> {
        return new Promise((resolve) => {
            const socket = connect(path);
            let connection: HostConnection | null = null;

            const read = frameReader((frame) => {
                if (connection !== null) {
                    connection.receive(frame);

                    return;
                }

                const message = frame.kind === 'message' ? (frame.message as HostMessage) : null;

                if (message?.type === 'hello' && message.protocol === HOST_PROTOCOL) {
                    connection = new HostConnection(socket, message, outlives(message.pid));
                    resolve(connection);
                } else {
                    socket.destroy();
                    resolve('unusable');
                }
            });

            socket.on('data', read);
            // Every error is followed by a close.
            socket.on('error', () => undefined);
            socket.on('close', () => {
                resolve('gone');
                connection?.close();
            });
        });
    }

    get open(): boolean {
        return !this.closed;
    }

    /* Whether an update left it behind, so nothing new starts there. */
    get retired(): boolean {
        return this.isRetired;
    }

    onClose(listener: () => void): void {
        this.closeListeners.push(listener);
    }

    spawn(options: PtySpawnOptions): Promise<HostedPty> {
        const request = this.nextRequest++;

        return new Promise((resolve, reject) => {
            if (this.closed) {
                reject(new Error('The process that holds the terminals ended'));

                return;
            }

            this.spawning.set(request, { resolve, reject });
            this.send({ type: 'spawn', request, options });
        });
    }

    /* A process an earlier daemon left here. Its output comes once `follow` asks for it. */
    adopt(process: HostedProcess): HostedPty {
        return this.track(process.id, process.pid);
    }

    follow(id: number): void {
        this.send({ type: 'follow', id });
    }

    /* Hears one chat from here on; answers how to stop. */
    listen(key: string, listener: ChatListener): () => void {
        this.chats.set(key, listener);

        return () => this.chats.delete(key);
    }

    /* Lets go of the host, which ends what it holds when told so. Resolves once it heard everything said before. */
    leave(last?: 'end'): Promise<void> {
        if (this.closed) {
            return Promise.resolve();
        }

        // The processes go on without this daemon, so the connection closing is not their end.
        this.ptys.clear();
        this.chats.clear();

        return new Promise((resolve) => {
            this.closeListeners.push(resolve);

            if (last !== undefined) {
                this.send({ type: last });
            }

            this.socket.end();
        });
    }

    retire(): void {
        this.isRetired = true;
        this.send({ type: 'retire' });
    }

    private track(id: number, pid: number): HostedPty {
        const pty = new HostedPty(id, pid, this.outlives, (request) => this.send(request));
        this.ptys.set(id, pty);

        return pty;
    }

    send(request: HostRequest): void {
        if (!this.closed && this.socket.writable) {
            this.socket.write(encodeMessage(request));
        }
    }

    private receive(frame: Parameters<Parameters<typeof frameReader>[0]>[0]): void {
        if (frame.kind === 'output') {
            this.ptys.get(frame.output.id)?.received(frame.output.bytes);

            return;
        }

        const message = frame.message as HostMessage;

        if (aboutChat(message)) {
            this.chats.get(message.key)?.receive(message);

            return;
        }

        switch (message.type) {
            case 'spawned':
                this.spawning.get(message.request)?.resolve(this.track(message.id, message.pid));
                this.spawning.delete(message.request);
                break;
            case 'refused':
                this.spawning.get(message.request)?.reject(new Error(message.message));
                this.spawning.delete(message.request);
                break;
            case 'exit': {
                const pty = this.ptys.get(message.id);
                this.ptys.delete(message.id);
                pty?.exited(message.exitCode);
                break;
            }
        }
    }

    private close(): void {
        if (this.closed) {
            return;
        }

        this.closed = true;

        for (const waiting of this.spawning.values()) {
            waiting.reject(new Error('The process that holds the terminals ended'));
        }

        this.spawning.clear();

        for (const listener of this.closeListeners.splice(0)) {
            listener();
        }

        for (const pty of [...this.ptys.values()]) {
            pty.exited(HUNG_UP);
        }

        this.ptys.clear();

        for (const chat of [...this.chats.values()]) {
            chat.closed();
        }

        this.chats.clear();
    }
}
