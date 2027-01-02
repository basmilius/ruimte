import { CodedError } from '@adecore/agents';
import { cancellableTimeout } from '@adecore/utils/async';
import { clipText, FS_GREP_MAX_RESULTS, PROJECT_DIR, type FsGrepMatch, type FsGrepResult } from '@ruimte/contracts';
import { holdsMachineHome, NO_MACHINE_HOME, type MachineHomePolicy } from '../disk/machine-home.ts';
import { escapeRegExp } from '../escape-reg-exp.ts';
import { repositoryRoot } from '../git/run.ts';
import { COMPILED } from '../version.ts';
import { contextOf, lineReader, MAX_FILE_BYTES, MAX_LINE_LENGTH, type GrepWorkerMessage, type GrepWorkerRequest } from './grep-lines.ts';
import { findRipgrep } from './ripgrep.ts';
import { listSearchableFiles } from './search.ts';
import { isOpenName, readSearchable, searchRoot, type SearchRoot } from './searchable.ts';

// Past this the search without ripgrep answers with what it found so far.
const JS_BUDGET_MS = 10_000;

// `scripts/compile.ts` bundles the worker as an entry point of its own, which a binary finds by its place under `src`.
const WORKER_URL = COMPILED ? './fs/grep-worker.ts' : new URL('./grep-worker.ts', import.meta.url).href;

// A word character as ripgrep's Unicode `\w` has it, which JavaScript's `\b` only knows for ASCII.
const WORD = '[\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\p{Join_Control}]';

export interface GrepOptions {
    regex?: boolean;
    caseSensitive?: boolean;
    wholeWord?: boolean;
    limit?: number;
    /* Starts the clock of the search without ripgrep: `stop` ends it, and what this returns cancels the clock. */
    budget?: (stop: () => void) => () => void;
    /* The machine's own state, which no name, line or context of a result may come from. */
    policy?: MachineHomePolicy;
    /* Passes by `.git` and `.ruimte`, by name and by where a name really leads. */
    stateClosed?: boolean;
    /* The files of the folder to search, by their path in it. One it turns down never counts toward the limit. */
    accepts?: (path: string) => boolean;
    /* Aborted once nobody waits for the answer: the search ends where it stands and says it was cut short. */
    signal?: AbortSignal;
}

type GrepErrorCode = 'invalid-query';

class GrepError extends CodedError<GrepErrorCode> {}

function invalidQuery(): GrepError {
    return new GrepError('invalid-query', 'That is not a valid search pattern');
}

/* The query as a regular expression, whatever the person typed it as. Throws what the client shows
   when the pattern itself is the problem. */
export function toRegExp(query: string, options: GrepOptions): RegExp {
    const source = options.regex ? query : escapeRegExp(query);
    const caseFlag = options.caseSensitive ? '' : 'i';
    if (options.wholeWord) {
        try {
            return new RegExp(`(?<!${WORD})(?:${source})(?!${WORD})`, `u${caseFlag}`);
        } catch {
            // A pattern that only parses without the `u` flag (`\-`, `\8`) keeps the ASCII word edge.
        }
    }
    const pattern = options.wholeWord ? `\\b(?:${source})\\b` : source;
    try {
        return new RegExp(pattern, caseFlag);
    } catch {
        throw invalidQuery();
    }
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/* Ripgrep counts in bytes and the viewer draws in UTF-16 units, which are the same thing until a
   line holds something outside ASCII. */
function toUnits(text: string, byteOffset: number): number {
    if (byteOffset === 0) {
        return 0;
    }
    return decoder.decode(encoder.encode(text).slice(0, byteOffset)).length;
}

interface RipgrepLineData {
    path?: { text?: string };
    line_number?: number;
    lines?: { text?: string };
    submatches?: Array<{ start: number; end: number }>;
}

interface Collected {
    line: number;
    text: string;
    start: number;
    end: number;
}

/* One file's hits, turned into the matches the wire carries; `lineOf` reads the file as the daemon itself read it. */
function matchesOfFile(path: string, hits: Collected[], lineOf: (line: number) => string | undefined): FsGrepMatch[] {
    return hits.map((hit) => {
        const text = clipText(hit.text, MAX_LINE_LENGTH);
        // Nothing past the clip is counted, so a line of a megabyte is not encoded whole for its position.
        const head = hit.text.slice(0, MAX_LINE_LENGTH + 1);
        const column = toUnits(head, hit.start);
        return {
            path,
            line: hit.line,
            column: Math.min(column, text.length),
            length: Math.min(toUnits(head, hit.end) - column, Math.max(text.length - column, 0)),
            text,
            ...contextOf(lineOf, hit.line)
        };
    });
}

interface CollectedFile {
    path: string;
    hits: Collected[];
}

interface RipgrepFound {
    files: CollectedFile[];
    truncated: boolean;
}

async function searchWithRipgrep(
    binary: string,
    cwd: string,
    query: string,
    options: GrepOptions,
    limit: number,
    searched: (path: string) => boolean
): Promise<RipgrepFound> {
    const args = [
        binary,
        '--json',
        // Lookaround and backreferences need PCRE2, which `auto` picks only for a pattern that does.
        ...(options.regex ? ['--engine=auto'] : ['--fixed-strings']),
        options.caseSensitive ? '--case-sensitive' : '--ignore-case',
        ...(options.wholeWord ? ['--word-regexp'] : []),
        `--max-filesize=${MAX_FILE_BYTES}`,
        `--max-count=${limit}`,
        // In a repository a dot name is part of the project, as in the file list the search without ripgrep walks.
        ...((await repositoryRoot(cwd)) === null ? [] : ['--hidden', '--glob=!.git', `--glob=!${PROJECT_DIR}`]),
        '--no-messages',
        '--',
        query,
        // The directory spelled out, so ripgrep never falls back to reading the query from stdin.
        '.'
    ];

    if (options.signal?.aborted) {
        return { files: [], truncated: true };
    }

    return readRipgrep(Bun.spawn(args, { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' }), limit, options.signal, searched);
}

/* What the reader needs of a running ripgrep. */
export interface RipgrepProcess {
    readonly stdout: AsyncIterable<Uint8Array>;
    readonly exited: Promise<number>;
    kill(): void;
}

/*
 * Ripgrep's JSON stream, one event per line: `begin` opens a file, `match` carries a hit, `end`
 * closes it. The walk stops at the limit or the signal, and the process is killed where it stands.
 * Ripgrep only says where the hits are; the lines that go out are read again by `confirmed`.
 */
export async function readRipgrep(
    proc: RipgrepProcess,
    limit: number,
    signal?: AbortSignal,
    searched: (path: string) => boolean = () => true
): Promise<RipgrepFound> {
    const files: CollectedFile[] = [];
    let found = 0;
    let finished = false;
    let current: CollectedFile | null = null;
    let rest = '';

    const close = (): void => {
        if (current !== null && current.hits.length > 0) {
            files.push(current);
        }
        current = null;
    };

    const handle = (line: string): void => {
        if (line === '') {
            return;
        }
        let event: { type?: string; data?: RipgrepLineData };
        try {
            event = JSON.parse(line) as { type?: string; data?: RipgrepLineData };
        } catch {
            return;
        }
        const data = event.data ?? {};
        if (event.type === 'begin') {
            close();
            // Searching `.` prefixes every path with it, and nothing else on the wire carries that.
            const path = data.path?.text?.replace(/^\.\//, '');
            current = path === undefined || !searched(path) ? null : { path, hits: [] };
            return;
        }
        if (event.type === 'end') {
            close();
            return;
        }
        if (event.type === 'summary') {
            finished = true;
            return;
        }
        // A line without text is binary, and a file that holds one has nothing to read anyway.
        const text = data.lines?.text;
        const number = data.line_number;
        const submatch = data.submatches?.[0];
        if (event.type !== 'match' || current === null || text === undefined || number === undefined || submatch === undefined || found >= limit) {
            return;
        }
        current.hits.push({ line: number, text: text.replace(/\r?\n$/, ''), start: submatch.start, end: submatch.end });
        found += 1;
    };

    // A decoder of its own: one that streams holds half a character between chunks, which a second search would get.
    const stream = new TextDecoder();
    let truncated = false;
    // Killing it closes its output, which ends the loop below.
    const abandon = (): void => proc.kill();

    signal?.addEventListener('abort', abandon, { once: true });

    try {
        for await (const chunk of proc.stdout) {
            rest += stream.decode(chunk, { stream: true });
            const parts = rest.split('\n');
            rest = parts.pop() ?? '';

            for (const part of parts) {
                handle(part);
            }

            if (found >= limit) {
                truncated = true;
                rest = '';
                proc.kill();
                break;
            }
        }
    } finally {
        signal?.removeEventListener('abort', abandon);
    }

    handle(rest);
    close();
    const exitCode = await proc.exited;

    // An abandoned search is no failure, or the slow search would start in its place.
    if (signal?.aborted) {
        return { files, truncated: true };
    }

    if (!finished && !truncated) {
        // Exit code 2 before any search is ripgrep turning the pattern away; the search without it would only accept what ripgrep refused.
        if (exitCode === 2) {
            throw invalidQuery();
        }
        throw new Error(`ripgrep stopped with code ${exitCode} before it searched`);
    }
    return { files, truncated };
}

/*
 * What ripgrep found, read again by the daemon the way the search without it reads: a file that is
 * not open to the client, or that a link led ripgrep to for a moment, is dropped, and every line that
 * goes out (a hit and its context) is one the daemon read from a file it judged itself.
 */
async function confirmed(root: SearchRoot, files: CollectedFile[], signal?: AbortSignal): Promise<FsGrepMatch[]> {
    const matches: FsGrepMatch[] = [];
    for (const file of files) {
        if (signal?.aborted) {
            break;
        }

        const content = await readSearchable(root, file.path);
        if (content === null) {
            continue;
        }
        const lineOf = lineReader(content);
        const hits = file.hits.filter((hit) => lineOf(hit.line) === hit.text);
        matches.push(...matchesOfFile(file.path, hits, lineOf));
    }
    return matches;
}

function startBudget(stop: () => void): () => void {
    return cancellableTimeout(JS_BUDGET_MS, stop);
}

/* The same search without ripgrep: over the file list `fs.search` already keeps, on a worker that
   is terminated when its time is up. Slower on a large tree, and the only way a machine without the
   binary searches at all. */
async function searchInJs(root: SearchRoot, query: string, options: GrepOptions, limit: number, searched: (path: string) => boolean): Promise<FsGrepResult> {
    const pattern = toRegExp(query, options);
    const listed = await listSearchableFiles(root.cwd);
    const walkTruncated = listed.truncated;
    const paths = listed.files.filter((path) => !path.split('/').includes(PROJECT_DIR) && searched(path));

    if (options.signal?.aborted) {
        return grepResult([], true);
    }

    return searchOnWorker(new Worker(WORKER_URL), { root, paths, source: pattern.source, flags: pattern.flags, limit }, walkTruncated, options);
}

/* Runs one search on a worker of its own, which is terminated when it answered, ran out of time or was abandoned. */
export function searchOnWorker(
    worker: Pick<Worker, 'onmessage' | 'onerror' | 'postMessage' | 'terminate'>,
    request: GrepWorkerRequest,
    walkTruncated: boolean,
    { budget = startBudget, signal }: Pick<GrepOptions, 'budget' | 'signal'>
): Promise<FsGrepResult> {
    const matches: FsGrepMatch[] = [];

    return new Promise<FsGrepResult>((resolve, reject) => {
        let settled = false;
        let cancel = (): void => undefined;
        const settle = (outcome: () => void): void => {
            if (settled) {
                return;
            }
            settled = true;
            cancel();
            signal?.removeEventListener('abort', abandon);
            worker.terminate();
            outcome();
        };
        const answer = (truncated: boolean): void => {
            const result = grepResult(matches.slice(0, request.limit), truncated || walkTruncated);
            settle(() => resolve(result));
        };
        const abandon = (): void => answer(true);

        worker.onmessage = (event: MessageEvent<GrepWorkerMessage>) => {
            const message = event.data;
            if (message.kind === 'file') {
                matches.push(...message.matches);
            } else if (message.kind === 'done') {
                answer(message.truncated);
            } else {
                settle(() => reject(new Error(message.message)));
            }
        };
        worker.onerror = (event) => settle(() => reject(new Error(event.message)));
        worker.postMessage(request);
        signal?.addEventListener('abort', abandon, { once: true });
        // A pattern that backtracks without end never yields, so only terminating its thread stops it.
        cancel = budget(() => answer(true));
    });
}

/*
 * Every line under `cwd` that answers to the query, with the lines around it. Ripgrep does the work
 * where there is one, because nothing in JavaScript comes close on a tree of any size; the
 * fallback searches the same files the fuzzy file search already lists.
 */
export async function grepFiles(cwd: string, query: string, options: GrepOptions = {}): Promise<FsGrepResult> {
    const trimmed = query.trim();
    if (trimmed === '') {
        return grepResult([], false);
    }
    const limit = options.limit ?? FS_GREP_MAX_RESULTS;
    // The pattern is checked here as well, so a broken regex fails the same way on both paths.
    toRegExp(trimmed, options);
    const root = await searchRoot(cwd, options.policy ?? NO_MACHINE_HOME, options.stateClosed === true);
    const searched = (path: string): boolean => isOpenName(root, path) && options.accepts?.(path) !== false;
    const binary = findRipgrep();
    // Below a folder that holds the home every name is judged before it is read, which only the search without ripgrep can.
    if (binary === null || holdsMachineHome(root.policy, root.cwd) || holdsMachineHome(root.policy, root.realCwd)) {
        return searchInJs(root, trimmed, options, limit, searched);
    }
    let found: RipgrepFound;
    try {
        found = await searchWithRipgrep(binary, root.cwd, trimmed, options, limit, searched);
    } catch (e) {
        if (e instanceof GrepError) {
            throw e;
        }
        return searchInJs(root, trimmed, options, limit, searched);
    }
    const matches = await confirmed(root, found.files, options.signal);

    return grepResult(matches, found.truncated || options.signal?.aborted === true);
}

function grepResult(matches: FsGrepMatch[], truncated: boolean): FsGrepResult {
    return { matches, files: new Set(matches.map((match) => match.path)).size, truncated };
}
