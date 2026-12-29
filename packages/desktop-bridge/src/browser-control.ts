import {
    BrowserControlBindingSchema,
    BrowserControlClosedSchema,
    BrowserControlCloseSchema,
    BrowserControlCommandSchema,
    BrowserControlEventSchema,
    BrowserControlPortsSchema,
    BrowserControlReplySchema,
    type BrowserControlBinding,
    type BrowserControlClose,
    type BrowserControlClosed,
    type BrowserControlCommand,
    type BrowserControlEvent,
    type BrowserControlPorts,
    type BrowserControlReply
} from '@ruimte/contracts';

export const BROWSER_CONTROL_ARGUMENT = '--ruimte-browser-control=1';

export type { BrowserControlPorts };

export interface BrowserControlAttachment extends BrowserControlPorts {
    webContentsId: number;
}

export type BrowserControlToDesktop =
    | { kind: 'command'; message: BrowserControlCommand }
    | { kind: 'close'; message: BrowserControlClose }
    | { kind: 'closed'; message: BrowserControlClosed };

export type BrowserControlFromDesktop =
    | { kind: 'reply'; message: BrowserControlReply }
    | { kind: 'event'; message: BrowserControlEvent }
    | { kind: 'close'; message: BrowserControlClose }
    | { kind: 'closed'; message: BrowserControlClosed };

const toDesktop = {
    command: BrowserControlCommandSchema,
    close: BrowserControlCloseSchema,
    closed: BrowserControlClosedSchema
};

const fromDesktop = {
    reply: BrowserControlReplySchema,
    event: BrowserControlEventSchema,
    close: BrowserControlCloseSchema,
    closed: BrowserControlClosedSchema
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseBrowserControlBinding(value: unknown): BrowserControlBinding | null {
    const parsed = BrowserControlBindingSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
}

export function sameBrowserControlBinding(left: BrowserControlBinding, right: BrowserControlBinding): boolean {
    return (
        left.version === right.version &&
        left.target.projectId === right.target.projectId &&
        left.target.kind === right.target.kind &&
        left.target.id === right.target.id &&
        left.pageId === right.pageId &&
        left.generation === right.generation &&
        left.route === right.route
    );
}

export function parseBrowserControlPorts(value: unknown): BrowserControlPorts | null {
    const parsed = BrowserControlPortsSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
}

export function parseBrowserControlAttachment(value: unknown): BrowserControlAttachment | null {
    if (!isRecord(value)) {
        return null;
    }
    const { webContentsId: guestId, ...snapshot } = value;
    if (typeof guestId !== 'number' || !Number.isSafeInteger(guestId) || guestId < 1) {
        return null;
    }
    const ports = parseBrowserControlPorts(snapshot);
    return ports && { ...ports, webContentsId: guestId };
}

export function parseBrowserControlToDesktop(value: unknown): BrowserControlToDesktop | null {
    return parseMessage(value, toDesktop);
}

export function parseBrowserControlFromDesktop(value: unknown): BrowserControlFromDesktop | null {
    return parseMessage(value, fromDesktop);
}

type ParsedMessage<S> = {
    [K in keyof S]: S[K] extends { _output: infer T } ? { kind: K; message: T } : never;
}[keyof S];

function parseMessage<
    S extends Record<
        string,
        {
            safeParse(value: unknown): { success: true; data: unknown } | { success: false };
        }
    >
>(value: unknown, schemas: S): ParsedMessage<S> | null {
    if (!isRecord(value) || Object.keys(value).length !== 2 || typeof value.kind !== 'string' || !Object.hasOwn(schemas, value.kind)) {
        return null;
    }
    try {
        const parsed = schemas[value.kind]?.safeParse(value.message);
        // The discriminant selects the schema used to produce the result.
        return parsed?.success ? ({ kind: value.kind, message: parsed.data } as ParsedMessage<S>) : null;
    } catch {
        // Structured clone can deliver cyclic objects, which the JSON schema cannot parse.
        return null;
    }
}

export function subscribeBrowserControl(
    binding: BrowserControlBinding,
    listen: (listener: (value: unknown) => void) => () => void,
    listener: (event: BrowserControlFromDesktop) => void
): () => void {
    const expected = parseBrowserControlBinding(binding);
    if (!expected || typeof listener !== 'function') {
        return () => {};
    }
    let active = true;
    const unsubscribe = listen((value) => {
        if (!active) {
            return;
        }
        const event = parseBrowserControlFromDesktop(value);
        if (event && sameBrowserControlBinding(expected, event.message.binding)) {
            listener(event);
        }
    });
    return () => {
        if (active) {
            active = false;
            unsubscribe();
        }
    };
}
