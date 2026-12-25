import i18next from 'i18next';

/* The failure classes worth their own sentence. Anything Chromium reports outside them is `other`,
   which says what happened without inventing a reason for it. */
export type LoadErrorKind = 'offline' | 'dns' | 'refused' | 'certificate' | 'timeout' | 'blocked' | 'address' | 'crashed' | 'other';

interface LoadError {
    kind: LoadErrorKind;
    title: string;
    hint: string | null;
    /* Chromium's own name for the failure, kept because it is the part worth searching for. Null for a crash, which has none. */
    symbol: string | null;
    /* False where running this exact navigation again cannot end any differently. */
    retryable: boolean;
}

interface Copy {
    title: string;
    hint: string | null;
    retryable: boolean;
}

/* What a class is apart from its words. Whether it has anything to check, and whether running the
   same navigation again could end differently. */
interface Shape {
    hint: boolean;
    retryable: boolean;
}

const SHAPE: Record<LoadErrorKind, Shape> = {
    offline: { hint: true, retryable: true },
    dns: { hint: true, retryable: true },
    refused: { hint: true, retryable: true },
    certificate: { hint: true, retryable: true },
    timeout: { hint: true, retryable: true },
    blocked: { hint: true, retryable: true },
    address: { hint: true, retryable: false },
    crashed: { hint: false, retryable: true },
    other: { hint: false, retryable: true }
};

/* Read at the moment of the failure, not kept in a table. Words built at module level would be
   the language the window started in, and stay that way after a person picks another one. */
function copyOf(kind: LoadErrorKind): Copy {
    return {
        title: i18next.t(`browser:error.${kind}.title`),
        hint: SHAPE[kind].hint ? i18next.t(`browser:error.${kind}.hint`) : null,
        retryable: SHAPE[kind].retryable
    };
}

/* The codes worth naming, from Chromium's `net_error_list.h`. */
const KIND_BY_CODE = new Map<number, LoadErrorKind>([
    [-21, 'offline'], // NETWORK_CHANGED
    [-106, 'offline'], // INTERNET_DISCONNECTED
    [-105, 'dns'], // NAME_NOT_RESOLVED
    [-137, 'dns'], // NAME_RESOLUTION_FAILED
    [-102, 'refused'], // CONNECTION_REFUSED
    [-107, 'certificate'], // SSL_PROTOCOL_ERROR
    [-501, 'certificate'], // INSECURE_RESPONSE
    [-7, 'timeout'], // TIMED_OUT
    [-118, 'timeout'], // CONNECTION_TIMED_OUT
    [-20, 'blocked'], // BLOCKED_BY_CLIENT
    [-22, 'blocked'], // BLOCKED_BY_ADMINISTRATOR
    [-27, 'blocked'], // BLOCKED_BY_RESPONSE
    [-30, 'blocked'], // BLOCKED_BY_CSP
    [-300, 'address'], // INVALID_URL
    [-301, 'address'], // DISALLOWED_URL_SCHEME
    [-302, 'address'] // UNKNOWN_URL_SCHEME
]);

// Everything between these two is a certificate that did not check out, whatever is wrong with it.
const CERT_BEGIN = -299;
const CERT_END = -200;

/* Whether the server showed a certificate and it did not check out, which is the only failure a person may accept. */
export function isCertificateError(code: number): boolean {
    return code >= CERT_BEGIN && code <= CERT_END;
}

/* Chromium's symbol for the code, which is what its description already is on a webview. Anything
   else (an empty description, a sentence from another layer) degrades to the number. */
function symbolOf(code: number, description: string): string {
    const trimmed = description.trim().replace(/^net::/, '');
    return /^[A-Z][A-Z0-9_]+$/.test(trimmed) ? trimmed : `net error ${code}`;
}

function kindOf(code: number, symbol: string): LoadErrorKind {
    if (isCertificateError(code) || symbol.startsWith('ERR_CERT')) {
        return 'certificate';
    }
    return KIND_BY_CODE.get(code) ?? 'other';
}

/*
 * What to say about a load that failed. Pure on purpose, so the wording of every failure lives in
 * one place and the node and the browser view read the same; an unknown code falls back to the
 * generic sentence plus Chromium's symbol instead of a guess.
 */
export function classifyLoadError(code: number, description: string, crashed = false): LoadError {
    if (crashed) {
        return { kind: 'crashed', symbol: null, ...copyOf('crashed') };
    }

    const symbol = symbolOf(code, description);
    const kind = kindOf(code, symbol);
    return { kind, symbol, ...copyOf(kind) };
}
