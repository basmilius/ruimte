import { FS_FIND_MAX_MATCHES, type FsFindInFileMatch } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FindState } from '@/find/use-find';
import { TransportError, type Transport } from '@/transport-api/transport';

// Nobody steps through more, and each one is held here.
const MATCHES_MAX = 10_000;

const QUERY_MAX_CHARS = 512;

// A search goes through the whole file, so it waits until the typing pauses.
export const TYPING_PAUSE_MS = 250;

interface Search {
    key: string;
    matches: readonly FsFindInFileMatch[];
    searching: boolean;
    limited: boolean;
    failure: 'invalid' | 'slow' | 'failed' | null;
}

export interface LargeFind extends Omit<Search, 'key' | 'failure'> {
    invalid: boolean;
    status: string | null;
}

const NOTHING: Omit<Search, 'key'> = { matches: [], searching: false, limited: false, failure: null };

function failureOf(error: unknown): Search['failure'] {
    if (error instanceof TransportError && error.code === 'invalid-query') {
        return 'invalid';
    }

    return error instanceof TransportError && error.code === 'too-slow' ? 'slow' : 'failed';
}

/* What the find bar asks of a file that is not here, answered by the machine piece by piece with the hits so far shown. Lines count from zero. */
export function useLargeFind(find: FindState, transport: Pick<Transport, 'request'>, path: string): LargeFind {
    const { t } = useTranslation('panels');
    const { text, regex, caseSensitive, wholeWord } = find.query;
    const [search, setSearch] = useState<Search>({ key: '', ...NOTHING });
    const asked = find.open && text !== '' && text.length <= QUERY_MAX_CHARS;
    const key = asked ? JSON.stringify([path, text, regex, caseSensitive, wholeWord]) : '';

    useEffect(() => {
        if (key === '') {
            return;
        }

        let cancelled = false;

        const run = async (): Promise<void> => {
            let matches: FsFindInFileMatch[] = [];
            let offset = 0;
            let line = 0;

            try {
                while (!cancelled) {
                    const piece = await transport.request('fs.findInFile', {
                        path,
                        query: text,
                        regex,
                        caseSensitive,
                        wholeWord,
                        offset,
                        limit: Math.min(FS_FIND_MAX_MATCHES, MATCHES_MAX - matches.length)
                    });

                    if (cancelled) {
                        return;
                    }

                    const from = line;
                    matches = matches.concat(piece.matches.map((match) => ({ ...match, line: from + match.line })));
                    line += piece.breaks;
                    offset = piece.next;

                    const done = offset >= piece.size;
                    const limited = !done && matches.length >= MATCHES_MAX;
                    setSearch({ key, matches, searching: !done && !limited, limited, failure: null });

                    if (done || limited) {
                        return;
                    }
                }
            } catch (error) {
                if (!cancelled) {
                    setSearch({ key, matches, searching: false, limited: false, failure: failureOf(error) });
                }
            }
        };

        const timer = setTimeout(() => void run(), TYPING_PAUSE_MS);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [key, transport, path, text, regex, caseSensitive, wholeWord]);

    // What an earlier query found is not an answer to this one.
    const { matches, searching, limited, failure } = search.key === key ? search : { ...NOTHING, searching: key !== '' };
    const status = failure === 'slow' ? t('file.large.findSlow') : failure === 'failed' ? t('file.large.findFailed') : null;

    return { matches, searching, limited, invalid: failure === 'invalid', status };
}
