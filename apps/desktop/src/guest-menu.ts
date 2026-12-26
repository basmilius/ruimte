import { selectionLabel, webSearchUrl, type EditMenuParams } from '@ruimte/desktop-bridge';

/* Which guest a right-click came from, so the client draws a preview's menu without a page's history. */
export type GuestKind = 'browser' | 'preview';

/* A sealed preview only reads: nothing it is asked to do may download, inspect or leave for the system browser. */
const PREVIEW_ACTIONS: ReadonlySet<string> = new Set(['copy', 'select-all', 'copy-image']);

/*
 * Whether the shell does `action` for a guest. A page of another machine's local server never hands an address to
 * the system browser either, which would open this computer's own localhost or send what the person selected out.
 */
export function guestActionAllowed(action: string, guest: GuestKind | 'machine'): boolean {
    if (guest === 'preview') {
        return PREVIEW_ACTIONS.has(action);
    }

    return !(guest === 'machine' && action === 'open-external');
}

/* So the menu cannot run off the screen. */
const SPELLING_SUGGESTIONS = 5;

interface EditableMenuActions {
    replaceMisspelling: (word: string) => void;
    lookUp: () => void;
    /* Absent where the guest may not hand an address to the system browser. */
    openExternal?: (url: string) => void;
    /* Absent where the guest may not be inspected. */
    inspect?: () => void;
}

/*
 * The menu over an editable field, native on purpose: macOS hangs AutoFill, Writing Tools and Services
 * off an AppKit menu, and none of that survives a menu the renderer paints. Every row with a standard
 * role uses it, since roles are what the platform recognizes.
 */
export function editableMenuTemplate(
    params: Electron.ContextMenuParams,
    platform: NodeJS.Platform,
    actions: EditableMenuActions
): Electron.MenuItemConstructorOptions[] {
    const template: Electron.MenuItemConstructorOptions[] = [];
    for (const word of params.dictionarySuggestions.slice(0, SPELLING_SUGGESTIONS)) {
        template.push({ label: word, click: () => actions.replaceMisspelling(word) });
    }
    if (template.length > 0) {
        template.push({ type: 'separator' });
    }
    const flags = params.editFlags;
    template.push(
        { role: 'undo', enabled: flags.canUndo },
        { role: 'redo', enabled: flags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: flags.canCut },
        { role: 'copy', enabled: flags.canCopy },
        { role: 'paste', enabled: flags.canPaste }
    );
    if (flags.canEditRichly) {
        template.push({ role: 'pasteAndMatchStyle', enabled: flags.canPaste });
    }
    template.push({ role: 'delete', enabled: flags.canDelete }, { role: 'selectAll', enabled: flags.canSelectAll });
    if (platform === 'darwin' && params.selectionText !== '') {
        // Electron has no dictionary or search roles; macOS adds Share and Services through the frame.
        const openExternal = actions.openExternal;
        template.push({ type: 'separator' }, { label: `Look Up "${selectionLabel(params.selectionText)}"`, click: () => actions.lookUp() });
        if (openExternal) {
            template.push({ label: 'Search with Google', click: () => openExternal(webSearchUrl(params.selectionText)) });
        }
    }
    const inspect = actions.inspect;
    if (inspect) {
        template.push({ type: 'separator' }, { label: 'Inspect element', click: () => inspect() });
    }
    return template;
}

/* What the client draws its own menu from over a text field of its page. */
export function editMenuPayload(params: Electron.ContextMenuParams, platform: NodeJS.Platform): EditMenuParams {
    const flags = params.editFlags;

    return {
        x: params.x,
        y: params.y,
        selectionText: params.selectionText,
        suggestions: params.dictionarySuggestions.slice(0, SPELLING_SUGGESTIONS),
        can: {
            undo: flags.canUndo,
            redo: flags.canRedo,
            cut: flags.canCut,
            copy: flags.canCopy,
            paste: flags.canPaste,
            delete: flags.canDelete,
            selectAll: flags.canSelectAll
        },
        lookUp: platform === 'darwin'
    };
}

export function contextMenuPayload(webContentsId: number, guest: GuestKind, params: Electron.ContextMenuParams, external: boolean) {
    return {
        webContentsId,
        guest,
        external,
        x: params.x,
        y: params.y,
        linkURL: params.linkURL,
        linkText: params.linkText,
        srcURL: params.srcURL,
        mediaType: params.mediaType,
        selectionText: params.selectionText,
        editFlags: { canCopy: params.editFlags.canCopy }
    };
}
