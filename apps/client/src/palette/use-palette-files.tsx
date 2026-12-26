import { FileIcon, Icon, messageOf } from '@adecore/ui';
import { absoluteOf } from '@ruimte/contracts';
import { FileText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ignoreRefusal, perform } from '@/action-port/perform';
import { createViewAction } from '@/action-port/person-actions';
import { groupBySection, type Entry, type PaletteContext, type PaletteModeView } from '@/palette/palette-entries';
import { PaletteEntryItem } from '@/palette/PaletteEntryItem';
import { basenameOf } from '@/paths/file-path';
import { showFileOnCanvas } from '@/project/views';
import { shownFolderOf, useProject } from '@/state/project';
import { useUi } from '@/state/ui';

const FILE_DEBOUNCE_MS = 120;
// Enough to recognize the file being looked for, few enough to leave room for what else matches.
const FILE_RESULTS = 8;
// `main.tsx:42` and `main.tsx:42:7`: the name is searched for, and the file opens there.
const WITH_LINE = /^(.+?):([1-9]\d{0,6})(?::([1-9]\d{0,6}))?$/;

/*
 * The files of the project folder that match the field, as rows. They are a section of the commands
 * and, while a file is being picked, the whole list. `skip` is a search that draws its own results
 * or a folder browse, neither of which has files to offer.
 */
export function usePaletteFiles(context: PaletteContext, { skip, picking }: { skip: boolean; picking: boolean }) {
    const { t } = useTranslation(['shell']);
    const { query, close } = context;
    const folder = useProject((s) => shownFolderOf(s.current));
    const filePick = useUi((s) => s.filePick);
    const [found, setFound] = useState<{ files: readonly string[]; failure: string | null }>({ files: [], failure: null });
    const fileGeneration = useRef(0);
    const located = WITH_LINE.exec(query.trim());
    const search = located?.[1] ?? query.trim();
    const line = located ? Number(located[2]) : null;
    const column = located?.[3] === undefined ? undefined : Number(located[3]);

    useEffect(() => {
        const mine = ++fileGeneration.current;
        if (skip || folder === null || (search === '' && !picking)) {
            return;
        }
        const timer = window.setTimeout(() => {
            perform('file.search', { query: search, limit: FILE_RESULTS })
                .then((result) => {
                    if (mine === fileGeneration.current) {
                        setFound({ files: result.files, failure: null });
                    }
                })
                .catch((e: unknown) => {
                    if (mine === fileGeneration.current) {
                        setFound({ files: [], failure: messageOf(e) });
                    }
                });
        }, FILE_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [skip, folder, picking, search]);

    /* A file row does what the palette was opened for: a node where the menu was clicked, a view of
       its own, or the preview tab every other route here means. */
    const openFile = (path: string, line: number | null = null, column?: number): void => {
        if (folder === null) {
            return;
        }
        const absolute = absoluteOf(folder, path);
        if (filePick?.kind === 'node') {
            void showFileOnCanvas(absolute, filePick.at);
            return;
        }
        if (filePick?.kind === 'view') {
            void createViewAction('file', { path: absolute });
            return;
        }
        void perform('file.preview', { path: absolute, line, column }).catch(ignoreRefusal);
    };

    /* What the last answer held stays out of a list it no longer belongs to; the effect above
       only fills it, so an empty query or a folder browse never shows yesterday's files. */
    const files: Entry[] = (query.trim() === '' && !picking ? [] : found.files).map((path) => {
        const name = basenameOf(path);
        return {
            id: `file-${path}`,
            label: name,
            // The folder the file sits in; a name on its own says too little in a deep tree.
            hint: path.slice(0, Math.max(path.length - name.length - 1, 0)) || undefined,
            icon: <FileIcon path={path} size={14} />,
            section: 'files' as const,
            run: () => openFile(path, line, column)
        };
    });

    const run = (entry: Entry): void => {
        close();
        entry.run();
    };

    // Picking a file is a step with one list; the commands and the nodes have no place in it.
    const view: PaletteModeView<Entry> = {
        groups: groupBySection(files, (section) => t(`palette.sections.${section}`)),
        item: (entry) => <PaletteEntryItem key={entry.id} entry={entry} onRun={run} />,
        leading: <Icon icon={FileText} size={14} className="shrink-0 text-accent" />,
        empty:
            folder === null ? (
                t('palette.noProjectFolder')
            ) : found.failure !== null ? (
                <span className="text-status-error" role="alert">
                    {found.failure}
                </span>
            ) : (
                t('palette.noFileMatch')
            )
    };

    return { folder, files, openFile, view };
}
