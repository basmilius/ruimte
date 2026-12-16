import { FileLinkContext } from '@adecore/agents-react/chat/ui';
import { FileMarkdown } from '@/files/FileMarkdown';
import { dirnameOf } from '@/paths/file-path';

/* A markdown file as its node reads it, without the toolbar and the scroller, for an extension that renders it. */
export function FileDocument({ path, text }: { path: string; text: string }) {
    return (
        <div className="mx-auto max-w-[768px]">
            <FileLinkContext.Provider value={dirnameOf(path)}>
                <FileMarkdown text={text} />
            </FileLinkContext.Provider>
        </div>
    );
}
