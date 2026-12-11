import type { SecretLifetime } from '@ruimte/contracts';
import { machineTransport } from '@/transport';

/* One value, or one per field of a card that asks for several, and for a file card how long its files stay. */
export type SecretValues = ({ value: string } | { values: Readonly<Record<string, string>> }) & { lifetime?: SecretLifetime };

/*
 * A person's answer to a secret card, straight to the machine that asked. The value goes in this one
 * request and nowhere else: not through the action registry, not into a store, not into a log.
 * False when the card was gone already.
 */
export interface SecretAnswers {
    save(endpointId: string, requestId: string, answer: SecretValues): Promise<boolean>;
    decline(endpointId: string, requestId: string): Promise<boolean>;
}

export const secretAnswers: SecretAnswers = {
    save: async (endpointId, requestId, answer) =>
        (
            await machineTransport(endpointId).request('secret.save', {
                requestId,
                ...('value' in answer ? { value: answer.value } : { values: { ...answer.values } }),
                ...(answer.lifetime === undefined ? {} : { lifetime: answer.lifetime })
            })
        ).accepted,
    decline: async (endpointId, requestId) => (await machineTransport(endpointId).request('secret.decline', { requestId })).accepted
};
