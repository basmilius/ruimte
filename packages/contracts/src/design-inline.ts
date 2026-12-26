import {
    assetPathOf,
    assetReferences,
    byteLength,
    DESIGN_PAGE_MAX_BYTES,
    framedPagesElement,
    inlineJson,
    isPagePath,
    pageDataUrl,
    pageMentions,
    runtimeAssetsElement,
    takeRoom,
    withAssets,
    withFramedPages,
    withRuntimeAssets
} from './design-page.ts';
import type { DesignPageFailure } from './design.ts';

/* A page that cannot be built, with what a client words for a person in its own language. */
export class DesignPageError extends Error {
    readonly failure: DesignPageFailure;

    constructor(failure: DesignPageFailure) {
        super(`${failure.name}: ${failure.kind}`);
        this.failure = failure;
    }
}

/*
 * The files of a design folder by their path inside it. Either read throws when the file cannot be read;
 * what `readPage` throws for the page asked for reaches the caller, so a `DesignPageError` there says why.
 */
export type DesignFiles = {
    readPage(path: string): Promise<{ text: string; size: number }>;
    readAsset(path: string): Promise<{ url: string; size: number }>;
};

/*
 * What a page left out because it is framed in it, and what it frames, however deep. A copy built in one place
 * stands in another only where the same pages are left out.
 */
type Frames = {
    readonly cut: Set<string>;
    readonly held: Set<string>;
};

type PageCopy = Frames & { readonly url: string | null };

type Inlining = {
    readonly files: DesignFiles;
    total: number;
    readonly texts: Map<string, string>;
    readonly copies: Map<string, readonly PageCopy[]>;
    /* How many more second copies may be built. */
    spare: number;
};

/* Pages that all frame each other have a copy for every way in, which doubles with each page; past this many the first copy stands in. */
const MAX_SECOND_COPIES = 24;

const FRAME_REFERENCE = /\bsrc\s*=\s*(["'])([^"']*)\1/gi;

/*
 * One page as a file that stands on its own: the frame writes a page from a string, so every file of the
 * folder it pulls in rides along as its bytes, up to the bounds of a visual. A page it frames rides along
 * standing on its own too, read once however often it is named, and never a page it is framed in itself.
 * A file that cannot be read stays a reference that loads nothing, the way a broken path does in a browser.
 *
 * The bounds hold for what is built, not for what is read: a file or page named in many places is in
 * every one of them, a framed page is in its parent as the address that holds it, and one that does not
 * fit stays the path it was. Reading stops at the same bounds, so a folder is not read past them either.
 * A page that does not fit beside the script that shows its files is refused with an error, a framed one by
 * staying the path it was.
 */
export async function inlineDesignPage(files: DesignFiles, file: string): Promise<string> {
    const page = await files.readPage(file);
    const inlining: Inlining = { files, total: page.size, texts: new Map(), copies: new Map(), spare: MAX_SECOND_COPIES };

    return inlinePage(inlining, file, page.text, [file], { cut: new Set(), held: new Set() });
}

/* What the scripts a page may carry weigh, which a page keeps room for whether it ends up with them or not. */
function scriptsWeight(from: string): number {
    return byteLength(framedPagesElement('{}', from)) + byteLength(runtimeAssetsElement(from));
}

function framedEntryWeight(path: string, url: string): number {
    return byteLength(inlineJson(path)) + byteLength(inlineJson(url)) + 2;
}

function folderOf(path: string): string {
    const slash = path.lastIndexOf('/');

    return slash === -1 ? '' : path.slice(0, slash);
}

function suffixOf(reference: string): string {
    const cut = reference.search(/[?#]/);

    return cut === -1 ? '' : reference.slice(cut);
}

async function inlinePage(inlining: Inlining, file: string, text: string, chain: readonly string[], frames: Frames): Promise<string> {
    const from = folderOf(file);
    const framing = new Set([...text.matchAll(FRAME_REFERENCE)].map((match) => match[2]!));
    const inline = new Map<string, string>();
    const scripted = /<script\b/i.test(text);
    const required = byteLength(text) + (scripted ? byteLength(runtimeAssetsElement(from)) : 0);

    // The script that shows the files of a page is not optional, so a page it cannot fit beside is not built at all.
    if (required > DESIGN_PAGE_MAX_BYTES) {
        throw new DesignPageError({ kind: 'too-large', name: file, size: required, limit: DESIGN_PAGE_MAX_BYTES });
    }

    const room = { left: DESIGN_PAGE_MAX_BYTES - byteLength(text) - scriptsWeight(from) };

    for (const reference of assetReferences(text, from)) {
        const path = assetPathOf(reference, from);

        if (path === null) {
            continue;
        }

        if (isPagePath(path)) {
            const url = await pageUrl(inlining, path, chain, framing.has(reference) ? frames : null);

            if (url !== null) {
                inline.set(reference, `${url}${suffixOf(reference)}`);
            }

            continue;
        }

        try {
            const asset = await inlining.files.readAsset(path);

            if (inlining.total + asset.size > DESIGN_PAGE_MAX_BYTES) {
                break;
            }

            inlining.total += asset.size;
            inline.set(reference, asset.url);
        } catch {
            // Left as it is: the frame shows the page without it.
        }
    }

    const named = new Map<string, string>();

    for (const mention of pageMentions(text)) {
        const path = assetPathOf(mention, from);
        const url = path === null ? null : await pageUrl(inlining, path, chain, null);

        if (path !== null && url !== null) {
            named.set(path, url);
        }
    }

    const withBytes = withAssets(text, inline, room);
    const framed = new Map([...named].filter(([path, url]) => takeRoom(room, framedEntryWeight(path, url))));
    const page = withFramedPages(withBytes, from, framed);

    // A page without a script names no file while it runs, but one that frames pages answers for them.
    return scripted || framed.size > 0 ? withRuntimeAssets(page, from) : page;
}

/* The address of a page another one names; `frames` is what the naming page frames, or null when it only mentions this one. */
async function pageUrl(inlining: Inlining, path: string, chain: readonly string[], frames: Frames | null): Promise<string | null> {
    if (chain.includes(path)) {
        frames?.cut.add(path);

        return null;
    }

    const copies = inlining.copies.get(path) ?? [];
    let copy = copies.find(({ cut, held }) => [...cut].every((page) => chain.includes(page)) && !chain.some((page) => held.has(page)));

    if (copy === undefined && (frames === null || inlining.spare === 0)) {
        copy = copies[0];
    }

    if (copy === undefined) {
        if (copies.length > 0) {
            inlining.spare--;
        }

        copy = await framedPage(inlining, path, [...chain, path]);
        inlining.copies.set(path, [...copies, copy]);
    }

    if (frames !== null) {
        frames.held.add(path);
        copy.held.forEach((page) => frames.held.add(page));
        copy.cut.forEach((page) => frames.cut.add(page));
    }

    return copy.url;
}

async function framedPage(inlining: Inlining, path: string, chain: readonly string[]): Promise<PageCopy> {
    const frames: Frames = { cut: new Set(), held: new Set() };
    let url: string | null = null;

    try {
        const text = await pageText(inlining, path);

        if (text !== null) {
            url = pageDataUrl(await inlinePage(inlining, path, text, chain, frames));
        }
    } catch {
        // Stays the path it was in the page that frames it.
    }

    // A page leaves itself out wherever it stands, so that says nothing about where this copy fits.
    frames.cut.delete(path);

    return { url, ...frames };
}

/* The text of a framed page, read and counted once, or null when it is past the bounds. */
async function pageText(inlining: Inlining, path: string): Promise<string | null> {
    const known = inlining.texts.get(path);

    if (known !== undefined) {
        return known;
    }

    const page = await inlining.files.readPage(path);

    if (inlining.total + page.size > DESIGN_PAGE_MAX_BYTES) {
        return null;
    }

    inlining.total += page.size;
    inlining.texts.set(path, page.text);

    return page.text;
}
