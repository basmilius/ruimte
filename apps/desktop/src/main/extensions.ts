import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Serializer } from '@adecore/utils/async';
import { writeAtomic } from '@adecore/utils/fs';
import {
    EXTENSION_ICON_PATH,
    EXTENSION_PACK_MAX_UNPACKED_BYTES,
    ExtensionIdSchema,
    ExtensionManifestSchema,
    extensionFrameHost,
    extensionManifestProblem,
    isSafePackPath,
    readExtensionPack,
    type ApiRefusal,
    type ExtensionManifest
} from '@ruimte/contracts';
import { EXTENSION_FILE_TYPES, EXTENSION_FILES_PATH, extensionFrameCsp } from '@ruimte/csp';
import type { InstalledClientExtension } from '@ruimte/desktop-bridge';
import { z } from 'zod';
import type { DesktopIpc } from './ipc';

const IndexSchema = z.array(z.object({ id: z.string(), hash: z.string(), enabled: z.boolean(), fromStore: z.boolean().optional() }));
type IndexEntry = z.infer<typeof IndexSchema>[number];

const LOAD_MARK = /~\d+$/;

// Only a host name reaches the frame's policy, so a permission an older shell let in cannot add a directive of its own.
export function hostsOf(manifest: Pick<ExtensionManifest, 'permissions'>): string[] {
    return Object.keys(manifest.permissions ?? {}).flatMap((permission) => {
        const host = extensionFrameHost(permission);

        return host === null ? [] : [`https://${host}`];
    });
}

/* The shell names the extension to a person, who updates Ruimte rather than reads API numbers. */
const OTHER_RUIMTE: ApiRefusal = (manifest) => `${manifest.name} needs a different version of Ruimte`;

function refuseManifest(manifest: ExtensionManifest): void {
    const problem = extensionManifestProblem(manifest, { refusesApi: OTHER_RUIMTE });

    if (problem !== null) {
        throw new Error(problem.message);
    }
}

/*
 * The client parts of extensions, under the shell's `userData`, served on the app's origin at
 * `/__extensions/<id>/<version>/` so a window can `import()` them under its own policy. A dev link reads
 * a folder instead. What the page asks for stays inside that one folder.
 */
export class ClientExtensions {
    private readonly root: string;
    private readonly links = new Map<string, { folder: string; revision: number; manifest: ExtensionManifest; enabled: boolean }>();
    private readonly changes = new Serializer();
    private temporaryCounter = 0;
    /* The index and the manifests of installed versions as the page's file requests read them, which come by the dozen per load. Only this class writes the index, and a version's folder is named by the hash of its pack. */
    private readIndex: IndexEntry[] | null = null;
    private indexWrites = 0;
    private readonly installedManifests = new Map<string, ExtensionManifest>();
    // Every window shares these installations, also one in machine mode `none` or on another machine, so each hears of a change.
    private readonly onChanged: () => void;

    constructor(root: string, onChanged: () => void = () => undefined) {
        this.root = root;
        this.onChanged = onChanged;
    }

    /* Only an index that is not there is empty: one that cannot be read refuses, so no change writes over what it held. */
    private async index(): Promise<IndexEntry[]> {
        let text: string;

        try {
            text = await readFile(join(this.root, 'index.json'), 'utf8');
        } catch (e) {
            if ((e as { code?: unknown }).code === 'ENOENT') {
                return [];
            }

            throw e;
        }

        const parsed = IndexSchema.safeParse(JSON.parse(text));

        if (!parsed.success) {
            throw new Error(`${join(this.root, 'index.json')} is not what this Ruimte reads. Fix or remove it first.`);
        }

        return parsed.data;
    }

    /*
     * One change of the installations at a time, from the first file it unpacks to the last it removes, and links
     * beside them: two windows that change one extension at once land in the order they asked.
     */
    private serial<T>(work: () => Promise<T>): Promise<T> {
        return this.changes.run(work);
    }

    /*
     * `serial`, and word to every window as part of it once `work` called `touched`: what a window loads changed, also
     * when a later step of the change failed, and the next change only begins after the word went out.
     */
    private change<T>(work: (touched: () => void) => Promise<T>): Promise<T> {
        return this.serial(async () => {
            let touched = false;

            try {
                return await work(() => (touched = true));
            } finally {
                if (touched) {
                    this.onChanged();
                }
            }
        });
    }

    /* Inside `serial` only. */
    private async writeIndex(entries: IndexEntry[]): Promise<void> {
        await mkdir(this.root, { recursive: true });
        await writeAtomic(join(this.root, 'index.json'), JSON.stringify(entries));
        this.indexWrites += 1;
        this.readIndex = null;
        this.installedManifests.clear();
    }

    /* `index` for a file request. A failure is not kept, nor a read a write overtook, so the next request reads again. */
    private async servedIndex(): Promise<IndexEntry[]> {
        if (this.readIndex !== null) {
            return this.readIndex;
        }

        const writes = this.indexWrites;
        const entries = await this.index();

        if (writes === this.indexWrites) {
            this.readIndex = entries;
        }

        return entries;
    }

    private async manifestIn(folder: string): Promise<ExtensionManifest | null> {
        try {
            return ExtensionManifestSchema.parse(JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8')));
        } catch {
            return null;
        }
    }

    private installedOf(entry: IndexEntry, manifest: ExtensionManifest): InstalledClientExtension {
        return {
            manifest,
            base: `${EXTENSION_FILES_PATH}${entry.id}/${entry.hash}/`,
            enabled: entry.enabled,
            hasClient: existsSync(join(this.root, entry.id, entry.hash, 'client', 'index.js')),
            hasIcon: existsSync(join(this.root, entry.id, entry.hash, EXTENSION_ICON_PATH)),
            dev: false,
            ...(entry.fromStore === true ? { fromStore: true } : {})
        };
    }

    async list(): Promise<InstalledClientExtension[]> {
        const installed = await Promise.all(
            (await this.index()).map(async (entry) => {
                const manifest = await this.manifestIn(join(this.root, entry.id, entry.hash));

                return manifest === null || this.links.has(entry.id) ? [] : [this.installedOf(entry, manifest)];
            })
        );
        const linked = [...this.links.entries()].map(([id, link]) => ({
            manifest: link.manifest,
            base: `${EXTENSION_FILES_PATH}${id}/dev-${link.revision}/`,
            enabled: link.enabled,
            hasClient: existsSync(join(link.folder, 'client', 'index.js')),
            hasIcon: existsSync(join(link.folder, EXTENSION_ICON_PATH)),
            dev: true
        }));

        return [...installed.flat(), ...linked];
    }

    async install(pack: Uint8Array, fromStore = false): Promise<InstalledClientExtension> {
        const bytes = Buffer.from(pack);
        const parsed = readExtensionPack(bytes, (packed) => gunzipSync(packed, { maxOutputLength: EXTENSION_PACK_MAX_UNPACKED_BYTES }), OTHER_RUIMTE);

        if (!parsed.ok) {
            throw new Error(parsed.message);
        }

        const { manifest, files } = parsed;
        const paths = Object.keys(files);
        const hash = createHash('sha256').update(bytes).digest('hex');
        const folder = join(this.root, manifest.id, hash);

        // Unpacked in the same change as the index, so a removal never meets half of it, and under a temporary name first.
        const entry = await this.change(async (touched) => {
            const entries = await this.index();

            if ((await this.manifestIn(folder)) === null) {
                const unpacking = `${folder}.${process.pid}-${this.temporaryCounter++}.tmp`;

                try {
                    for (const path of paths) {
                        await mkdir(dirname(join(unpacking, path)), { recursive: true });
                        await writeFile(join(unpacking, path), Buffer.from(files[path] as string, 'base64'));
                    }

                    const unpacked = await readdir(unpacking, { recursive: true, withFileTypes: true });

                    // No comparison of names matches every file system's folding, so what landed is counted: fewer files means one replaced another.
                    if (unpacked.filter((entry) => entry.isFile()).length !== paths.length) {
                        throw new Error('The pack names one file twice under names this file system treats as the same');
                    }

                    await rm(folder, { recursive: true, force: true });
                    await rename(unpacking, folder);
                } finally {
                    await rm(unpacking, { recursive: true, force: true });
                }
            }

            const previous = entries.find((each) => each.id === manifest.id);
            const added = {
                id: manifest.id,
                hash,
                enabled: previous?.enabled ?? true,
                ...(fromStore ? { fromStore: true } : {})
            };

            await this.writeIndex([...entries.filter((each) => each.id !== manifest.id), added]);
            touched();

            if (previous !== undefined && previous.hash !== hash) {
                // The new version is in place by now, so a folder that will not go only costs disk space.
                await rm(join(this.root, manifest.id, previous.hash), { recursive: true, force: true }).catch((e: unknown) =>
                    console.warn(`The previous version of ${manifest.id} stays on disk`, e)
                );
            }

            return added;
        });

        return this.installedOf(entry, manifest);
    }

    /*
     * A dev link of the id goes with it, or the folder it reads would run on as before. Only once the index is written,
     * so a write that fails leaves every window's list as it was.
     */
    remove(id: string): Promise<void> {
        // The id names a folder under `root` that goes as a whole, so only an id an extension can have gets that far.
        ExtensionIdSchema.parse(id);

        return this.change(async (touched) => {
            await this.writeIndex((await this.index()).filter((entry) => entry.id !== id));
            this.links.delete(id);
            touched();
            await rm(join(this.root, id), { recursive: true, force: true });
        });
    }

    /*
     * A dev link of the id is turned on or off with it, and keeps that through its next builds. Only once the index is
     * written, so a write that fails turns nothing a window was not told of.
     */
    setEnabled(id: string, enabled: boolean): Promise<void> {
        return this.change(async (touched) => {
            await this.writeIndex((await this.index()).map((entry) => (entry.id === id ? { ...entry, enabled } : entry)));

            const link = this.links.get(id);

            if (link !== undefined) {
                this.links.set(id, { ...link, enabled });
            }

            touched();
        });
    }

    /*
     * In the order windows asked, so an unlink or a newer link while the manifest is read is never undone by it. With
     * `enabled` the link is on or off from the first word the windows get of it, so none runs a link that is off.
     */
    link(folder: string, revision: number, enabled?: boolean): Promise<void> {
        return this.change(async (touched) => {
            const manifest = await this.manifestIn(folder);

            if (manifest === null) {
                throw new Error(`No valid manifest.json in ${folder}`);
            }

            refuseManifest(manifest);
            this.links.set(manifest.id, { folder, revision, manifest, enabled: enabled ?? this.links.get(manifest.id)?.enabled ?? true });
            touched();
        });
    }

    unlink(id: string): Promise<void> {
        return this.change(async (touched) => {
            if (this.links.delete(id)) {
                touched();
            }
        });
    }

    private async folderOf(id: string, version: string): Promise<{ folder: string; manifest: ExtensionManifest; dev: boolean } | null> {
        const link = this.links.get(id);

        if (link !== undefined && version === `dev-${link.revision}`) {
            return { folder: link.folder, manifest: link.manifest, dev: true };
        }

        if (!(await this.servedIndex()).some((entry) => entry.id === id && entry.hash === version)) {
            return null;
        }

        const folder = join(this.root, id, version);
        const manifest = this.installedManifests.get(folder) ?? (await this.manifestIn(folder));

        if (manifest === null) {
            return null;
        }

        this.installedManifests.set(folder, manifest);

        return { folder, manifest, dev: false };
    }

    /* A file of an extension, for the app scheme. An html file is a frame, with the policy its manifest allows. */
    async answer(pathname: string, origin: string): Promise<Response> {
        let parts: string[];

        try {
            parts = pathname.slice(EXTENSION_FILES_PATH.length).split('/').map(decodeURIComponent);
        } catch {
            return new Response('Bad request', { status: 400 });
        }

        const [id, asked, ...rest] = parts;
        // A window asks each load of a version under `<version>~<load>`, so its modules run anew; the files are the version's.
        const version = asked?.replace(LOAD_MARK, '');
        const relative = rest.join('/');

        if (id === undefined || version === undefined || !isSafePackPath(relative)) {
            return new Response('Not found', { status: 404 });
        }

        const found = await this.folderOf(id, version).catch(() => null);

        if (found === null) {
            return new Response('Not found', { status: 404 });
        }

        const path = normalize(join(found.folder, relative));

        if (!path.startsWith(`${normalize(found.folder)}${sep}`)) {
            return new Response('Not found', { status: 404 });
        }

        try {
            const [real, folder] = await Promise.all([realpath(path), realpath(found.folder)]);

            // A symlink in a dev folder would otherwise hand a sandboxed frame any file this person can read.
            if (!real.startsWith(`${folder}${sep}`)) {
                return new Response('Not found', { status: 404 });
            }

            const extension = extname(path);
            const headers: Record<string, string> = {
                'content-type': EXTENSION_FILE_TYPES[extension.slice(1)] ?? 'application/octet-stream',
                'x-content-type-options': 'nosniff',
                // An installed version's files never change under its address, which holds the hash of its pack; a dev folder changes as it is worked on.
                'cache-control': found.dev ? 'no-cache' : 'private, max-age=31536000, immutable',
                'access-control-allow-origin': '*'
            };

            if (extension === '.html') {
                headers['content-security-policy'] = extensionFrameCsp(origin, hostsOf(found.manifest));
            }

            return new Response(await readFile(real), { headers });
        } catch {
            return new Response('Not found', { status: 404 });
        }
    }
}

export function installExtensions(ipc: DesktopIpc, extensions: ClientExtensions): void {
    ipc.handle('extensions:list', () => extensions.list());
    ipc.handle('extensions:install', (_event, pack: Uint8Array, options?: { fromStore?: unknown }) => extensions.install(pack, options?.fromStore === true));
    ipc.handle('extensions:remove', (_event, id: string) => extensions.remove(id));
    ipc.handle('extensions:set-enabled', (_event, id: string, enabled: boolean) => extensions.setEnabled(id, enabled));
    ipc.handle('extensions:link', (_event, folder: string, revision: number, enabled?: unknown) =>
        extensions.link(folder, revision, typeof enabled === 'boolean' ? enabled : undefined)
    );
    ipc.handle('extensions:unlink', (_event, id: string) => extensions.unlink(id));
}
