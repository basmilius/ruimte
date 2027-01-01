import { ErrorBoundary, LazyBoundary } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { DiffFile } from '@/files/DiffFile';
import { FileBody } from '@/files/FileBody';
import { basenameOf } from '@/paths/file-path';
import { isFileTab, useFiles, type Tab } from '@/state/files';
import { tabBodyRegistry, type TabBodyDefinition } from '@/state/tab-bodies';

/* A tab that is not a file draws what the feature of its kind registered, with a failure of its own words; a file or a diff is drawn here. */
function drawn(bodies: readonly TabBodyDefinition[], entry: Tab) {
    for (const body of bodies) {
        const content = body.render(entry);
        if (content !== null) {
            return (
                <ErrorBoundary label={body.failed()} resetKeys={[entry.key]} className="h-full">
                    <LazyBoundary>{content}</LazyBoundary>
                </ErrorBoundary>
            );
        }
    }
    if (!isFileTab(entry)) {
        return null;
    }
    if (entry.view) {
        return <DiffFile key={entry.key} tabKey={entry.key} path={entry.path} name={basenameOf(entry.path)} view={entry.view} />;
    }
    return <FileBody key={entry.key} path={entry.path} name={basenameOf(entry.path)} on="tab" tabKey={entry.key} />;
}

/* The body of a loose view, or nothing while its tab is gone. */
export function FileViewer({ tabKey }: { tabKey: string }) {
    // Read again with the language, since the words of a failed body come from the feature that owns it.
    useTranslation();
    const bodies = tabBodyRegistry.useAll();
    const tab = useFiles((s) => s.tabs.find((entry) => entry.key === tabKey));
    if (tab === undefined) {
        return null;
    }

    return (
        <div className="relative min-h-0 min-w-0 grow">
            <div className="absolute inset-0 flex min-h-0 min-w-0 flex-col justify-center">{drawn(bodies, tab)}</div>
        </div>
    );
}
