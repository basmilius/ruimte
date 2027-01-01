import type { EditorPosition } from '@adecore/editor';
import type { ProblemFile } from '@adecore/editor-react';
import { codeLabelOf, severityOf } from '@adecore/editor-react/models';
import { ContextMenu, Icon } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import { MessageSquarePlus } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { basenameOf, dirnameOf } from '@/paths/file-path';
import { SEVERITY_COLORS, SEVERITY_ICONS, type Severity } from './problem-severity';

interface ProblemFileRowsProps {
    readonly file: ProblemFile;
    readonly onOpen: (path: string, position: EditorPosition) => void;
    readonly onAddToChat: (path: string, position: EditorPosition, message: string, at: { x: number; y: number }) => void;
}

/* One file with its problems, drawn again only once a report changed it. */
export const ProblemFileRows = memo(function ProblemFileRows({ file, onOpen, onAddToChat }: ProblemFileRowsProps) {
    const { t } = useTranslation(['panels', 'chat']);
    useFormatLocale();

    return (
        <div>
            <div className="flex items-center gap-2 px-3 pt-2 pb-1 text-xs">
                <span className="font-medium">{basenameOf(file.path)}</span>
                <span className="min-w-0 truncate font-mono text-text-faint">{dirnameOf(file.path)}</span>
                <span className="ml-auto shrink-0 rounded-full bg-surface-hover px-1.5 text-text-muted">{formatNumber(file.rows.length)}</span>
            </div>
            {file.rows.map((row, index) => {
                const severity = severityOf(row.diagnostic) as Severity;
                const { start } = row.diagnostic.range;
                const label = [codeLabelOf(row.diagnostic), row.server].filter((part, at, all) => part !== '' && all.indexOf(part) === at).join(' · ');

                return (
                    <ContextMenu.Root key={index}>
                        <ContextMenu.Trigger
                            render={<button type="button" />}
                            className="flex w-full items-start gap-2 px-3 py-1 text-left text-xs hover:bg-surface-hover"
                            onClick={() => onOpen(file.path, start)}
                        >
                            <Icon icon={SEVERITY_ICONS[severity]} size={14} className={`mt-px shrink-0 ${SEVERITY_COLORS[severity]}`} />
                            <span className="min-w-0 grow break-words">
                                {row.diagnostic.message.split('\n')[0]} <span className="text-text-faint">{label}</span>
                            </span>
                            <span className="shrink-0 font-mono text-text-faint">
                                {formatNumber(start.line + 1)}:{formatNumber(start.character + 1)}
                            </span>
                        </ContextMenu.Trigger>
                        <ContextMenu.Popup>
                            <ContextMenu.Item
                                onClick={(event) => {
                                    const { left, top } = event.currentTarget.getBoundingClientRect();
                                    const { message } = row.diagnostic;
                                    onAddToChat(file.path, start, label === '' ? message : `${message}\n${label}`, { x: left, y: top });
                                }}
                            >
                                <Icon icon={MessageSquarePlus} size={14} /> {t('chat:selection.title')}
                            </ContextMenu.Item>
                        </ContextMenu.Popup>
                    </ContextMenu.Root>
                );
            })}
        </div>
    );
});
