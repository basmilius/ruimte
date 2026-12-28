import { Button, EmptyState, Pill, Tooltip } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import type { FsFindInFileMatch } from '@ruimte/contracts';
import { FileWarning } from 'lucide-react';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EDIT_MAX_BYTES, FLASH_MS } from '@/files/CodeFile';
import { useFileActions } from '@/files/file-actions';
import { FileBreadcrumb } from '@/files/FileBreadcrumb';
import { FileScroll } from '@/files/FileScroll';
import { FileToolbar } from '@/files/FileToolbar';
import { LargeDocument, LINE_MAX_CHARS } from '@/files/large-document';
import { isStuck, pageHeight, pageOf, rowsInSight, scrolledTo, type LargeExtent, type LargeScroll } from '@/files/large-scroll';
import { useLargeFind } from '@/files/use-large-find';
import { FindBar } from '@/find/FindBar';
import { useFind } from '@/find/use-find';
import { useEndpointId } from '@/state/current-endpoint';
import { useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { codeLineHeight, useSettings } from '@/state/settings';
import { useEndpointConnection } from '@/transport/status';
import { useTransport } from '@/workspace/context';

// Rows drawn above and below the view, so a wheel does not meet an empty edge.
const ROWS_AROUND = 30;

// How long the scrolling rests before the page is put back where the rows are, which would end a glide that still goes on.
const SETTLE_MS = 150;

const NO_SCOPE: readonly never[] = [];

type Lines = { line: number; endLine?: number };

type Mark = FsFindInFileMatch & { current: boolean };

/* A line up to `LINE_MAX_CHARS`, with what the find bar found in it marked. */
function LineText({ text, marks }: { text: string; marks: readonly Mark[] }) {
    const { t } = useTranslation('panels');
    const shown = text.slice(0, LINE_MAX_CHARS);
    const parts: ReactNode[] = [];
    let at = 0;

    for (const mark of marks) {
        if (mark.column < at || mark.column >= shown.length) {
            continue;
        }

        const end = mark.column + mark.length;
        parts.push(
            shown.slice(at, mark.column),
            <mark key={mark.column} className={mark.current ? 'bg-find-current text-(--find-current-text)' : 'bg-(--find-match) text-inherit'}>
                {shown.slice(mark.column, end)}
            </mark>
        );
        at = end;
    }

    return (
        <>
            {parts}
            {shown.slice(at)}
            {text.length > shown.length && <span className="text-text-faint select-none">{t('file.large.lineCut')}</span>}
        </>
    );
}

/* The first match at or past a line, or the first one of all when none follows. */
function matchFrom(matches: readonly FsFindInFileMatch[], line: number): number {
    return Math.max(
        matches.findIndex((match) => match.line >= line),
        0
    );
}

/*
 * A text file too large to hold, read only and without colors: only the lines in sight are fetched, so
 * it opens as fast from another machine as from this one. The machine counts the lines and searches them.
 */
export function LargeFile({ path, name, size, mtime }: { path: string; name: string; size: number; mtime: number }) {
    const { t } = useTranslation('panels');
    const transport = useTransport();
    const online = useEndpointConnection(useEndpointId()).status === 'open';
    const [document] = useState(() => new LargeDocument(transport, path, { size, mtime }));
    const snapshot = useSyncExternalStore(document.subscribe, document.current);
    const rowHeight = useSettings((s) => codeLineHeight(s.codeFontSize, s.codeLineHeight));
    const fontSize = useSettings((s) => s.codeFontSize);
    const folder = useProject((s) => s.current?.folder ?? null);
    const tabKey = useFileActions()?.tabKey ?? null;
    const reveal = useFiles((s) => (s.revealLine !== null && s.revealLine.key === tabKey ? s.revealLine : null));

    const surface = useRef<HTMLDivElement>(null);
    const viewportRef = useRef<HTMLElement>(null);
    const [viewHeight, setViewHeight] = useState(0);
    const [scroll, setScroll] = useState<LargeScroll>({ page: 0, top: 0 });
    // Which ask for a line had its mark long enough.
    const [flashed, setFlashed] = useState<number | null>(null);
    const [picked, setPicked] = useState<{ query: string; index: number } | null>(null);

    const extent: LargeExtent = { rows: snapshot.lineCount, rowHeight, viewHeight };
    const { first, end } = rowsInSight(scroll.top, extent, ROWS_AROUND);
    const find = useFind(surface);
    const found = useLargeFind(find, transport, path);
    const query = JSON.stringify(find.query);
    const current = picked !== null && picked.query === query && picked.index < found.matches.length ? picked.index : null;

    /* Puts the page where the rows are, and reads back what it made of it, since the browser rounds. */
    const align = (top: number): void => {
        const viewport = viewportRef.current;

        if (viewport === null) {
            return;
        }

        viewport.scrollTop = pageOf(top, extent);
        setScroll({ page: viewport.scrollTop, top });
    };

    const showLine = (line: number): void => {
        const last = Math.max(extent.rows * rowHeight - viewHeight, 0);
        align(Math.min(Math.max((line + 0.5) * rowHeight - viewHeight / 2, 0), last));
    };

    const onScroll = (element: HTMLElement): void => {
        const next = scrolledTo(element.scrollTop, scroll, extent);

        if (next.page !== scroll.page || next.top !== scroll.top) {
            setScroll(next);
        }

        if (isStuck(next, extent)) {
            align(next.top);
        }
    };

    useEffect(() => {
        if (online) {
            void document.count();
        }

        return () => document.stop();
    }, [document, online]);

    useEffect(() => {
        void document.follow({ size, mtime });
    }, [document, size, mtime]);

    useEffect(() => {
        if (online && snapshot.lineCount > 0) {
            document.want(first, end);
        }
    }, [document, online, first, end, snapshot]);

    const drawn = snapshot.lineCount > 0 && snapshot.failure === null;

    useLayoutEffect(() => {
        const viewport = viewportRef.current;

        if (!drawn || viewport === null) {
            return;
        }

        const measure = (): void => setViewHeight(viewport.clientHeight);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);

        return () => observer.disconnect();
    }, [drawn]);

    const settle = useEffectEvent(() => {
        if (Math.abs(pageOf(scroll.top, extent) - scroll.page) > 1) {
            align(scroll.top);
        }
    });

    useEffect(() => {
        const timer = setTimeout(() => settle(), SETTLE_MS);

        return () => clearTimeout(timer);
    }, [scroll]);

    const revealNow = useEffectEvent((location: Lines) => {
        showLine(Math.min(location.line, snapshot.lineCount) - 1);
    });

    // A line further on than was counted so far waits for its turn.
    const reachable = reveal !== null && viewHeight > 0 && (snapshot.counted || reveal.line <= snapshot.lineCount);

    useEffect(() => {
        if (reveal === null || !reachable) {
            return;
        }

        const frame = requestAnimationFrame(() => revealNow(reveal));
        const timer = setTimeout(() => setFlashed(reveal.nonce), FLASH_MS);

        return () => {
            cancelAnimationFrame(frame);
            clearTimeout(timer);
        };
    }, [reveal, reachable]);

    const pick = (index: number): void => {
        setPicked({ query, index });
        showLine(found.matches[index]!.line);
    };

    const pickFirst = useEffectEvent(() => pick(matchFrom(found.matches, Math.floor(scroll.top / rowHeight))));
    const hasMatches = found.matches.length > 0;

    // The first hits of a query bring the nearest one into view, as in the editor.
    useEffect(() => {
        if (!find.open || !hasMatches) {
            return;
        }

        const frame = requestAnimationFrame(() => pickFirst());

        return () => cancelAnimationFrame(frame);
    }, [find.open, query, hasMatches]);

    const step = (direction: 1 | -1): void => {
        const total = found.matches.length;

        if (total > 0) {
            pick(current === null ? matchFrom(found.matches, Math.floor(scroll.top / rowHeight)) : (current + direction + total) % total);
        }
    };

    const marks = new Map<number, Mark[]>();

    if (find.open) {
        for (let i = matchFrom(found.matches, first); i < found.matches.length && found.matches[i]!.line < end; i += 1) {
            const match = found.matches[i]!;
            marks.set(match.line, [...(marks.get(match.line) ?? []), { ...match, current: i === current }]);
        }
    }

    const flash = reveal !== null && reveal.nonce !== flashed ? reveal : null;
    const rows: ReactNode[] = [];

    for (let line = first; line < end; line += 1) {
        const text = snapshot.line(line);
        const marked = flash !== null && line + 1 >= flash.line && line + 1 <= (flash.endLine ?? flash.line);
        rows.push(
            <span key={line} className={marked ? 'line is-revealed' : 'line'}>
                {text !== null && <LineText text={text} marks={marks.get(line) ?? []} />}
            </span>
        );
    }

    const body = (): ReactNode => {
        if (snapshot.failure !== null) {
            return (
                <EmptyState
                    className="select-text"
                    icon={FileWarning}
                    action={
                        <Button variant="secondary" size="sm" onClick={() => void document.count()}>
                            {t('common:action.retry')}
                        </Button>
                    }
                >
                    {snapshot.failure}
                </EmptyState>
            );
        }

        if (snapshot.lineCount === 0) {
            return <EmptyState busy>{t('file.reading', { name })}</EmptyState>;
        }

        return (
            <FileScroll viewportRef={viewportRef} className="file-code" onScroll={(event) => onScroll(event.currentTarget)}>
                <div className="relative" style={{ height: pageHeight(extent) }}>
                    <pre
                        className="absolute top-0 left-0 w-max min-w-full"
                        style={
                            {
                                // The numbers of a file this long do not fit the gutter of a source file.
                                '--file-gutter': `${Math.max(String(snapshot.lineCount).length * Math.ceil(fontSize * 0.62) + 28, 64)}px`,
                                counterReset: `line ${first}`,
                                transform: `translateY(${scroll.page + first * rowHeight - scroll.top}px)`
                            } as CSSProperties
                        }
                    >
                        <code>{rows}</code>
                    </pre>
                </div>
            </FileScroll>
        );
    };

    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <FileToolbar leading={<FileBreadcrumb path={path} folder={folder} scope={NO_SCOPE} onSelect={() => undefined} />}>
                <Tooltip label={t('file.edit.large', { size: formatBytes(EDIT_MAX_BYTES) })}>
                    <Pill>{t('file.edit.readOnly')}</Pill>
                </Tooltip>
            </FileToolbar>
            <div ref={surface} className="relative flex min-h-0 min-w-0 grow flex-col">
                {find.open && (
                    <FindBar
                        find={find}
                        total={found.matches.length}
                        current={current}
                        invalid={found.invalid}
                        limited={found.limited}
                        searching={found.searching && found.matches.length === 0}
                        status={found.status}
                        onStep={step}
                    />
                )}
                {body()}
            </div>
        </div>
    );
}
