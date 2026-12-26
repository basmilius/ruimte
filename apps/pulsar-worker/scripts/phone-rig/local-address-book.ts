import { ADDRESS_BOOK_URL, PushAlertContentSchema } from '@ruimte/pulsar';
import { ALERT_HEADER } from './alert-header.ts';

/*
 * Preloaded into the daemon of the phone rig. The daemon has one fixed address book for its pushes, on purpose, so the
 * rig points its requests elsewhere from outside instead of giving the daemon a setting for it.
 */
const local = process.env.PHONE_RIG_ADDRESS_BOOK;

if (local === undefined) {
    throw new Error('PHONE_RIG_ADDRESS_BOOK is missing; start the rig with `bun run dev:phone`');
}

const realFetch = globalThis.fetch;

/* What the daemon seals into its next push. A simulator never opens the envelope itself, so the rig needs the words beside it. */
let sealed: unknown = null;
const parse = PushAlertContentSchema.parse.bind(PushAlertContentSchema);

PushAlertContentSchema.parse = (value, params) => {
    const content = parse(value, params);
    sealed = content;

    return content;
};

function localFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = input instanceof Request ? input.url : String(input);

    if (!url.startsWith(ADDRESS_BOOK_URL)) {
        return realFetch(input, init);
    }

    const request = new Request(local + url.slice(ADDRESS_BOOK_URL.length), input instanceof Request ? input : init);

    if (sealed !== null) {
        request.headers.set(ALERT_HEADER, encodeURIComponent(JSON.stringify(sealed)));
    }

    return realFetch(request);
}

globalThis.fetch = Object.assign(localFetch, { preconnect: realFetch.preconnect });
