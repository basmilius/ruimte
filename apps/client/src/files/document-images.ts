import { createContext } from 'react';

/* The `src` of a document's own image, read once per path for as long as the document is drawn. */
export type DocumentImageSource = (path: string) => Promise<string>;

/*
 * Where a document's own images come from when something other than the file viewer draws it, such as an extension's
 * render, which may read only inside its project. Null in the viewer itself, which reads what the client may.
 */
export const DocumentImageReader = createContext<DocumentImageSource | null>(null);

function dataUrlOf(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error ?? new Error('The image could not be read'));
        reader.readAsDataURL(blob);
    });
}

// By the reader, since a document that suspends before its first commit keeps no state of its own to hold them in.
const sourcesOf = new WeakMap<(path: string) => Promise<Blob>, DocumentImageSource>();

/*
 * The same promise for the same path, which `use` needs to settle. A data URL rather than an object URL, so nothing is
 * left to revoke when a render ends or React draws a part twice.
 */
export function documentImageSource(read: (path: string) => Promise<Blob>): DocumentImageSource {
    const known = sourcesOf.get(read);

    if (known !== undefined) {
        return known;
    }

    const sources = new Map<string, Promise<string>>();
    const source: DocumentImageSource = (path) => {
        let pending = sources.get(path);

        if (pending === undefined) {
            pending = read(path).then(dataUrlOf);
            sources.set(path, pending);
        }

        return pending;
    };

    sourcesOf.set(read, source);

    return source;
}
