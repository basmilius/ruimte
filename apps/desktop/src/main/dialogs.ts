import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isWebLink } from '@adecore/shell';
import { EXTENSION_FILE_MAX_BYTES } from '@ruimte/contracts/extension-client';
import { computerUseAppPath } from '@ruimte/service/runtime';
import { CaptureFolderStore } from '../capture-folder';
import { allFilesLabel, openDialogPlan, parseOpenPathRequest, parseSavePathRequest } from '../database-bridge';
import { electron } from '../electron';
import { copyablePaths, copyFilesOnWindows, fileClipboard, osClipboardFormat } from '../file-clipboard';
import { openFileFilters, parseOpenFileRequest, readPickedFile } from '../open-file';
import { openImageCopy } from '../open-image';
import { captureFileTarget, createSaveDialog, saveDialogFilters, SaveStreams } from '../save-streams';
import { isSystemSettingsPane } from '../web-guards';
import type { DesktopIpc } from './ipc';

const { app, clipboard, ClipboardItem, dialog, shell } = electron;

function savedPath(result: Electron.SaveDialogReturnValue): string | null {
    return result.canceled || !result.filePath ? null : result.filePath;
}

function openedPath(result: Electron.OpenDialogReturnValue): string | null {
    return result.canceled ? null : (result.filePaths[0] ?? null);
}

async function askSavePath(window: Electron.BrowserWindow, suggestedName: string, mime: string): Promise<string | null> {
    const filters = saveDialogFilters(suggestedName, mime);

    return savedPath(await dialog.showSaveDialog(window, { defaultPath: suggestedName, ...(filters.length === 0 ? {} : { filters }) }));
}

export function installComputerUseReveal(ipc: DesktopIpc, repoRoot: string): void {
    const path = computerUseAppPath(app.isPackaged ? { resources: process.resourcesPath } : { apps: join(repoRoot, 'apps') });

    ipc.handle('shell:reveal-computer-use', () => {
        if (!existsSync(path)) {
            return false;
        }

        shell.showItemInFolder(path);

        return true;
    });
}

export function installDialogs(ipc: DesktopIpc, language: () => string | undefined): void {
    ipc.handle('dialog:pick-folder', async (event, initialPath?: string) => {
        const window = ipc.senderWindow(event);
        if (!window) {
            return null;
        }
        return openedPath(
            await dialog.showOpenDialog(window, {
                properties: ['openDirectory', 'createDirectory'],
                ...(initialPath ? { defaultPath: initialPath } : {})
            })
        );
    });

    ipc.handle('dialog:save-file', async (event, suggestedName: string, bytes: Uint8Array, mime: string) => {
        const window = ipc.senderWindow(event);
        const path = window ? await askSavePath(window, suggestedName, mime) : null;
        if (path === null) {
            return null;
        }
        await writeFile(path, Buffer.from(bytes));
        return path;
    });

    installSaveStreams(ipc);

    const openedImagesFolder = join(app.getPath('temp'), `ruimte-images-${process.pid}-${randomBytes(8).toString('hex')}`);
    app.on('will-quit', () => void rm(openedImagesFolder, { recursive: true, force: true }).catch(() => undefined));
    ipc.handle('image:open', async (_event, suggestedName: string, bytes: Uint8Array, mime: string) => {
        await openImageCopy(openedImagesFolder, suggestedName, bytes, mime, (path) => shell.openPath(path));
    });

    /* Where a database export goes. Only the path comes back: the machine writes the file, and only for a page on this computer. */
    ipc.handle('dialog:choose-save-path', async (event, request: unknown) => {
        const { suggestedName, extension } = parseSavePathRequest(request);
        const window = ipc.senderWindow(event);
        if (!window) {
            return null;
        }
        return savedPath(
            await dialog.showSaveDialog(window, {
                defaultPath: suggestedName,
                filters: [
                    { name: extension.toUpperCase(), extensions: [extension] },
                    { name: allFilesLabel(language()), extensions: ['*'] }
                ]
            })
        );
    });

    /* A file to import, a SQLite database or an SSH key. Only the path comes back; nothing is read here. */
    ipc.handle('dialog:choose-open-path', async (event, request: unknown) => {
        const plan = openDialogPlan(parseOpenPathRequest(request), app.getPath('home'), allFilesLabel(language()));
        const window = ipc.senderWindow(event);
        if (!window) {
            return null;
        }
        return openedPath(
            await dialog.showOpenDialog(window, {
                properties: plan.showHiddenFiles ? ['openFile', 'showHiddenFiles'] : ['openFile'],
                filters: plan.filters,
                ...(plan.defaultPath === undefined ? {} : { defaultPath: plan.defaultPath })
            })
        );
    });

    /* A file an extension asked for. The shell reads only the path this same dialog gave, once, and hands back its bytes. */
    ipc.handle('dialog:open-file', async (event, request: unknown) => {
        const filters = openFileFilters(parseOpenFileRequest(request).extensions);
        const window = ipc.senderWindow(event);
        if (!window) {
            return null;
        }
        const path = openedPath(await dialog.showOpenDialog(window, { properties: ['openFile'], ...(filters.length === 0 ? {} : { filters }) }));
        return path === null ? null : readPickedFile(path, EXTENSION_FILE_MAX_BYTES);
    });

    ipc.handle('shell:open-external', async (_event, url: string) => {
        if (isWebLink(url)) {
            await shell.openExternal(url);
        }
    });

    ipc.handle('shell:open-system-settings', async (_event, url: string) => {
        if (process.platform === 'darwin' && isSystemSettingsPane(url)) {
            await shell.openExternal(url);
        }
    });

    // One path that is relative or gone refuses the whole copy.
    ipc.handle('clipboard:copy-files', async (_event, requested: unknown) => {
        const paths = copyablePaths(requested);
        if (process.platform === 'win32') {
            return paths !== null && paths.every((path) => existsSync(path)) && copyFilesOnWindows(paths);
        }
        const contents = paths === null ? null : fileClipboard(process.platform, paths);
        if (paths === null || contents === null || !paths.every((path) => existsSync(path))) {
            return false;
        }
        const formats = Object.entries(contents.formats).map(([format, value]) => [osClipboardFormat(format), new Blob([value])] as const);
        await clipboard.write([new ClipboardItem({ 'text/plain': contents.text, ...Object.fromEntries(formats) })]);
        return true;
    });
}

/* A machine's file saved as its pieces arrive, owned by the page that asked, which loses its saves when it goes. */
function installSaveStreams(ipc: DesktopIpc): void {
    const streams = new SaveStreams();
    const begin = createSaveDialog(streams);
    const folder = new CaptureFolderStore(join(app.getPath('userData'), 'capture-folder.json'), () => app.getPath('downloads'));
    /*
     * A recording or a screenshot goes straight into its folder (`capture-folder.ts`), asking nobody where, so the page names only
     * the file (`captureFileTarget`) and the shell publishes it under a free name. What a page wrote
     * this way is the only thing it may show in the file manager, until it navigates or goes.
     */
    const captures = new Map<number, { saves: Set<string>; written: Set<string> }>();

    const capturesOf = (contents: Electron.WebContents): { saves: Set<string>; written: Set<string> } => {
        const known = captures.get(contents.id);

        if (known !== undefined) {
            return known;
        }

        const owner = contents.id;
        const own = { saves: new Set<string>(), written: new Set<string>() };
        captures.set(owner, own);

        contents.on('did-navigate', () => {
            own.saves.clear();
            own.written.clear();
        });

        contents.once('destroyed', () => captures.delete(owner));

        return own;
    };

    ipc.handle('save-stream:begin', async (event, suggestedName: string, mime: string) => {
        const window = ipc.senderWindow(event);

        return window ? begin(event.sender, () => askSavePath(window, suggestedName, mime)) : null;
    });
    ipc.handle('save-stream:write', (event, id: string, bytes: Uint8Array) => streams.write(event.sender.id, id, bytes));
    ipc.handle('save-stream:end', async (event, id: string) => {
        const own = captures.get(event.sender.id);
        const capture = own?.saves.delete(id) === true;
        const path = await streams.end(event.sender.id, id);

        if (capture) {
            own.written.add(path);
        }

        return path;
    });

    ipc.handle('save-stream:abort', (event, id: string) => {
        captures.get(event.sender.id)?.saves.delete(id);

        return streams.abort(event.sender.id, id);
    });

    ipc.handle('save-stream:begin-capture', async (event, suggestedName: unknown, mime: unknown) => {
        const target = captureFileTarget(folder.current().path, suggestedName, mime);
        const id = target !== null && ipc.senderWindow(event) !== null ? await begin(event.sender, async () => target, 'new-name') : null;

        if (id === null) {
            throw new Error('Refused');
        }

        capturesOf(event.sender).saves.add(id);

        return id;
    });

    ipc.handle('capture:folder', () => folder.current());

    ipc.handle('capture:choose-folder', async (event) => {
        const window = ipc.senderWindow(event);

        if (window === null) {
            return null;
        }

        const picked = openedPath(
            await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'], defaultPath: folder.current().path })
        );

        return picked === null ? null : folder.choose(picked);
    });

    ipc.handle('capture:reset-folder', () => folder.choose(null));

    ipc.handle('capture:reveal', (event, path: unknown) => {
        if (typeof path !== 'string' || captures.get(event.sender.id)?.written.has(path) !== true || !existsSync(path)) {
            return false;
        }

        shell.showItemInFolder(path);

        return true;
    });
}
