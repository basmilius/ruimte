import { FileLinkContext } from '@adecore/agents-react/chat/ui';
import { DocumentImageReader, documentImageSource } from '@/files/document-images';
import { FileMarkdown } from '@/files/FileMarkdown';
import { dirnameOf } from '@/paths/file-path';

/*
 * A markdown file as its node reads it, without the toolbar and the scroller, for an extension that renders it. Its own
 * images come from `readImage` alone, by their absolute path, never from the file viewer.
 */
export function FileDocument({ path, text, readImage }: { path: string; text: string; readImage: (path: string) => Promise<Blob> }) {
    const source = documentImageSource(readImage);

    return (
        <div className="mx-auto max-w-[768px]">
            <FileLinkContext.Provider value={dirnameOf(path)}>
                <DocumentImageReader value={source}>
                    <FileMarkdown text={text} />
                </DocumentImageReader>
            </FileLinkContext.Provider>
        </div>
    );
}
