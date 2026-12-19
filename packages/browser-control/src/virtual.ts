import { z } from 'zod';
import { CONTROL_COMMAND_BYTES, CONTROL_EVENT_BYTES, CONTROL_MAX_PENDING, CONTROL_REPLY_BYTES, CONTROL_TIMEOUT_MS, fits, stringFits } from './limits';
import { controlClock, ControlError, PageControl, type ControlClock, type ControlData, type ControlEvent, type ControlPagePort } from './page';
import { boolean, empty, key, natural, text } from './shapes';

export const VIRTUAL_TARGET = 'ruimte-page';
export const VIRTUAL_SESSION = 'ruimte-page-session';

const envelope = z.strictObject({
    id: natural,
    method: key.max(256),
    sessionId: z.literal(VIRTUAL_SESSION).optional(),
    params: z.record(z.string(), z.unknown()).default({})
});
const targetReference = z.strictObject({ targetId: z.literal(VIRTUAL_TARGET).optional() });
const filter = z
    .array(z.strictObject({ type: key.optional(), exclude: boolean.optional() }))
    .max(16)
    .optional();
const autoAttach = z.strictObject({
    autoAttach: z.literal(true),
    waitForDebuggerOnStart: boolean,
    flatten: z.literal(true),
    filter
});
const defaultMediaFeature = z.discriminatedUnion('name', [
    z.strictObject({ name: z.literal('prefers-color-scheme'), value: z.literal(['', 'light']) }),
    z.strictObject({ name: z.literal('prefers-reduced-motion'), value: z.literal(['', 'no-preference']) }),
    z.strictObject({ name: z.literal('forced-colors'), value: z.literal(['', 'none']) }),
    z.strictObject({ name: z.literal('prefers-contrast'), value: z.literal(['', 'no-preference']) })
]);

export interface VirtualPage {
    product: string;
    userAgent: string;
    protocolVersion: string;
    revision: string;
    jsVersion: string;
}

export interface VirtualWire {
    // False means no space for this message. The endpoint must cap its own socket buffer.
    write(message: string): boolean;
    close(): void;
}

export class VirtualBrowser {
    private readonly page: PageControl;
    private readonly ids = new Set<number>();
    private attached = false;
    private closed = false;
    private sending = Promise.resolve();

    private readonly wire: VirtualWire;
    private readonly version: VirtualPage;
    private readonly clock: ControlClock;

    constructor(port: ControlPagePort, wire: VirtualWire, version: VirtualPage, clock: ControlClock = controlClock) {
        this.wire = wire;
        this.version = version;
        this.clock = clock;
        this.page = new PageControl(
            port,
            (event) => this.pageEvent(event),
            () => this.endWire(),
            clock
        );
    }

    async receive(message: string): Promise<void> {
        if (this.closed) {
            return;
        }
        let raw: unknown;
        if (stringFits(message, CONTROL_COMMAND_BYTES)) {
            try {
                raw = JSON.parse(message);
            } catch {
                this.close();
                return;
            }
        }
        if (raw === undefined || !fits(raw, CONTROL_COMMAND_BYTES)) {
            this.close();
            return;
        }
        const parsed = envelope.safeParse(raw);
        if (!parsed.success) {
            const id = (raw as { id?: unknown } | null)?.id;
            if (natural.safeParse(id).success && !this.ids.has(id as number)) {
                this.write({ id, error: { code: -32600, message: 'Invalid browser control message' } });
            } else {
                this.close();
            }
            return;
        }
        const { id, method, params, sessionId } = parsed.data;
        if (this.ids.has(id)) {
            this.close();
            return;
        }
        const addressing = sessionId ? { id, sessionId } : { id };
        if (this.ids.size >= CONTROL_MAX_PENDING) {
            this.write({ ...addressing, error: { code: -32000, message: 'Too many pending browser control commands' } });
            return;
        }
        this.ids.add(id);
        try {
            const result = sessionId ? await this.pageCommand(method, params) : this.browserCommand(method, params);
            this.write({ ...addressing, result });
            if (!sessionId && method === 'Target.detachFromTarget') {
                this.close();
            }
        } catch (failure) {
            const error =
                failure instanceof z.ZodError
                    ? new ControlError(-32602, 'Invalid browser control parameters')
                    : failure instanceof ControlError
                      ? failure
                      : new ControlError(-32000, 'Browser control command failed');
            this.write({ ...addressing, error: { code: error.code, message: error.message } });
        } finally {
            this.ids.delete(id);
        }
    }

    close(): void {
        if (!this.closed) {
            this.page.close();
        }
    }

    private endWire(): void {
        if (!this.closed) {
            this.closed = true;
            this.ids.clear();
            this.wire.close();
        }
    }

    private targetInfo(attached = this.attached): ControlData {
        return { targetId: VIRTUAL_TARGET, browserContextId: 'ruimte-default', type: 'page', title: '', url: 'about:blank', attached, canAccessOpener: false };
    }

    private browserCommand(method: string, params: unknown): object {
        switch (method) {
            case 'Browser.getVersion':
                empty.parse(params);
                return { ...this.version };
            case 'Target.getBrowserContexts':
                empty.parse(params);
                return { browserContextIds: [] };
            case 'Target.getTargetInfo':
                targetReference.parse(params);
                return { targetInfo: this.targetInfo() };
            case 'Target.getTargets':
                z.strictObject({ filter }).parse(params);
                return { targetInfos: [this.targetInfo()] };
            case 'Target.setDiscoverTargets': {
                const { discover } = z.strictObject({ discover: boolean, filter }).parse(params);
                if (discover) {
                    this.write({ method: 'Target.targetCreated', params: { targetInfo: this.targetInfo() } });
                }
                return {};
            }
            case 'Target.setAutoAttach':
                autoAttach.parse(params);
                this.attach();
                return {};
            case 'Target.attachToTarget':
                z.strictObject({ targetId: z.literal(VIRTUAL_TARGET), flatten: z.literal(true) }).parse(params);
                this.attach();
                return { sessionId: VIRTUAL_SESSION };
            case 'Target.detachFromTarget':
                z.strictObject({ sessionId: z.literal(VIRTUAL_SESSION) }).parse(params);
                if (!this.attached) {
                    throw new ControlError(-32000, 'Browser control page is not attached');
                }
                this.write({ method: 'Target.detachedFromTarget', params: { sessionId: VIRTUAL_SESSION, targetId: VIRTUAL_TARGET } });
                return {};
            case 'Browser.setDownloadBehavior':
                z.strictObject({
                    behavior: z.enum(['allowAndName', 'deny']),
                    downloadPath: text.optional(),
                    eventsEnabled: boolean.optional()
                }).parse(params);
                return {};
            default:
                throw new ControlError(-32601, 'Browser control method is unavailable');
        }
    }

    private attach(): void {
        if (!this.attached) {
            this.attached = true;
            this.write({
                method: 'Target.attachedToTarget',
                params: { sessionId: VIRTUAL_SESSION, targetInfo: this.targetInfo(), waitingForDebugger: false }
            });
        }
    }

    private async pageCommand(method: string, params: unknown): Promise<object> {
        if (!this.attached) {
            throw new ControlError(-32000, 'Browser control page is not attached');
        }
        switch (method) {
            case 'Target.setAutoAttach':
                autoAttach.parse(params);
                return {};
            case 'Target.getTargetInfo':
                targetReference.parse(params);
                return { targetInfo: this.targetInfo() };
            case 'Browser.getWindowForTarget':
                targetReference.parse(params);
                return { windowId: 1 };
            case 'Page.setInterceptFileChooserDialog':
                z.strictObject({ enabled: boolean }).parse(params);
                return {};
            case 'Emulation.setFocusEmulationEnabled':
                z.strictObject({ enabled: boolean }).parse(params);
                return {};
            case 'Emulation.setEmulatedMedia':
                // Refusing Playwright's defaults can end its attach before the main frame has arrived.
                z.strictObject({
                    media: z.literal('').optional(),
                    features: z.array(defaultMediaFeature).max(4).optional()
                }).parse(params);
                return {};
            case 'Runtime.addBinding':
                z.strictObject({ name: z.literal('__playwright__binding__') }).parse(params);
                return {};
            case 'Log.enable':
            case 'Inspector.enable':
                empty.parse(params);
                return {};
            default:
                return this.forward(method, params);
        }
    }

    private forward(method: string, params: unknown): Promise<ControlData> {
        // The machine channel permits one pending call per binding. Time spent waiting counts toward the deadline.
        const deadline = this.clock.now() + CONTROL_TIMEOUT_MS;
        const result = this.sending.then(() => this.page.run(method, params, deadline));
        this.sending = result.then(
            () => {},
            () => {}
        );
        return result;
    }

    private pageEvent(event: ControlEvent): void {
        if (this.attached) {
            this.write({ ...event, sessionId: VIRTUAL_SESSION }, CONTROL_EVENT_BYTES);
        }
    }

    private write(message: object, limit = CONTROL_REPLY_BYTES): void {
        if (!this.closed) {
            try {
                if (fits(message, limit) && this.wire.write(JSON.stringify(message))) {
                    return;
                }
            } catch {
                // A failed send releases the claim and detaches the page.
            }
            this.close();
        }
    }
}
