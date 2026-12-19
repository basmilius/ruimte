import { z } from 'zod';

export const key = z.string().min(1).max(2048);
export const text = z.string();
export const integer = z.int();
export const natural = integer.nonnegative();
export const number = z.number();
export const boolean = z.boolean();
export const json = z.json();
export const empty = z.strictObject({});
export const rectangle = z.strictObject({ x: number, y: number, width: number, height: number });
export const viewport = rectangle.extend({
    width: number.positive().max(16384),
    height: number.positive().max(16384),
    scale: number.positive().max(4)
});
export const utilityWorld = z.string().regex(/^__playwright_utility_world_(?:_|page@[a-f0-9]{32})$/);

export const navigationUrl = text.refine((value) => {
    if (value === 'about:blank') {
        return true;
    }
    try {
        const url = new URL(value);
        return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
    } catch {
        return false;
    }
});
const resourceType = z.enum([
    'Document',
    'Stylesheet',
    'Image',
    'Media',
    'Font',
    'Script',
    'TextTrack',
    'XHR',
    'Fetch',
    'Prefetch',
    'EventSource',
    'WebSocket',
    'Manifest',
    'SignedExchange',
    'Ping',
    'CSPViolationReport',
    'Preflight',
    'FedCM',
    'Other'
]);

export const remoteObject = z.strictObject({
    type: z.enum(['object', 'function', 'undefined', 'string', 'number', 'boolean', 'symbol', 'bigint']),
    subtype: key.optional(),
    className: key.optional(),
    value: json.optional(),
    unserializableValue: key.optional(),
    description: text.optional(),
    objectId: key.optional()
});

export const stack: z.ZodType = z.object({
    description: text.optional(),
    callFrames: z.array(z.strictObject({ functionName: text, scriptId: key, url: text, lineNumber: natural, columnNumber: natural })),
    get parent() {
        return stack.optional();
    }
});

export const exception = z.object({
    exceptionId: natural,
    text,
    lineNumber: natural,
    columnNumber: natural,
    scriptId: key.optional(),
    url: text.optional(),
    stackTrace: stack.optional(),
    exception: remoteObject.optional(),
    executionContextId: natural.optional()
});

export const evaluation = z.strictObject({ result: remoteObject, exceptionDetails: exception.optional() });

export const frame = z.strictObject({
    id: key,
    parentId: key.optional(),
    loaderId: text,
    name: text.optional(),
    url: text,
    urlFragment: text.optional(),
    domainAndRegistry: text.optional(),
    securityOrigin: text,
    securityOriginDetails: z.strictObject({ isLocalhost: boolean }).optional(),
    mimeType: text,
    unreachableUrl: text.optional(),
    adFrameStatus: z.strictObject({ adFrameType: key, explanations: z.array(key).optional() }).optional(),
    secureContextType: key.optional(),
    crossOriginIsolatedContextType: key.optional(),
    gatedAPIFeatures: z.array(key).optional()
});

interface FrameTree {
    frame: z.infer<typeof frame>;
    childFrames?: FrameTree[];
}
export const frameTree: z.ZodType<FrameTree> = z.strictObject({
    frame,
    get childFrames() {
        return z.array(frameTree).optional();
    }
});

interface DomNode {
    nodeId: number;
    parentId?: number;
    backendNodeId: number;
    frameId?: string;
    children?: DomNode[];
}
export const domNode: z.ZodType<DomNode> = z
    .strictObject({
        nodeId: natural,
        parentId: natural.optional(),
        backendNodeId: natural,
        nodeType: natural,
        nodeName: text,
        localName: text,
        nodeValue: text,
        childNodeCount: natural.optional(),
        get children() {
            return z.array(domNode).optional();
        },
        attributes: z.array(text).optional(),
        documentURL: text.optional(),
        baseURL: text.optional(),
        publicId: text.optional(),
        systemId: text.optional(),
        internalSubset: text.optional(),
        xmlVersion: text.optional(),
        name: text.optional(),
        value: text.optional(),
        pseudoType: key.optional(),
        shadowRootType: key.optional(),
        shadowRoots: z.array(z.unknown()).optional(),
        frameId: key.optional(),
        isSVG: boolean.optional(),
        compatibilityMode: key.optional()
    })
    .transform(({ shadowRoots: _shadowRoots, ...node }) => node);

function networkAddress(value: string): string {
    try {
        const url = new URL(value);
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            return url.origin + url.pathname;
        }
    } catch {
        return '';
    }
    return '';
}

// Parse only the fields needed for navigation signals. The output schemas have no headers or body.
export const requestEvent = z
    .object({
        requestId: key,
        loaderId: text,
        documentURL: text,
        request: z.object({ url: text, method: key, headers: z.unknown().optional() }),
        timestamp: number,
        wallTime: number,
        type: resourceType.optional(),
        frameId: key.optional()
    })
    .transform(({ request, ...event }) => ({
        ...event,
        documentURL: networkAddress(event.documentURL),
        request: { url: networkAddress(request.url), method: request.method, headers: {} },
        initiator: { type: 'other' },
        redirectHasExtraInfo: false
    }));

export const responseEvent = z
    .object({
        requestId: key,
        loaderId: text,
        timestamp: number,
        type: resourceType,
        frameId: key.optional(),
        response: z.object({
            url: text,
            status: natural,
            statusText: text.optional(),
            mimeType: text,
            encodedDataLength: number
        })
    })
    .transform(({ response, ...event }) => ({
        ...event,
        response: { ...response, url: networkAddress(response.url), statusText: '', headers: {}, securityState: 'unknown' },
        hasExtraInfo: false
    }));
