import { z } from 'zod';
import { boolean, empty, exception, frame, key, natural, number, remoteObject, requestEvent, responseEvent, text } from './shapes';

export const events = {
    'Page.frameAttached': z.object({ frameId: key, parentFrameId: key }),
    'Page.frameDetached': z.strictObject({ frameId: key, reason: z.enum(['remove', 'swap']) }),
    'Page.frameNavigated': z.strictObject({ frame, type: key.optional() }),
    'Page.navigatedWithinDocument': z.strictObject({ frameId: key, url: text, navigationType: key.optional() }),
    'Page.frameStartedLoading': z.strictObject({ frameId: key }),
    'Page.frameStoppedLoading': z.strictObject({ frameId: key }),
    'Page.lifecycleEvent': z.strictObject({ frameId: key, loaderId: text, name: key, timestamp: number }),
    'Page.domContentEventFired': z.strictObject({ timestamp: number }),
    'Page.loadEventFired': z.strictObject({ timestamp: number }),
    'Runtime.executionContextCreated': z.strictObject({
        context: z.strictObject({
            id: natural,
            origin: text,
            name: text,
            uniqueId: key.optional(),
            auxData: z.strictObject({ isDefault: boolean, type: key, frameId: key })
        })
    }),
    'Runtime.executionContextDestroyed': z.strictObject({
        executionContextId: natural,
        executionContextUniqueId: key.optional()
    }),
    'Runtime.executionContextsCleared': empty,
    'Runtime.consoleAPICalled': z.object({
        type: key,
        args: z.array(remoteObject),
        executionContextId: natural,
        timestamp: number
    }),
    'Runtime.exceptionThrown': z.strictObject({ timestamp: number, exceptionDetails: exception }),
    'DOM.documentUpdated': empty,
    'Network.requestWillBeSent': requestEvent,
    'Network.responseReceived': responseEvent,
    'Network.loadingFinished': z.object({ requestId: key, timestamp: number, encodedDataLength: number }),
    'Network.loadingFailed': z
        .object({ requestId: key, timestamp: number, canceled: boolean.optional() })
        .transform((event) => ({ ...event, type: 'Document', errorText: 'Navigation request failed' }))
} satisfies Record<string, z.ZodType>;
