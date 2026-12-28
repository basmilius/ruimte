import type { RequestMap, RequestType } from '@ruimte/contracts';
import type { Transport } from '@/transport-api/transport';

export type Answers = { [Type in RequestType]?: (payload: RequestMap[Type]['payload']) => RequestMap[Type]['result'] | Promise<RequestMap[Type]['result']> };

export interface AskedRequest {
    type: RequestType;
    payload: Record<string, unknown>;
}

/* A link that throws on a request the test did not prepare, where `FakeMachine` answers one with an empty result. */
export function answeringTransport(answers: Answers): { transport: Pick<Transport, 'request'>; asked: AskedRequest[] } {
    const asked: AskedRequest[] = [];
    const request = async (type: RequestType, payload: Record<string, unknown>): Promise<unknown> => {
        asked.push({ type, payload });
        const answer = answers[type] as ((payload: unknown) => unknown) | undefined;
        if (!answer) {
            throw new Error(`No answer for ${type}`);
        }
        return answer(payload);
    };
    return { transport: { request: request as unknown as Transport['request'] }, asked };
}
