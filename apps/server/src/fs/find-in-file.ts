import { CodedError } from '@adecore/agents';
import { cancellableTimeout } from '@adecore/utils/async';
import type { FsFindInFilePayload, FsFindInFileResult } from '@ruimte/contracts';
import { COMPILED } from '../version.ts';
import type { FindWorkerMessage, FindWorkerRequest } from './find-worker.ts';
import { toRegExp } from './grep.ts';

type FindErrorCode = 'too-slow';

class FindError extends CodedError<FindErrorCode> {}

// A piece takes a second or two, so past this the pattern backtracks without end.
const BUDGET_MS = 20_000;

// `scripts/compile.ts` bundles the worker as an entry point of its own, which a binary finds by its place under `src`.
const WORKER_URL = COMPILED ? './fs/find-worker.ts' : new URL('./find-worker.ts', import.meta.url).href;

/* Starts the clock of a search: `stop` ends it, and what this returns cancels the clock. */
type Budget = (stop: () => void) => () => void;

export async function findInFile(payload: FsFindInFilePayload, budget: Budget = (stop) => cancellableTimeout(BUDGET_MS, stop)): Promise<FsFindInFileResult> {
    const pattern = toRegExp(payload.query, payload);
    const worker = new Worker(WORKER_URL);
    const answer = Promise.withResolvers<FsFindInFileResult>();

    worker.onmessage = (event: MessageEvent<FindWorkerMessage>) => {
        if ('result' in event.data) {
            answer.resolve(event.data.result);
        } else {
            answer.reject(new Error(event.data.failed));
        }
    };
    worker.onerror = (event) => answer.reject(new Error(event.message));
    worker.postMessage({
        path: payload.path,
        source: pattern.source,
        flags: `${pattern.flags}g`,
        offset: payload.offset,
        limit: payload.limit
    } satisfies FindWorkerRequest);

    const cancel = budget(() => answer.reject(new FindError('too-slow', 'That search takes too long in this file')));

    try {
        return await answer.promise;
    } finally {
        cancel();
        worker.terminate();
    }
}
