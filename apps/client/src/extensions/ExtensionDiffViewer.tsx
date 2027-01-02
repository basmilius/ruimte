import { relativeTo } from '@ruimte/contracts';
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { perform } from '@/action-port/perform';
import { useGitSignal } from '@/controllers/git-watch';
import { ExtensionViewerFrame } from '@/extensions/ExtensionFileViewer';
import { useFileInfo } from '@/extensions/file-info';
import { useContributions } from '@/state/extension-registry';
import type { FileTabView } from '@/state/files';
import { useTransport } from '@/workspace/context';

/* A changed file an extension knows how to show, with Ruimte's own diff one click away. It reads the diff that one shows. */
export function ExtensionDiffViewer({ path, view, children }: { path: string; view: FileTabView; children: ReactNode }) {
    const info = useFileInfo(path);
    const viewer = useContributions((state) => state.diffViewers.find((each) => each.extensions.includes(info.extension)));
    const transport = useTransport();
    const signal = useGitSignal(viewer === undefined ? null : view.cwd, path);
    const relative = relativeTo(view.cwd, path);
    const [own, setOwn] = useState(false);
    const [diff, setDiff] = useState<string | null>('');

    useEffect(() => {
        if (viewer === undefined) {
            return undefined;
        }

        let current = true;

        perform('git.diff', {
            repository: view.cwd,
            path: relative,
            scope: view.scope,
            commit: null,
            staged: view.staged,
            ignoreWhitespace: null,
            base: view.base ?? null
        }).then(
            (answer) => {
                if (current) {
                    setDiff(answer.diff);
                }
            },
            () => {
                if (current) {
                    setDiff(null);
                }
            }
        );

        return () => {
            current = false;
        };
    }, [viewer, transport, signal, relative, view.cwd, view.scope, view.staged, view.base]);

    // An extension takes any text for the diff, so Ruimte's own view is the one that says why a read failed.
    if (viewer === undefined || (diff === null && !own)) {
        return children;
    }

    return (
        <ExtensionViewerFrame title={viewer.title} own={own} onToggle={() => setOwn(!own)}>
            {own || diff === null ? children : createElement(viewer.component, { file: info, diff })}
        </ExtensionViewerFrame>
    );
}
