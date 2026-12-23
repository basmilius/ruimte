import type { Editor } from '@adecore/editor';
import { Button, ErrorBoundary, lazyNamed, Pill, Tooltip, LazyBoundary } from '@adecore/ui';
import { formatBytes, formatNumber } from '@adecore/ui/format';
import { FS_READ_MAX_TEXT_BYTES, type FsReadText, type FileLocation } from '@ruimte/contracts';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isSqlPath } from '@/database/console-file';
import { AgentEditingChip } from '@/editor-ai/AgentEditingChip';
import { ConflictLayer } from '@/editor-ai/ConflictLayer';
import { InlineEditLayer } from '@/editor-ai/InlineEditLayer';
import { ReviewBar, ReviewLayer } from '@/editor-ai/ReviewLayer';
import { useAgentChanges } from '@/editor-ai/use-agent-changes';
import { useConflictResolution } from '@/editor-ai/use-conflict-resolution';
import { useEditorDecorations } from '@/extensions/editor-decorations';
import { useEditorSelectionSource } from '@/extensions/editor-selection';
import { useFileLanguage } from '@/extensions/languages';
import { DraftBar, EditorNotice } from '@/files/DraftBar';
import { EditorStatusBar } from '@/files/EditorStatusBar';
import { useFileActions } from '@/files/file-actions';
import { FileBreadcrumb } from '@/files/FileBreadcrumb';
import { FileChangeCard } from '@/files/FileChangeCard';
import { FileEditor } from '@/files/FileEditor';
import { FileScroll } from '@/files/FileScroll';
import { FileToolbar } from '@/files/FileToolbar';
import { lineEndingOf } from '@/files/status-bar-model';
import { useChangeMarks } from '@/files/use-change-marks';
import { useCodeVision } from '@/files/use-code-vision';
import { useEditorLanguage } from '@/files/use-editor-language';
import { useEditorScope } from '@/files/use-editor-scope';
import { useFileEditing } from '@/files/use-file-editing';
import { useGitBase } from '@/files/use-git-base';
import { useGitBlame } from '@/files/use-git-blame';
import { FindBar } from '@/find/FindBar';
import { editorSeed, useEditorFind } from '@/find/use-editor-find';
import { useFind } from '@/find/use-find';
import { registerFocusedLanguage } from '@/language/focused-language';
import { RuimteLanguagePopups } from '@/language/RuimteLanguagePopups';
import { useCodeTheme } from '@/state/code-theme';
import { useEndpointId } from '@/state/current-endpoint';
import { fileTabOf, useFiles } from '@/state/files';
import { shownFolderOf, useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import type { EditBlock } from '@/surface/panels/edit-gate';
import { registerFocusedEditor } from '@/surface/panels/focused-editor';
import { highlightDocumentChunks } from '@/surface/panels/highlight';
import { fireAndForget } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

const SqlConsole = lazyNamed(() => import('@/database/SqlConsole'), 'SqlConsole');

const SqlBindingPicker = lazyNamed(() => import('@/database/SqlBindingPicker'), 'SqlBindingPicker');

// One screen of code, near enough. Small enough to highlight without a stutter, large enough that a
// long file is a handful of blocks instead of thousands.
const CHUNK_LINES = 400;

// How far outside the viewport a chunk starts drawing itself, so scrolling never waits for it.
const LOOK_AHEAD = '600px';

// How long the line a link asked for stays marked. Long enough to find it, short enough to forget.
const FLASH_MS = 1600;

/* Past this a file is plain text and read only: nobody reads a generated file for its colors, and the editor would color all of it. */
const HIGHLIGHT_MAX_LINES = 20000;

// The most the editor takes. Past `FS_READ_MAX_TEXT_BYTES` it draws without colors, and a save goes in pieces.
const EDIT_MAX_BYTES = 8 * 1024 * 1024;

// Bytes per line past which a large file is minified or generated, which an editor stalls on whatever its size.
const LONG_LINE_BYTES = 2000;

interface ChunkProps {
    code: string;
    lines: number;
    /* The line number this chunk opens on, one-based. */
    start: number;
    index: number;
    highlight: ((index: number) => Promise<string>) | null;
    /* The line this chunk was asked to bring into view, one-based, when the ask landed in it. */
    reveal?: Omit<FileLocation, 'path'>;
    /* Which ask that was, so the same line twice jumps twice. */
    revealNonce?: number;
}

/*
 * A block of the file. It draws nothing until it comes near the viewport, then plain text, then the
 * highlighted version once shiki answers. Every step has the same line count and line height, so the
 * page below it never moves.
 */
function CodeChunk({ code, lines, start, index, highlight, reveal, revealNonce }: ChunkProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [seen, setSeen] = useState(start === 1);
    const [highlighted, setHighlighted] = useState<{ source: ChunkProps['highlight']; index: number; html: string } | null>(null);
    const html = highlighted?.source === highlight && highlighted.index === index ? highlighted.html : null;
    // A chunk the viewport never reached still draws itself when a link points into it.
    const near = seen || reveal !== undefined;
    const revealLine = reveal?.line;
    const revealEndLine = reveal?.endLine ?? revealLine;

    /*
     * The line is a DOM node either way: plain text draws it as a React child, shiki hands back
     * markup this component only sets. Marking it from the outside is what works for both, and the
     * effect runs again when the highlighted version replaces the plain one under it.
     */
    useEffect(() => {
        const element = ref.current;
        if (revealLine === undefined || !near || !element) {
            return;
        }
        const marked = Array.from(element.querySelectorAll('.line')).filter(
            (_, index) => start + index >= revealLine && start + index <= (revealEndLine ?? revealLine)
        );
        if (revealLine >= start) {
            marked[0]?.scrollIntoView({ block: 'center' });
        }
        marked.forEach((line) => line.classList.add('is-revealed'));
        const clear = (): void => marked.forEach((line) => line.classList.remove('is-revealed'));
        const timer = setTimeout(clear, FLASH_MS);
        return () => {
            clearTimeout(timer);
            clear();
        };
    }, [revealLine, revealEndLine, revealNonce, near, html, start]);

    useEffect(() => {
        const element = ref.current;
        if (near || !element) {
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setSeen(true);
                }
            },
            { rootMargin: LOOK_AHEAD }
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, [near]);

    useEffect(() => {
        if (!near || highlight === null) {
            return;
        }
        let cancelled = false;
        void fireAndForget(
            'highlight',
            highlight(index).then((result) => {
                if (!cancelled) {
                    setHighlighted({ source: highlight, index, html: result });
                }
            })
        );
        return () => {
            cancelled = true;
        };
    }, [near, code, index, highlight]);

    // The counter starts one line before the first, since every line increments it before it prints.
    // The height is reserved before the chunk draws, so the scrollbar is the right length from the first paint.
    const style = { counterReset: `line ${start - 1}`, minHeight: `calc(${lines} * var(--code-line-height))` };

    if (html !== null) {
        return <div ref={ref} className="file-code-chunk" data-start={start} style={style} dangerouslySetInnerHTML={{ __html: html }} />;
    }
    return (
        <div ref={ref} className="file-code-chunk" data-start={start} style={style}>
            <pre>
                <code>
                    {near &&
                        code.split('\n').map((line, index) => (
                            <span key={index} className="line">
                                {line}
                            </span>
                        ))}
                </code>
            </pre>
        </div>
    );
}

/* Text split into the chunks the viewer draws one at a time. A text that ends in a newline has no last line, only a last line break. */
function chunksOf(text: string): { chunks: { start: number; code: string; lines: number }[]; lineCount: number } {
    const lines = text.replace(/\n$/, '').split('\n');
    const chunks: { start: number; code: string; lines: number }[] = [];
    for (let i = 0; i < lines.length; i += CHUNK_LINES) {
        const block = lines.slice(i, i + CHUNK_LINES);
        chunks.push({ start: i + 1, code: block.join('\n'), lines: block.length });
    }
    return { chunks, lineCount: lines.length };
}

/*
 * Text that is no file on disk, such as an entry of an archive: highlighted and read only, with none of
 * the editor, the language servers or the drafts a file of the project has.
 */
export function CodeText({ text, language }: { text: string; language: string | undefined }) {
    const theme = useCodeTheme();
    const wrap = useSettings((s) => s.codeWrap);
    const { chunks, lineCount } = chunksOf(text);
    const plain = text.length > FS_READ_MAX_TEXT_BYTES || lineCount > HIGHLIGHT_MAX_LINES;
    // Kept by hand: an effect of `CodeChunk` depends on it.
    const highlight = useMemo(
        () =>
            plain
                ? null
                : highlightDocumentChunks(
                      chunks.map((chunk) => chunk.code),
                      language ?? 'text',
                      theme
                  ),
        [chunks, language, plain, theme]
    );
    return (
        <FileScroll className="file-code" data-wrap={wrap}>
            {chunks.map((chunk, index) => (
                <CodeChunk key={chunk.start} code={chunk.code} lines={chunk.lines} start={chunk.start} index={index} highlight={highlight} />
            ))}
        </FileScroll>
    );
}

/* Why a file is read only, for the tooltip on the toolbar's pill and for typing into the editor anyway. */
const BLOCK_LABELS: Record<EditBlock, string> = {
    'outside-project': 'file.edit.outsideProject',
    'ruimte-state': 'file.edit.ruimteState',
    large: 'file.edit.large',
    plain: 'file.edit.plain',
    'long-lines': 'file.edit.longLines',
    touch: 'file.edit.touch'
};

interface CodeFileProps {
    /* Absolute on the daemon's machine. */
    path: string;
    read: FsReadText;
    /* Controls the file's own renderer adds to the toolbar, such as the markdown view switch. */
    toolbarExtra?: ReactNode;
    /* Hands the editor out once it is mounted, and null when it is gone. */
    onEditor?(editor: Editor | null): void;
    /* Draws something around the editor area. It is applied at the same place for as long as it is given, so the editor is not mounted again. */
    frame?(area: ReactNode): ReactNode;
}

/*
 * Any text file, as an editor. The viewer's chunks draw the same place while the editor loads, so nothing
 * moves when it takes over, and stay for touch (which the editor does not handle) and for an editor that
 * did not load. Where the file cannot be written from here the toolbar says why.
 */
export function CodeFile({ path, read, toolbarExtra, onEditor, frame }: CodeFileProps) {
    const { t } = useTranslation('panels');
    const theme = useCodeTheme();
    const wrap = useSettings((s) => s.codeWrap);
    // Where the placeholder was scrolled to, for the editor that replaces it.
    const viewerScroll = useRef(0);
    // A jump to a line is asked of a tab, so a node or a view of its own never answers one.
    const fileActions = useFileActions();
    const tabKey = fileActions?.tabKey ?? null;
    const nodeId = fileActions?.nodeId ?? null;
    const reveal = useFiles((s) => (s.revealLine !== null && s.revealLine.key === tabKey ? s.revealLine : null));
    const caret = useFiles((s) => (s.caret !== null && s.caret.key === tabKey ? s.caret : null));
    // Only a tab runs a `.sql` file on a connection; a node or a view of its own shows the file alone.
    const sqlTab = tabKey !== null && isSqlPath(path) ? tabKey : null;
    const binding = useFiles((s) => (sqlTab === null ? undefined : fileTabOf(s, sqlTab)?.console));

    const { chunks, lineCount } = chunksOf(read.text);
    const editLimit = useMachineAnswers(useEndpointId(), 'fs.writeStart') ? EDIT_MAX_BYTES : FS_READ_MAX_TEXT_BYTES;
    const tooManyLines = lineCount > HIGHLIGHT_MAX_LINES;
    const bulky = read.size > FS_READ_MAX_TEXT_BYTES;
    const plain = bulky || tooManyLines;
    // What the machine read from the file's name, or the language an extension defined for it.
    const fileLanguage = useFileLanguage(path, read.language);
    const editing = useFileEditing(path, read, tooManyLines, read.size > editLimit, bulky && read.size / lineCount > LONG_LINE_BYTES);
    /* Only the viewer for a finger has colors. Where the editor comes, the viewer stands in plain for the moment it loads,
       since coloring both would tokenize every file twice. */
    const language = plain || !editing.viewer ? null : (fileLanguage ?? 'text');
    // Kept by hand: an effect of `CodeChunk` depends on it.
    const highlight = useMemo(
        () =>
            language === null
                ? null
                : highlightDocumentChunks(
                      chunks.map((chunk) => chunk.code),
                      language,
                      theme
                  ),
        [chunks, language, theme]
    );
    const disk = { text: read.text, mtime: read.mtime };
    const readOnlyReason =
        editing.block === null ? null : t(BLOCK_LABELS[editing.block], { lines: formatNumber(HIGHLIGHT_MAX_LINES), size: formatBytes(editLimit) });
    const [editor, setEditor] = useState<Editor | null>(null);
    const surface = useRef<HTMLDivElement>(null);
    // Only the editor can be searched; the viewer that stands in while it loads, and for a finger, cannot.
    const find = useFind(surface, editor !== null, editorSeed(editor));
    const editorFind = useEditorFind(find, editor);
    const scope = useEditorScope(editor);
    useEffect(() => {
        onEditor?.(editor);
    }, [editor, onEditor]);
    useEffect(() => {
        if (caret === null || editor === null || readOnlyReason !== null) {
            return;
        }
        useFiles.getState().clearCaret();
        // A frame later: the cell takes the keyboard for the tab that just opened, and the editor comes after it.
        requestAnimationFrame(() => editor.focus());
    }, [caret, editor, readOnlyReason]);
    useEffect(() => {
        const element = surface.current;
        return editor === null || element === null ? undefined : registerFocusedEditor(editor, element);
    }, [editor]);
    const editorLanguage = useEditorLanguage(editor, path, plain ? undefined : fileLanguage);
    // What a server gives (code vision, the status) waits for a document one serves.
    const servedLanguage = editorLanguage?.served === true ? editorLanguage : null;
    useCodeVision(servedLanguage);
    useGitBlame(servedLanguage, path, read.text);
    useEffect(() => {
        const element = surface.current;
        return editorLanguage === null || element === null ? undefined : registerFocusedLanguage(editorLanguage, element);
    }, [editorLanguage]);
    useEffect(() => {
        editorLanguage?.app.selectionChat.bindNode(nodeId);
    }, [editorLanguage, nodeId]);
    const gitBase = useGitBase(path, read.text);
    useChangeMarks(editor, gitBase);
    useEditorDecorations(editor, path);
    useEditorSelectionSource(editor, path, surface);
    const agentChanges = useAgentChanges(editor, path, plain ? undefined : fileLanguage);
    const conflict = useConflictResolution(editor, path);
    const folder = useProject((s) => s.current?.folder ?? null);
    // The Chats project has no databases, so its files read SQL against none.
    const databaseFolder = useProject((s) => shownFolderOf(s.current));

    /* The editor with its find bar, which a `.sql` tab in console mode draws inside the console. */
    const editorArea = (
        <div ref={surface} className="relative flex min-h-0 min-w-0 grow flex-col">
            {find.open && (
                <FindBar
                    find={find}
                    total={editorFind.total}
                    current={editorFind.current}
                    invalid={editorFind.invalid}
                    limited={editorFind.limited}
                    searching={editorFind.searching}
                    canStep={editorFind.canStep}
                    status={editorFind.status}
                    onStep={editorFind.step}
                    onSelectAll={editorFind.selectAll}
                    selectionScope={{ noSelection: editorFind.noSelection }}
                    replacement={{ onReplace: editorFind.replace, onReplaceAll: editorFind.replaceAll, disabledReason: readOnlyReason }}
                />
            )}
            {!editing.viewer && editing.engine !== null ? (
                <ErrorBoundary label={t('file.edit.failed')} resetKeys={[path, editing.engine]} className="min-h-0 grow">
                    <FileEditor
                        engine={editing.engine}
                        endpointId={editing.endpointId}
                        path={path}
                        disk={disk}
                        language={plain ? undefined : fileLanguage}
                        wrap={wrap}
                        indentation={editing.indentation}
                        rightMargin={editing.rightMargin}
                        readOnlyReason={readOnlyReason}
                        placeholderScroll={viewerScroll}
                        focused={editing.focused}
                        reveal={reveal}
                        onEditor={setEditor}
                    />
                </ErrorBoundary>
            ) : (
                <FileScroll className="file-code" data-wrap={wrap} onScroll={(event) => (viewerScroll.current = event.currentTarget.scrollTop)}>
                    {chunks.map((chunk, index) => {
                        const location =
                            reveal === null
                                ? null
                                : {
                                      ...reveal,
                                      line: Math.min(reveal.line, lineCount),
                                      endLine: Math.min(reveal.endLine ?? reveal.line, lineCount)
                                  };
                        const inChunk = location !== null && location.endLine >= chunk.start && location.line < chunk.start + chunk.lines;
                        return (
                            <CodeChunk
                                key={chunk.start}
                                code={chunk.code}
                                lines={chunk.lines}
                                start={chunk.start}
                                index={index}
                                highlight={highlight}
                                reveal={inChunk ? location! : undefined}
                                revealNonce={inChunk ? reveal?.nonce : undefined}
                            />
                        );
                    })}
                </FileScroll>
            )}
        </div>
    );

    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <FileToolbar
                leading={
                    <FileBreadcrumb
                        path={path}
                        folder={folder}
                        scope={scope}
                        onSelect={(block) => {
                            editor?.revealLine(block.startLine);
                            editor?.focus();
                        }}
                    />
                }
            >
                {agentChanges.live !== null && <AgentEditingChip writer={agentChanges.live} />}
                {readOnlyReason !== null && (
                    <Tooltip label={readOnlyReason}>
                        <Pill>{t('file.edit.readOnly')}</Pill>
                    </Tooltip>
                )}
                {isSqlPath(path) && databaseFolder !== null && (
                    <ErrorBoundary label={t('databases:sql.failedToDraw')} resetKeys={[path]}>
                        <LazyBoundary>
                            <SqlBindingPicker path={path} />
                        </LazyBoundary>
                    </ErrorBoundary>
                )}
                {toolbarExtra}
            </FileToolbar>
            <DraftBar endpointId={editing.endpointId} path={path} />
            {agentChanges.review !== null && <ReviewBar review={agentChanges.review} />}
            {!editing.viewer && editing.loadFailed && (
                <EditorNotice message={t('file.edit.loadFailed')}>
                    <Button variant="secondary" size="sm" onClick={editing.retryLoad}>
                        {t('common:action.retry')}
                    </Button>
                </EditorNotice>
            )}
            {sqlTab === null ? (
                (frame?.(editorArea) ?? editorArea)
            ) : (
                <ErrorBoundary label={t('databases:console.failedToDraw')} resetKeys={[binding?.connectionId]} className="min-h-0 grow">
                    <LazyBoundary>
                        <SqlConsole tabKey={sqlTab} binding={binding} editor={editor} text={read.text} readOnly={readOnlyReason !== null}>
                            {editorArea}
                        </SqlConsole>
                    </LazyBoundary>
                </ErrorBoundary>
            )}
            <FileChangeCard
                editor={editor}
                base={gitBase}
                path={path}
                plain={plain}
                readOnly={readOnlyReason}
                attribution={agentChanges.hover}
                onAttributionHold={agentChanges.holdCard}
            />
            {editor !== null && (conflict !== null || agentChanges.review !== null) && (
                <ErrorBoundary label={t('file.edit.failed')} resetKeys={[editor]}>
                    {conflict !== null && <ConflictLayer conflict={conflict} editor={editor} />}
                    {agentChanges.review !== null && <ReviewLayer review={agentChanges.review} editor={editor} />}
                </ErrorBoundary>
            )}
            {editorLanguage !== null && (
                <ErrorBoundary label={t('file.edit.failed')} resetKeys={[editorLanguage]}>
                    <RuimteLanguagePopups language={editorLanguage}>
                        <InlineEditLayer language={editorLanguage} />
                    </RuimteLanguagePopups>
                </ErrorBoundary>
            )}
            {editor !== null && (
                <EditorStatusBar
                    editor={editor}
                    language={servedLanguage}
                    path={path}
                    languageId={plain ? undefined : fileLanguage}
                    indentation={editing.indentation}
                    encoding={read.encoding}
                    lineEnding={lineEndingOf(read.text)}
                    scope={scope}
                />
            )}
        </div>
    );
}
