import { z } from 'zod';
import {
    boolean,
    domNode,
    empty,
    evaluation,
    frameTree,
    integer,
    json,
    key,
    natural,
    navigationUrl,
    number,
    rectangle,
    remoteObject,
    text,
    utilityWorld,
    viewport
} from './shapes';

const objectReference = z.strictObject({ objectId: key });
const nodeFields = z.strictObject({
    nodeId: natural.optional(),
    backendNodeId: natural.optional(),
    objectId: key.optional()
});
function hasNode(value: z.infer<typeof nodeFields>): boolean {
    return [value.nodeId, value.backendNodeId, value.objectId].filter((id) => id !== undefined).length === 1;
}
const nodeReference = nodeFields.refine(hasNode);
const evaluationOptions = {
    returnByValue: boolean.optional(),
    awaitPromise: boolean.optional(),
    userGesture: boolean.optional(),
    silent: boolean.optional()
};
const quad = z.array(number).length(8);
const inputOptions = {
    modifiers: natural.max(15).optional(),
    timestamp: number.optional()
};
const historyEntry = z.strictObject({
    id: integer,
    url: text,
    userTypedURL: text,
    title: text,
    transitionType: key
});

export const commands = {
    'Page.enable': [empty, empty],
    'Page.getFrameTree': [empty, z.strictObject({ frameTree })],
    'Page.setLifecycleEventsEnabled': [z.strictObject({ enabled: boolean }), empty],
    'Page.createIsolatedWorld': [
        z
            .strictObject({ frameId: key, worldName: utilityWorld, grantUniveralAccess: boolean.optional() })
            .transform((value) => ({ ...value, grantUniveralAccess: false })),
        z.strictObject({ executionContextId: natural })
    ],
    'Page.addScriptToEvaluateOnNewDocument': [
        z.strictObject({ source: text.max(65_536), worldName: utilityWorld.optional(), runImmediately: boolean.optional() }),
        z.strictObject({ identifier: key })
    ],
    'Page.removeScriptToEvaluateOnNewDocument': [z.strictObject({ identifier: key }), empty],
    'Page.navigate': [
        z
            .strictObject({ url: navigationUrl, frameId: key.optional(), referrerPolicy: z.literal('unsafeUrl').optional() })
            // Playwright sends this policy even when it supplies no referrer.
            .transform(({ referrerPolicy: _referrerPolicy, ...params }) => params),
        z
            .strictObject({ frameId: key, loaderId: text.optional(), errorText: text.optional(), isDownload: boolean.optional() })
            .transform(({ errorText, ...result }) => (errorText ? { ...result, errorText: 'Navigation failed' } : result))
    ],
    'Page.reload': [z.strictObject({ ignoreCache: boolean.optional() }), empty],
    'Page.getNavigationHistory': [empty, z.strictObject({ currentIndex: integer, entries: z.array(historyEntry) })],
    'Page.navigateToHistoryEntry': [z.strictObject({ entryId: integer }), empty],
    'Page.captureScreenshot': [
        z
            .strictObject({
                format: z.enum(['jpeg', 'png', 'webp']).optional(),
                quality: natural.max(100).optional(),
                clip: viewport.optional(),
                fromSurface: z.literal(true).optional(),
                captureBeyondViewport: boolean.optional(),
                optimizeForSpeed: boolean.optional()
            })
            .refine(({ clip }) => !clip || (clip.width > 0 && clip.height > 0 && clip.width * clip.height * clip.scale ** 2 <= 16_000_000)),
        z.strictObject({ data: z.base64() })
    ],
    'Page.getLayoutMetrics': [
        empty,
        z.strictObject({
            cssLayoutViewport: z.strictObject({ pageX: number, pageY: number, clientWidth: number, clientHeight: number }),
            cssVisualViewport: z.strictObject({
                offsetX: number,
                offsetY: number,
                pageX: number,
                pageY: number,
                clientWidth: number,
                clientHeight: number,
                scale: number,
                zoom: number.optional()
            }),
            cssContentSize: rectangle,
            // Older clients still read the deprecated fields.
            layoutViewport: z.strictObject({ pageX: number, pageY: number, clientWidth: number, clientHeight: number }).optional(),
            visualViewport: z
                .strictObject({
                    offsetX: number,
                    offsetY: number,
                    pageX: number,
                    pageY: number,
                    clientWidth: number,
                    clientHeight: number,
                    scale: number,
                    zoom: number.optional()
                })
                .optional(),
            contentSize: rectangle.optional()
        })
    ],
    'Runtime.enable': [empty, empty],
    'Runtime.evaluate': [z.strictObject({ expression: text, contextId: natural.optional(), ...evaluationOptions }), evaluation],
    'Runtime.callFunctionOn': [
        z
            .strictObject({
                functionDeclaration: text,
                objectId: key.optional(),
                executionContextId: natural.optional(),
                arguments: z
                    .array(
                        z.union([
                            objectReference,
                            z.strictObject({ value: json }),
                            z.strictObject({ unserializableValue: z.string().regex(/^(?:-?Infinity|NaN|-0|-?\d+n)$/) }),
                            empty
                        ])
                    )
                    .max(1024)
                    .optional(),
                ...evaluationOptions
            })
            .refine((value) => (value.objectId === undefined) !== (value.executionContextId === undefined)),
        evaluation
    ],
    'Runtime.releaseObject': [objectReference, empty],
    'Runtime.getProperties': [
        objectReference.extend({ ownProperties: boolean.optional(), accessorPropertiesOnly: boolean.optional() }),
        z.object({
            result: z.array(
                z.strictObject({
                    name: text,
                    value: remoteObject.optional(),
                    writable: boolean.optional(),
                    get: remoteObject.optional(),
                    set: remoteObject.optional(),
                    configurable: boolean,
                    enumerable: boolean,
                    wasThrown: boolean.optional(),
                    isOwn: boolean.optional(),
                    symbol: remoteObject.optional()
                })
            ),
            exceptionDetails: evaluation.shape.exceptionDetails
        })
    ],
    'Runtime.runIfWaitingForDebugger': [empty, empty],
    'DOM.describeNode': [nodeReference, z.strictObject({ node: domNode })],
    'DOM.resolveNode': [nodeFields.extend({ executionContextId: natural.optional() }).refine(hasNode), z.strictObject({ object: remoteObject })],
    'DOM.getContentQuads': [nodeReference, z.strictObject({ quads: z.array(quad) })],
    'DOM.getBoxModel': [
        nodeReference,
        z.strictObject({
            model: z.strictObject({
                content: quad,
                padding: quad,
                border: quad,
                margin: quad,
                width: natural,
                height: natural,
                shapeOutside: z
                    .strictObject({
                        bounds: quad,
                        shape: z.array(json),
                        marginShape: z.array(json)
                    })
                    .optional()
            })
        })
    ],
    'DOM.scrollIntoViewIfNeeded': [nodeFields.extend({ rect: rectangle.optional() }).refine(hasNode), empty],
    'DOM.getNodeForLocation': [
        z.strictObject({ x: integer, y: integer, ignorePointerEventsNone: boolean.optional() }),
        z.strictObject({ backendNodeId: natural, frameId: key, nodeId: natural.optional() })
    ],
    'Input.dispatchMouseEvent': [
        z
            .strictObject({
                type: z.enum(['mousePressed', 'mouseReleased', 'mouseMoved', 'mouseWheel']),
                x: number,
                y: number,
                ...inputOptions,
                button: z.enum(['none', 'left', 'middle', 'right', 'back', 'forward']).optional(),
                buttons: natural.max(31).optional(),
                clickCount: natural.optional(),
                deltaX: number.optional(),
                deltaY: number.optional(),
                pointerType: z.literal('mouse').optional(),
                force: z.literal([0, 0.5]).optional()
            })
            .transform(({ force: _force, ...params }) => params),
        empty
    ],
    'Input.dispatchKeyEvent': [
        z.strictObject({
            type: z.enum(['keyDown', 'keyUp', 'rawKeyDown', 'char']),
            ...inputOptions,
            text: text.optional(),
            unmodifiedText: text.optional(),
            keyIdentifier: text.optional(),
            code: text.optional(),
            key: text.optional(),
            windowsVirtualKeyCode: natural.optional(),
            nativeVirtualKeyCode: natural.optional(),
            autoRepeat: boolean.optional(),
            isKeypad: boolean.optional(),
            isSystemKey: z.literal(false).optional(),
            location: natural.max(3).optional(),
            commands: z.array(z.never()).length(0).optional()
        }),
        empty
    ],
    'Input.insertText': [z.strictObject({ text }), empty],
    'Network.enable': [empty, empty]
} satisfies Record<string, readonly [z.ZodType, z.ZodType]>;

export type PageMethod = keyof typeof commands;
