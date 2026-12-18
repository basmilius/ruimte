import { Button, ScrollArea } from '@adecore/ui';
import { createElement, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fileInfoOf } from '@/extensions/file-info';
import { useContributions } from '@/state/extension-registry';

/* The frame of an extension's viewer: a button that swaps it for Ruimte's own view and back. */
export function ExtensionViewerFrame({ title, own, onToggle, children }: { title: string; own: boolean; onToggle: () => void; children: ReactNode }) {
    const { t } = useTranslation('panels');

    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <div className="flex shrink-0 items-center justify-end gap-2 px-2 py-1">
                <Button variant="ghost" size="sm" onClick={onToggle}>
                    {own ? title : t('file.viewer.original')}
                </Button>
            </div>
            <ScrollArea axis="both" className="grow" viewportClassName="flex flex-col">
                {children}
            </ScrollArea>
        </div>
    );
}

/* A file an extension knows, in its view, with Ruimte's own one click away so a broken viewer costs nobody the file. */
export function ExtensionFileViewer({ path, name, text, children }: { path: string; name: string; text: string | null; children: ReactNode }) {
    const info = fileInfoOf(path);
    const viewer = useContributions((state) => state.fileViewers.find((each) => each.extensions.includes(info.extension)));
    const [own, setOwn] = useState(false);

    if (viewer === undefined) {
        return children;
    }

    return (
        <ExtensionViewerFrame title={viewer.title} own={own} onToggle={() => setOwn(!own)}>
            {own ? children : createElement(viewer.component, { file: { ...info, name, text } })}
        </ExtensionViewerFrame>
    );
}
