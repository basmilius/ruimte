import { z } from 'zod';
import { MachineIdSchema } from './keys.ts';

const token = z.string().regex(/^[a-fA-F0-9]{32,512}$/);
const key = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const PushHandleSchema = key;
export const RuimteActivityAttributesSchema = z.object({ machineId: MachineIdSchema, collapseId: key });
export const PushRegisterDevicePayloadSchema = z.object({ token, environment: z.enum(['sandbox', 'production']) });
export const PushRegisterDeviceResultSchema = z.object({ handle: PushHandleSchema });
export const PushActivityRegistrationSchema = z.object({
    machineId: MachineIdSchema,
    collapseId: key,
    token: token.nullable(),
    startedAt: z.number().int().nonnegative().optional(),
    reserve: z.boolean().optional(),
    release: z.boolean().optional()
});
export const PushStartActivityRegistrationSchema = z.object({
    token: token.nullable(),
    scope: z.literal('machines').optional(),
    machineId: MachineIdSchema.nullable().optional(),
    collapseId: key.nullable().optional()
});

export const PushAlertContentSchema = z.object({
    kind: z.enum(['turn', 'attention', 'approval']),
    target: z.enum(['terminal', 'chat']),
    nodeId: z.string().min(1).max(256),
    title: z.string().max(160),
    body: z.string().max(500),
    requestId: z.string().max(256).optional(),
    choices: z
        .array(z.object({ id: z.string().max(256), kind: z.enum(['allow', 'remember', 'deny']), label: z.string().max(80) }))
        .max(8)
        .optional(),
    expiresAt: z.number().int().nonnegative(),
    // Breaks through Focus, for a stop nothing but the person ends.
    timeSensitive: z.boolean().optional(),
    // When a usage limit lifts, in epoch milliseconds; the device words the time in its own language and region.
    resetsAt: z.number().int().nonnegative().optional(),
    // Which of the person's sounds plays, where the kind alone says too little.
    event: z.enum(['question', 'alert', 'limit', 'error', 'finished']).optional()
});
export type PushAlertContent = z.infer<typeof PushAlertContentSchema>;

export const PushReadContentSchema = z.object({
    nodeId: z.string().min(1).max(256),
    through: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative()
});
export type PushReadContent = z.infer<typeof PushReadContentSchema>;

export const PushActivityAgentSchema = z.object({
    nodeId: z.string().min(1).max(256),
    target: z.enum(['terminal', 'chat']),
    title: z.string().max(80),
    phase: z.enum(['running', 'needs-you']),
    startedAt: z.number().int().nonnegative().optional()
});

export const PushActivityContentSchema = z.object({
    title: z.string().max(160),
    phase: z.enum(['running', 'tool', 'needs-you', 'done']),
    startedAt: z.number().int().nonnegative(),
    runningCount: z.number().int().nonnegative().optional(),
    attentionCount: z.number().int().nonnegative().optional(),
    agents: z.array(PushActivityAgentSchema).max(2).optional()
});
export type PushActivityContent = z.infer<typeof PushActivityContentSchema>;

export const PushRoutingSchema = z.object({
    machineId: MachineIdSchema,
    handle: PushHandleSchema,
    id: key,
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().nonnegative(),
    collapseId: key
});
export type PushRouting = z.infer<typeof PushRoutingSchema>;

/* What the ciphertext of one push may be in base64url characters; the worker and the device both read it whole. */
export const PUSH_CIPHERTEXT_MAX_CHARS = 3200;

// AES-GCM appends its tag to the ciphertext.
const PUSH_TAG_BYTES = 16;

export function pushCiphertextChars(plaintextBytes: number): number {
    return Math.ceil(((plaintextBytes + PUSH_TAG_BYTES) * 4) / 3);
}

/* The most plaintext an alert is given: APNs counts UTF-8 bytes, and the ciphertext of this has to stay within `PUSH_CIPHERTEXT_MAX_CHARS`. */
export const PUSH_PLAINTEXT_MAX_BYTES = 2200;

const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const encrypted = {
    ephemeralKey: key,
    nonce: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    // Ciphertext followed by the 16-byte AES-GCM tag; the nonce travels separately.
    ciphertext: z
        .string()
        .regex(/^[A-Za-z0-9_-]+$/)
        .min(22)
        .max(PUSH_CIPHERTEXT_MAX_CHARS),
    signature
};

export const PushEnvelopeSchema = z.discriminatedUnion('pushType', [
    PushRoutingSchema.extend({ pushType: z.literal('alert'), ...encrypted }),
    PushRoutingSchema.extend({ pushType: z.literal('background'), ...encrypted }),
    PushRoutingSchema.extend({
        pushType: z.literal('liveactivity'),
        activity: PushActivityContentSchema,
        // Reaches an activity that is there and never starts one, which would bring back one the person swiped away.
        updateOnly: z.boolean().optional(),
        signature
    })
]);
export type PushEnvelope = z.infer<typeof PushEnvelopeSchema>;

export const MACHINE_ACTIVITY_NODE = '__ruimte_machine_activity__';
export const PUSH_MAX_AGE_MS = 120_000;
/* An approval card on the phone expires a little before the push that carried it. */
export const PUSH_APPROVAL_MAX_AGE_MS = PUSH_MAX_AGE_MS - 10_000;
export const PUSH_MAX_CLOCK_SKEW_MS = 30_000;
/* A lane keeps a node's alerts of one kind from replacing those of another on the device. */
export function pushCollapseIdMessage(machineId: string, nodeId: string, lane?: string): string {
    return JSON.stringify(lane === undefined ? [machineId, nodeId] : [machineId, nodeId, lane]);
}
export function pushEncryptionInfo(machineId: string, handle: string): string {
    return JSON.stringify([machineId, handle]);
}
