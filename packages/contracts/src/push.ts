import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { PushHandleSchema } from '@ruimte/pulsar';
import { z } from 'zod';
import { QuietHoursSchema } from './quiet-hours.ts';

/*
 * What a device wants to hear of: an agent that needs a person (its approvals as well, while `approvals` is on),
 * a turn that finished, a process warning about a node. A subscription without `notify` hears of the first only.
 */
export const PushNotifyKindSchema = z.enum(['needs-you', 'turn', 'process']);
export type PushNotifyKind = z.infer<typeof PushNotifyKindSchema>;
export const PUSH_NOTIFY_DEFAULT: readonly PushNotifyKind[] = ['needs-you'];

/* The kinds for the nodes of one project, in place of the subscription's own `notify`; an empty list keeps the project quiet. */
export const PushProjectPreferenceSchema = z.object({
    projectId: z.string().min(1).max(256),
    notify: z.array(PushNotifyKindSchema).max(8)
});

/* A newer app may name a kind this machine does not know; it is dropped instead of refusing the whole subscription. */
const PushNotifyWordsSchema = z
    .array(z.string().min(1).max(64))
    .max(32)
    .transform((words) => words.filter((word): word is PushNotifyKind => PushNotifyKindSchema.safeParse(word).success));

export const PushSubscribePayloadSchema = z.object({
    handle: PushHandleSchema,
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    follow: z.array(z.string().min(1).max(256)).max(500),
    approvals: z.boolean(),
    readSync: z.boolean().optional(),
    followAll: z.boolean().optional(),
    // Whether its widgets take what the machine is doing, beside an alert or in a background push of its own.
    widgets: z.boolean().optional(),
    activityScope: z.literal('machine').optional(),
    activities: z.boolean().optional(),
    activityNodeId: z.string().min(1).max(256).nullable().optional(),
    notify: PushNotifyWordsSchema.optional(),
    projects: z
        .array(PushProjectPreferenceSchema.extend({ notify: PushNotifyWordsSchema }))
        .max(500)
        .optional(),
    // The hours this device wants no alert in; the machine holds them back and tells what still waits when they end.
    quietHours: QuietHoursSchema.optional()
});
export type PushSubscribePayload = z.infer<typeof PushSubscribePayloadSchema>;
export const PushUnsubscribePayloadSchema = z.object({ handle: PushHandleSchema });

/* What the asking client's subscription on this machine applies, defaults filled in; `subscribed` false means it has none. */
export const PushPreferencesResultSchema = z.object({
    subscribed: z.boolean(),
    approvals: z.boolean(),
    notify: z.array(PushNotifyKindSchema),
    projects: z.array(PushProjectPreferenceSchema),
    // Absent from a machine that predates quiet hours, which a phone with hours set reads as needing an update.
    quietHours: QuietHoursSchema.optional()
});

export const PushAttentionEntrySchema = z.object({
    nodeId: z.string().min(1).max(256),
    issuedAt: z.number().int().nonnegative(),
    readThrough: z.number().int().nonnegative(),
    // When the node's last turn ended, which later alerts leave alone. Absent before a turn ended and from an older machine.
    finishedAt: z.number().int().nonnegative().optional(),
    // When a person last read it. Absent before that and from an older machine.
    readAt: z.number().int().nonnegative().optional()
});
export type PushAttentionEntry = z.infer<typeof PushAttentionEntrySchema>;
export const PushAttentionResultSchema = z.object({
    entries: z.array(PushAttentionEntrySchema).max(1000),
    // When the machine started keeping entries a client may mark nodes from; what was issued before stays unmarked.
    marksFrom: z.number().int().nonnegative().optional(),
    // The entries cover every turn that ended, so a client marks nothing from statuses it saw itself. Absent from a machine that keeps alerts only.
    turns: z.boolean().optional()
});
export const PushReadPayloadSchema = PushAttentionEntrySchema.pick({ nodeId: true, issuedAt: true });
// Whether a person is at this client right now; a machine holds its pushes while one is.
export const PresenceReportPayloadSchema = z.object({ present: z.boolean() });

export const PushNotificationEventSchema = z.object({
    projectId: z.string().min(1),
    viewId: z.string().min(1),
    nodeId: z.string().min(1),
    title: z.string().max(160),
    body: z.string().max(500)
});

export const PUSH_REQUEST_SCHEMAS = {
    'push.attention': { payload: EmptySchema, result: PushAttentionResultSchema },
    'push.read': { payload: PushReadPayloadSchema, result: EmptySchema },
    'push.subscribe': { payload: PushSubscribePayloadSchema, result: EmptySchema },
    'push.unsubscribe': { payload: PushUnsubscribePayloadSchema, result: EmptySchema },
    'push.preferences': { payload: EmptySchema, result: PushPreferencesResultSchema },
    'presence.report': { payload: PresenceReportPayloadSchema, result: EmptySchema }
} as const;

export const PUSH_EVENT_SCHEMAS = {
    'push.attention': PushAttentionEntrySchema,
    'push.notification': PushNotificationEventSchema
} as const;
