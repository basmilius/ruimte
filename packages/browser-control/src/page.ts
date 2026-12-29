import { z } from 'zod';
import { commands, type PageMethod } from './commands';
import { events } from './events';
import { CONTROL_COMMAND_BYTES, CONTROL_EVENT_BYTES, CONTROL_MAX_PENDING, CONTROL_REPLY_BYTES, CONTROL_TIMEOUT_MS, fits } from './limits';
import { utilityWorld } from './shapes';

export type ControlData = Record<string, z.core.util.JSONType>;

export interface ControlCall {
    method: PageMethod;
    params: ControlData;
}

export interface ControlEvent {
    method: string;
    params: ControlData;
}

export interface ControlPagePort {
    send(call: ControlCall, deadline: number): Promise<unknown>;
    // Own the subscription and the page attachment or remote claim until close.
    subscribe(emit: (event: unknown) => void, lost: () => void): () => void;
    close(): void;
}

export interface ControlClock {
    now(): number;
    after(ms: number, callback: () => void): () => void;
}

export const controlClock: ControlClock = {
    now: () => Date.now(),
    after(ms, callback) {
        const timer = setTimeout(callback, ms);
        return () => clearTimeout(timer);
    }
};

export class ControlError extends Error {
    readonly code: number;

    constructor(code: number, message: string) {
        super(message);
        this.code = code;
    }
}

const eventEnvelope = z.strictObject({ method: z.string().max(256), params: z.record(z.string(), z.unknown()) });

function refused(): ControlError {
    return new ControlError(-32602, 'Browser control parameters are invalid or out of scope');
}

type ReferenceKind = 'frames' | 'contexts' | 'objects' | 'nodes' | 'backendNodes' | 'scripts' | 'history' | 'requests';

export class PageControl {
    private readonly references: Record<ReferenceKind, Set<string | number>> = {
        frames: new Set(),
        contexts: new Set(),
        objects: new Set(),
        nodes: new Set(),
        backendNodes: new Set(),
        scripts: new Set(),
        history: new Set(),
        requests: new Set()
    };
    private readonly frameParents = new Map<string, string>();
    private readonly pending = new Set<(error: ControlError) => void>();
    private unsubscribe: (() => void) | undefined;
    private closed = false;
    private documentVersion = 0;

    private readonly port: ControlPagePort;
    private readonly emit: (event: ControlEvent) => void;
    private readonly onClose: (clean: boolean) => void;
    private readonly clock: ControlClock;

    constructor(port: ControlPagePort, emit: (event: ControlEvent) => void, onClose: (clean: boolean) => void, clock = controlClock) {
        this.port = port;
        this.emit = emit;
        this.onClose = onClose;
        this.clock = clock;
        let unsubscribe: () => void;
        try {
            unsubscribe = port.subscribe(
                (event) => this.receive(event),
                () => this.close()
            );
        } catch (error) {
            this.close();
            throw error;
        }
        if (this.closed) {
            unsubscribe();
        } else {
            this.unsubscribe = unsubscribe;
        }
    }

    async run(method: string, params: unknown, deadline?: number): Promise<ControlData> {
        if (this.closed) {
            throw new ControlError(-32000, 'Browser control is closed');
        }
        if (!Object.hasOwn(commands, method)) {
            throw new ControlError(-32601, 'Browser control method is unavailable');
        }
        if (!fits({ method, params }, CONTROL_COMMAND_BYTES)) {
            throw refused();
        }
        const pageMethod = method as PageMethod;
        const [input, output] = commands[pageMethod];
        const parsed = input.safeParse(params);
        if (!parsed.success) {
            throw refused();
        }
        this.checkReferences(parsed.data);
        if (this.pending.size >= CONTROL_MAX_PENDING) {
            throw new ControlError(-32000, 'Too many pending browser control commands');
        }
        const now = this.clock.now();
        const end = Math.min(deadline ?? Infinity, now + CONTROL_TIMEOUT_MS);
        if (!Number.isSafeInteger(end) || end <= now) {
            throw new ControlError(-32000, 'Browser control deadline expired');
        }
        const version = this.documentVersion;
        return new Promise((resolve, reject) => {
            const rejectCall = (error: ControlError) => {
                if (this.pending.delete(rejectCall)) {
                    cancel();
                    reject(error);
                }
            };
            const cancel = this.clock.after(end - now, () => this.close());
            this.pending.add(rejectCall);
            void Promise.resolve()
                .then(async () => {
                    if (this.closed || this.clock.now() >= end) {
                        this.close();
                        return;
                    }
                    this.checkReferences(parsed.data);
                    let result: unknown;
                    try {
                        result = await this.port.send({ method: pageMethod, params: parsed.data as ControlData }, end);
                    } catch {
                        throw new ControlError(-32000, 'Browser control command failed');
                    }
                    if (this.closed || this.clock.now() >= end) {
                        this.close();
                        return;
                    }
                    if (!fits(result, CONTROL_REPLY_BYTES)) {
                        throw new ControlError(-32000, 'Browser control reply exceeds the limit or is invalid');
                    }
                    const validated = output.safeParse(result);
                    if (!validated.success) {
                        throw new ControlError(-32000, 'Invalid browser control reply');
                    }
                    this.rememberReply(pageMethod, parsed.data, validated.data, version);
                    if (this.pending.delete(rejectCall)) {
                        cancel();
                        resolve(validated.data as ControlData);
                    }
                })
                .catch((failure: unknown) => {
                    // Transport errors can include internal addresses or untrusted native text.
                    rejectCall(failure instanceof ControlError ? failure : new ControlError(-32000, 'Browser control command failed'));
                });
        });
    }

    close(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        for (const rejectCall of this.pending) {
            rejectCall(new ControlError(-32000, 'Browser control connection ended'));
        }
        for (const ids of Object.values(this.references)) {
            ids.clear();
        }
        this.frameParents.clear();
        let clean = true;
        try {
            this.unsubscribe?.();
        } catch {
            clean = false;
        }
        try {
            this.port.close();
        } catch {
            clean = false;
        }
        this.onClose(clean);
    }

    private checkReferences(params: object): void {
        const fields = params as Record<string, unknown>;
        this.requireReference('frames', fields.frameId);
        this.requireReference('contexts', fields.contextId ?? fields.executionContextId);
        this.requireReference('objects', fields.objectId);
        this.requireReference('nodes', fields.nodeId);
        this.requireReference('backendNodes', fields.backendNodeId);
        this.requireReference('scripts', fields.identifier);
        this.requireReference('history', fields.entryId);
        if (Array.isArray(fields.arguments)) {
            for (const argument of fields.arguments) {
                this.requireReference('objects', argument.objectId);
            }
        }
    }

    private requireReference(kind: ReferenceKind, value: unknown): void {
        if (value !== undefined && !this.references[kind].has(value as string | number)) {
            throw refused();
        }
    }

    private remember(kind: ReferenceKind, value: unknown): void {
        if (typeof value !== 'string' && typeof value !== 'number') {
            return;
        }
        const ids = this.references[kind];
        ids.add(value);
        if (ids.size > (kind === 'scripts' ? 32 : 8192)) {
            this.close();
            throw new ControlError(-32000, 'Browser control reference limit reached');
        }
    }

    private rememberReply(method: PageMethod, params: object, result: object, version: number): void {
        const data = result as Record<string, unknown>;
        const fields = params as Record<string, unknown>;
        if (method === 'Page.addScriptToEvaluateOnNewDocument') {
            this.remember('scripts', data.identifier);
        } else if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
            this.references.scripts.delete(fields.identifier as string);
        } else if (method === 'Runtime.releaseObject') {
            this.references.objects.delete(fields.objectId as string);
        }
        if (version !== this.documentVersion) {
            if (
                [
                    'Runtime.evaluate',
                    'Runtime.callFunctionOn',
                    'Runtime.getProperties',
                    'Page.getFrameTree',
                    'Page.createIsolatedWorld',
                    'DOM.resolveNode',
                    'DOM.describeNode',
                    'DOM.getNodeForLocation'
                ].includes(method)
            ) {
                throw new ControlError(-32000, 'Browser document changed');
            }
            return;
        }
        switch (method) {
            case 'Page.getFrameTree':
                this.rememberFrameTree(data.frameTree as z.output<typeof import('./shapes').frameTree>);
                break;
            case 'Page.createIsolatedWorld':
                this.remember('contexts', data.executionContextId);
                break;
            case 'Page.getNavigationHistory':
                this.references.history.clear();
                for (const entry of data.entries as { id: number }[]) {
                    this.remember('history', entry.id);
                }
                break;
            case 'DOM.describeNode':
                this.rememberNode(data.node as z.output<typeof import('./shapes').domNode>);
                break;
            case 'DOM.getNodeForLocation':
                this.remember('nodes', data.nodeId === 0 ? undefined : data.nodeId);
                this.remember('backendNodes', data.backendNodeId);
                break;
            case 'DOM.resolveNode':
                this.rememberObject(data.object);
                break;
            case 'Runtime.evaluate':
            case 'Runtime.callFunctionOn':
                this.rememberObject(data.result);
                this.rememberException(data.exceptionDetails);
                break;
            case 'Runtime.getProperties':
                for (const property of data.result as Record<string, unknown>[]) {
                    for (const name of ['value', 'get', 'set', 'symbol']) {
                        this.rememberObject(property[name]);
                    }
                }
                this.rememberException(data.exceptionDetails);
                break;
            default:
                break;
        }
    }

    private rememberFrameTree(tree: z.output<typeof import('./shapes').frameTree>): void {
        this.remember('frames', tree.frame.id);
        if (tree.frame.parentId) {
            this.frameParents.set(tree.frame.id, tree.frame.parentId);
        }
        for (const child of tree.childFrames ?? []) {
            this.rememberFrameTree(child);
        }
    }

    private rememberNode(node: z.output<typeof import('./shapes').domNode>): void {
        this.remember('nodes', node.nodeId || undefined);
        this.remember('backendNodes', node.backendNodeId);
        for (const child of node.children ?? []) {
            this.rememberNode(child);
        }
    }

    private rememberObject(value: unknown): void {
        if (typeof value === 'object' && value !== null && 'objectId' in value) {
            this.remember('objects', value.objectId);
        }
    }

    private rememberException(value: unknown): void {
        if (typeof value === 'object' && value !== null && 'exception' in value) {
            this.rememberObject(value.exception);
        }
    }

    private resetDocumentReferences(): void {
        this.documentVersion += 1;
        this.references.objects.clear();
        this.references.nodes.clear();
        this.references.backendNodes.clear();
    }

    private receive(raw: unknown): void {
        if (this.closed || !fits(raw, CONTROL_EVENT_BYTES)) {
            return;
        }
        const envelope = eventEnvelope.safeParse(raw);
        if (!envelope.success || !Object.hasOwn(events, envelope.data.method)) {
            return;
        }
        const method = envelope.data.method as keyof typeof events;
        const validated = events[method].safeParse(envelope.data.params);
        if (!validated.success) {
            return;
        }
        const params = validated.data as ControlData;
        try {
            if (this.acceptEvent(method, params) && fits({ method, params }, CONTROL_EVENT_BYTES)) {
                this.emit({ method, params });
            }
        } catch {
            this.close();
        }
    }

    private acceptEvent(method: keyof typeof events, params: ControlData): boolean {
        switch (method) {
            case 'Page.frameAttached':
            case 'Page.frameNavigated': {
                const frame = params.frame as Record<string, string> | undefined;
                const id = (frame?.id ?? params.frameId) as string;
                const parent = (frame?.parentId ?? params.parentFrameId) as string | undefined;
                if (parent) {
                    this.frameParents.set(id, parent);
                } else if (method === 'Page.frameNavigated') {
                    this.frameParents.clear();
                    this.references.frames.clear();
                }
                this.remember('frames', id);
                if (method === 'Page.frameNavigated') {
                    this.resetDocumentReferences();
                }
                break;
            }
            case 'Page.frameDetached': {
                const detached = [params.frameId as string];
                const removed = new Set<string>();
                for (const frame of detached) {
                    if (removed.has(frame)) {
                        continue;
                    }
                    removed.add(frame);
                    this.references.frames.delete(frame);
                    this.frameParents.delete(frame);
                    for (const [child, parent] of this.frameParents) {
                        if (parent === frame) {
                            detached.push(child);
                        }
                    }
                }
                this.resetDocumentReferences();
                break;
            }
            case 'Runtime.executionContextCreated': {
                const context = params.context as z.infer<(typeof events)['Runtime.executionContextCreated']>['context'];
                if (
                    !(context.auxData.isDefault && context.auxData.type === 'default') &&
                    !(!context.auxData.isDefault && context.auxData.type === 'isolated' && utilityWorld.safeParse(context.name).success)
                ) {
                    return false;
                }
                this.remember('contexts', context.id);
                break;
            }
            case 'Runtime.executionContextDestroyed':
                if (!this.references.contexts.delete(params.executionContextId as number)) {
                    return false;
                }
                this.resetDocumentReferences();
                break;
            case 'Runtime.executionContextsCleared':
                this.references.contexts.clear();
                this.resetDocumentReferences();
                break;
            case 'DOM.documentUpdated':
                this.resetDocumentReferences();
                break;
            case 'Runtime.consoleAPICalled':
                if (!this.references.contexts.has(params.executionContextId as number)) {
                    return false;
                }
                for (const value of params.args as unknown[]) {
                    this.rememberObject(value);
                }
                break;
            case 'Runtime.exceptionThrown': {
                const exception = params.exceptionDetails as { executionContextId?: number };
                if (exception.executionContextId === undefined || !this.references.contexts.has(exception.executionContextId)) {
                    return false;
                }
                this.rememberException(exception);
                break;
            }
            case 'Network.requestWillBeSent':
                if (params.type !== 'Document') {
                    return false;
                }
                this.remember('requests', params.requestId);
                return true;
            case 'Network.responseReceived':
                return params.type === 'Document' && this.references.requests.has(params.requestId as string);
            case 'Network.loadingFailed':
            case 'Network.loadingFinished':
                return this.references.requests.delete(params.requestId as string);
            default:
                break;
        }
        return true;
    }
}
