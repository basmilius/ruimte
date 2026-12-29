import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { z } from 'zod';
import { PageErrorCountsSchema, PageErrorsSchema } from './page-errors.ts';

const BrowserIdSchema = z.string().min(1).max(256);
const BrowserSizeSchema = z.number().int().min(1).max(4096);
const BrowserFrameSizeSchema = z.number().int().min(1).max(8192);
const BrowserDeviceScaleFactorSchema = z.number().finite().min(1).max(2);
const BrowserCoordinateSchema = z.number().finite().min(-4096).max(8192);
const BrowserModifiersSchema = z.number().int().min(0).max(15).optional();

export const BROWSER_FAVICON_MAX_BYTES = 128 * 1024;
export const BROWSER_FAVICON_MAX_DATA_URL_LENGTH = 180_000;

export const BrowserTargetPayloadSchema = z.object({ browserId: BrowserIdSchema });

export const BrowserOpenPayloadSchema = BrowserTargetPayloadSchema.extend({
    url: z.string().max(8192),
    width: BrowserSizeSchema,
    height: BrowserSizeSchema,
    deviceScaleFactor: BrowserDeviceScaleFactorSchema.optional(),
    stream: z.enum(['http', 'events']).optional(),
    // Asks for the frames of `events` as binary live frames; a connection that cannot carry them gets base64 in JSON.
    binary: z.boolean().optional()
});

export const BrowserNavigatePayloadSchema = BrowserTargetPayloadSchema.extend({ url: z.string().max(8192) });

export const BrowserResizePayloadSchema = BrowserTargetPayloadSchema.extend({
    width: BrowserSizeSchema,
    height: BrowserSizeSchema,
    deviceScaleFactor: BrowserDeviceScaleFactorSchema.optional()
});

export const BrowserCommandPayloadSchema = BrowserTargetPayloadSchema.extend({
    command: z.enum(['back', 'forward', 'reload', 'stop']),
    ignoreCache: z.boolean().optional()
});

const PointerInputSchema = z.object({
    kind: z.literal('pointer'),
    phase: z.enum(['down', 'move', 'up']),
    x: BrowserCoordinateSchema,
    y: BrowserCoordinateSchema,
    button: z.enum(['left', 'middle', 'right']).optional(),
    buttons: z.number().int().min(0).max(7).optional(),
    /* Which press of a double or triple click a press or a release belongs to; absent is a single click. */
    clickCount: z.number().int().min(1).max(3).optional(),
    modifiers: BrowserModifiersSchema
});

const WheelInputSchema = z.object({
    kind: z.literal('wheel'),
    x: BrowserCoordinateSchema,
    y: BrowserCoordinateSchema,
    deltaX: z.number().finite().min(-10000).max(10000),
    deltaY: z.number().finite().min(-10000).max(10000),
    modifiers: BrowserModifiersSchema
});

const KeyInputSchema = z.object({
    kind: z.literal('key'),
    phase: z.enum(['down', 'up']),
    key: z.string().max(128),
    code: z.string().max(128),
    text: z.string().max(16).optional(),
    modifiers: BrowserModifiersSchema
});

const TextInputSchema = z.object({ kind: z.literal('text'), text: z.string().max(65536) });

export const BrowserInputPayloadSchema = BrowserTargetPayloadSchema.extend({
    input: z.discriminatedUnion('kind', [PointerInputSchema, WheelInputSchema, KeyInputSchema, TextInputSchema])
});

const DevServerPortSchema = z.number().int().min(1).max(65535);

/* The ports a splash asks about at once, which is the table in `apps/client/src/browser/dev-servers.ts`. */
export const BrowserDevServersPayloadSchema = z.object({
    ports: z.array(DevServerPortSchema).min(1).max(32),
    /* Asks on this address alone. Without it a port is asked on `127.0.0.1` and then on `::1`. */
    host: z.enum(['127.0.0.1', '::1']).optional()
});

export const DevServerSchema = z.object({
    port: DevServerPortSchema,
    /* What the page at the root of that port calls itself, where it answered with a name. */
    title: z.string().max(200).optional(),
    /* Set when nothing answered on `127.0.0.1` and the server is on `::1` alone. */
    host: z.literal('::1').optional()
});

export const BrowserDevServersResultSchema = z.object({ servers: z.array(DevServerSchema).max(32) });

export const BrowserInfoSchema = z.object({
    browserId: BrowserIdSchema,
    url: z.string(),
    title: z.string(),
    loading: z.boolean(),
    canGoBack: z.boolean(),
    canGoForward: z.boolean(),
    error: z.string().nullable(),
    streamId: z.string().min(1).max(256).optional(),
    favicon: z
        .string()
        .max(BROWSER_FAVICON_MAX_DATA_URL_LENGTH)
        .regex(/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/]+=*$/i)
        .nullable()
        .optional(),
    /* Absent from a daemon before `browser.errors`, which lists them. */
    pageErrors: PageErrorCountsSchema.optional()
});

/* What a page the machine runs for this client put on its console; null when it runs none. */
export const BrowserErrorsResultSchema = z.object({ pageErrors: PageErrorsSchema.nullable() });

export const BrowserFrameSchema = z.object({
    browserId: BrowserIdSchema,
    sequence: z.number().int().min(0).max(0xffffffff),
    width: BrowserFrameSizeSchema,
    height: BrowserFrameSizeSchema,
    data: z.string().max(11 * 1024 * 1024)
});

export type BrowserInfo = z.infer<typeof BrowserInfoSchema>;
export type BrowserFrame = z.infer<typeof BrowserFrameSchema>;
export type BrowserInput = z.infer<typeof BrowserInputPayloadSchema>['input'];
export type DevServer = z.infer<typeof DevServerSchema>;

/*
 * What an agent may ask of a page it has a line to: where to go, through the history it already
 * has, and a picture of what stands there. Never a click, a keystroke or a scroll: an agent works
 * a page by its address, and typing into one is a person's.
 */
export const BrowserDriveActionSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('state') }),
    z.object({ kind: z.literal('go'), url: z.string().max(8192) }),
    z.object({ kind: z.literal('back') }),
    z.object({ kind: z.literal('forward') }),
    z.object({ kind: z.literal('reload'), ignoreCache: z.boolean().optional() }),
    z.object({ kind: z.literal('stop') }),
    z.object({ kind: z.literal('shot') }),
    /* What the page says; a client from before this leaves it unanswered, so the page reads without its text. */
    z.object({ kind: z.literal('text') })
]);

/*
 * Where a page stands, as the client that holds it knows it. Smaller than `BrowserInfo` on purpose:
 * a stream and an icon belong to the client drawing the page, and neither says anything to an agent.
 */
export const BrowserPageStateSchema = z.object({
    browserId: BrowserIdSchema,
    url: z.string().max(8192),
    title: z.string().max(1024),
    loading: z.boolean(),
    canGoBack: z.boolean(),
    canGoForward: z.boolean(),
    /* What the last load failed on, in the browser's own words; null when it arrived. */
    error: z.string().max(1024).nullable(),
    /* Absent from a client before `browser.errors`. */
    pageErrors: PageErrorCountsSchema.optional()
});

const BrowserControlVersionSchema = z.literal(1);
export const BrowserControlTargetSchema = z.strictObject({
    projectId: BrowserIdSchema,
    kind: z.enum(['node', 'view']),
    id: BrowserIdSchema
});

export const BrowserControlBindingSchema = z.strictObject({
    version: BrowserControlVersionSchema,
    target: BrowserControlTargetSchema,
    pageId: BrowserIdSchema,
    generation: BrowserIdSchema,
    route: BrowserIdSchema
});

export const BrowserControlHoldSchema = BrowserControlBindingSchema.omit({ generation: true }).extend({
    partition: BrowserIdSchema
});

/* A control identity is rechecked against the saved setting before a hold may bind a page. */
export const BrowserHoldPayloadSchema = z.object({
    state: BrowserPageStateSchema,
    control: BrowserControlHoldSchema.optional()
});

const BrowserControlMessageSchema = z.strictObject({
    binding: BrowserControlBindingSchema,
    seq: z.int().nonnegative()
});
const BrowserControlCallSchema = BrowserControlMessageSchema.extend({
    requestId: BrowserIdSchema
});
const BrowserControlMethodSchema = z.string().min(1).max(256);
const BrowserControlObjectSchema = z.record(z.string(), z.json());
const BrowserControlErrorSchema = z.strictObject({
    code: z.int(),
    message: z.string().min(1).max(1024)
});

export const BROWSER_CONTROL_COMMAND_MAX_BYTES = 1024 * 1024;
export const BROWSER_CONTROL_REPLY_MAX_BYTES = 1024 * 1024;
export const BROWSER_CONTROL_EVENT_MAX_BYTES = 256 * 1024;

const browserControlEncoder = new TextEncoder();

function browserControlFits(message: unknown, limit: number): boolean {
    return browserControlEncoder.encode(JSON.stringify(message)).byteLength <= limit;
}

export const BrowserControlCommandSchema = BrowserControlCallSchema.extend({
    /* Absolute Unix time in milliseconds so each recipient can reject an expired command independently. */
    deadline: z.int().positive(),
    method: BrowserControlMethodSchema,
    params: BrowserControlObjectSchema
}).refine((message) => browserControlFits(message, BROWSER_CONTROL_COMMAND_MAX_BYTES), 'Browser control command exceeds the byte limit');

function browserControlReplyFits(message: unknown): boolean {
    return browserControlFits(message, BROWSER_CONTROL_REPLY_MAX_BYTES);
}

export const BrowserControlReplySchema = z.union([
    BrowserControlCallSchema.extend({ result: BrowserControlObjectSchema }).refine(browserControlReplyFits, 'Browser control reply exceeds the byte limit'),
    BrowserControlCallSchema.extend({ error: BrowserControlErrorSchema }).refine(browserControlReplyFits, 'Browser control reply exceeds the byte limit')
]);

export const BrowserControlEventSchema = BrowserControlMessageSchema.extend({
    method: BrowserControlMethodSchema,
    params: BrowserControlObjectSchema
}).refine((message) => browserControlFits(message, BROWSER_CONTROL_EVENT_MAX_BYTES), 'Browser control event exceeds the byte limit');

export const BrowserControlCloseSchema = BrowserControlMessageSchema;
export const BrowserControlClosedSchema = BrowserControlMessageSchema;

/* The holder applies the daemon's current port reservations before running a command for this binding. */
export const BrowserControlPortsSchema = BrowserControlMessageSchema.extend({
    reservedPorts: z.array(DevServerPortSchema).max(65535)
});

const BrowserControlSetTargetSchema = z.strictObject({
    version: BrowserControlVersionSchema,
    target: BrowserControlTargetSchema,
    expectedGeneration: BrowserIdSchema.nullable()
});

export const BrowserControlSetPayloadSchema = z.union([
    BrowserControlSetTargetSchema.extend({
        enabled: z.literal(true),
        pageId: BrowserIdSchema,
        route: BrowserIdSchema
    }),
    BrowserControlSetTargetSchema.extend({ enabled: z.literal(false) }),
    z.strictObject({
        version: BrowserControlVersionSchema,
        projectId: BrowserIdSchema,
        stopAll: z.literal(true)
    })
]);

export const BrowserControlStatePayloadSchema = z.strictObject({
    version: BrowserControlVersionSchema,
    projectId: BrowserIdSchema
});

export const BrowserControlStatusSchema = z.enum(['disabled', 'enabled', 'unavailable', 'in-use', 'revoking']);
export const BrowserControlChangedSchema = z.strictObject({
    version: BrowserControlVersionSchema,
    target: BrowserControlTargetSchema,
    enabled: z.boolean(),
    generation: BrowserIdSchema.nullable(),
    status: BrowserControlStatusSchema,
    agentName: z.string().min(1).max(256).optional()
});

export const BrowserControlStateResultSchema = BrowserControlStatePayloadSchema.extend({
    targets: z.array(BrowserControlChangedSchema)
});

export type BrowserControlTarget = z.infer<typeof BrowserControlTargetSchema>;
export type BrowserControlBinding = z.infer<typeof BrowserControlBindingSchema>;
export type BrowserControlHold = z.infer<typeof BrowserControlHoldSchema>;
export type BrowserControlCommand = z.infer<typeof BrowserControlCommandSchema>;
export type BrowserControlReply = z.infer<typeof BrowserControlReplySchema>;
export type BrowserControlEvent = z.infer<typeof BrowserControlEventSchema>;
export type BrowserControlClose = z.infer<typeof BrowserControlCloseSchema>;
export type BrowserControlClosed = z.infer<typeof BrowserControlClosedSchema>;
export type BrowserControlPorts = z.infer<typeof BrowserControlPortsSchema>;
export type BrowserControlSet = z.infer<typeof BrowserControlSetPayloadSchema>;
export type BrowserControlChanged = z.infer<typeof BrowserControlChangedSchema>;
export type BrowserControlState = z.infer<typeof BrowserControlStateResultSchema>;

/* One ask, to the clients holding that page. `askId` is what the answer comes back under. */
export const BrowserDriveEventSchema = z.object({
    askId: z.string().min(1).max(128),
    browserId: BrowserIdSchema,
    action: BrowserDriveActionSchema
});

export const BROWSER_TEXT_MAX_CHARS = 40_000;

/* What a page says as a reader sees it, the same on the daemon's own page and in a client's <webview>:
   `innerText` leaves out what is hidden and keeps the line breaks the layout makes. */
export const PAGE_TEXT_EXPRESSION = `(document.body ? document.body.innerText : '').slice(0, ${BROWSER_TEXT_MAX_CHARS})`;

/* A png of the page, base64, which is only ever the answer to a shot. */
const BrowserShotSchema = z.string().max(16 * 1024 * 1024);

export const BrowserDriveResultPayloadSchema = z.object({
    askId: z.string().min(1).max(128),
    state: BrowserPageStateSchema.optional(),
    image: BrowserShotSchema.optional(),
    /* The visible text of the page, which is only ever the answer to a text ask. */
    text: z.string().max(BROWSER_TEXT_MAX_CHARS).optional(),
    /* What the page put on its console, beside its text. */
    pageErrors: PageErrorsSchema.optional(),
    /* Why it did not happen; absent when it did. */
    error: z.string().max(1024).optional()
});

export type BrowserDriveAction = z.infer<typeof BrowserDriveActionSchema>;
export type BrowserPageState = z.infer<typeof BrowserPageStateSchema>;
export type BrowserDriveEvent = z.infer<typeof BrowserDriveEventSchema>;
export type BrowserDriveResult = z.infer<typeof BrowserDriveResultPayloadSchema>;

// Whether an address reaches the computer that opens it, matched on the hostname as WHATWG URL parsing normalizes it.
export function isLoopbackBrowserUrl(value: string): boolean {
    const url = URL.parse(value);
    if (!url) {
        return false;
    }
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    return (
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        /^127\./.test(hostname) ||
        hostname === '[::1]' ||
        hostname === '0.0.0.0' ||
        hostname === '[::]' ||
        hostname === '[::ffff:0:0]' ||
        /^\[::ffff:7f[0-9a-f]{2}:/.test(hostname)
    );
}

export const BROWSER_REQUEST_SCHEMAS = {
    'browser.open': { payload: BrowserOpenPayloadSchema, result: BrowserInfoSchema },
    'browser.detach': { payload: BrowserTargetPayloadSchema, result: EmptySchema },
    'browser.kill': { payload: BrowserTargetPayloadSchema, result: EmptySchema },
    'browser.navigate': { payload: BrowserNavigatePayloadSchema, result: BrowserInfoSchema },
    'browser.command': { payload: BrowserCommandPayloadSchema, result: BrowserInfoSchema },
    'browser.resize': { payload: BrowserResizePayloadSchema, result: EmptySchema },
    'browser.input': { payload: BrowserInputPayloadSchema, result: EmptySchema },
    'browser.devServers': { payload: BrowserDevServersPayloadSchema, result: BrowserDevServersResultSchema },
    'browser.errors': { payload: BrowserTargetPayloadSchema, result: BrowserErrorsResultSchema },
    'browser.hold': { payload: BrowserHoldPayloadSchema, result: EmptySchema },
    'browser.release': { payload: BrowserTargetPayloadSchema, result: EmptySchema },
    'browser.driveResult': { payload: BrowserDriveResultPayloadSchema, result: EmptySchema },
    'browser.controlSet': { payload: BrowserControlSetPayloadSchema, result: BrowserControlStateResultSchema },
    'browser.controlState': { payload: BrowserControlStatePayloadSchema, result: BrowserControlStateResultSchema },
    'browser.controlReply': { payload: BrowserControlReplySchema, result: EmptySchema },
    'browser.controlEvent': { payload: BrowserControlEventSchema, result: EmptySchema },
    'browser.controlClose': { payload: BrowserControlCloseSchema, result: EmptySchema },
    'browser.controlClosed': { payload: BrowserControlClosedSchema, result: EmptySchema }
} as const;

export const BROWSER_EVENT_SCHEMAS = {
    'browser.frame': BrowserFrameSchema,
    'browser.status': BrowserInfoSchema,
    'browser.drive': BrowserDriveEventSchema,
    'browser.controlChanged': BrowserControlChangedSchema,
    'browser.controlCommand': BrowserControlCommandSchema,
    'browser.controlClose': BrowserControlCloseSchema,
    'browser.controlClosed': BrowserControlClosedSchema,
    'browser.controlPorts': BrowserControlPortsSchema
} as const;
