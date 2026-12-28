import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Serializer } from '@adecore/utils/async';
import { writeAtomic } from '@adecore/utils/fs';
import type { ComputerAppGrants } from '@ruimte/contracts';
import { z } from 'zod';
import { readJsonDocument, type JsonDocumentParse } from '../projects/project-files.ts';
import { helperDirectory } from './helper.ts';

const SettingsSchema = z.object({
    enabled: z.boolean().catch(false),
    language: z.string().optional().catch(undefined),
    // Whether the apps an agent opens go to a screen of their own.
    agentScreen: z.boolean().optional().catch(undefined)
});
type Settings = z.infer<typeof SettingsSchema>;

const AppEntrySchema = z.object({ bundleId: z.string().min(1), name: z.string(), at: z.number() });

const GrantsSchema = z.object({
    always: z.array(AppEntrySchema).catch([]),
    // Apps once seen running a shell: an agent is refused them even while no shell of theirs runs.
    terminals: z.array(AppEntrySchema).catch([])
});
type Grants = z.infer<typeof GrantsSchema>;

function parserOf<T>(schema: z.ZodType<T>): (text: string) => JsonDocumentParse<T> {
    return (text) => {
        try {
            return { kind: 'ok', document: schema.parse(JSON.parse(text)) };
        } catch {
            return { kind: 'unreadable' };
        }
    };
}

/* A damaged file is set aside, so the next write never lands over the grants in it, and the daemon still starts. */
async function readStored<T>(path: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
    const read = await readJsonDocument(path, parserOf(schema));

    if (read.kind === 'corrupt') {
        console.warn(`${path} would not read; it is kept as ${read.setAside} and computer use starts without it`);
    }

    return read.kind === 'ok' ? read.document : fallback;
}

/*
 * What a person decided about computer use on this machine: whether it is on, and which apps an
 * agent may operate without asking. Under `$RUIMTE_HOME`, beside the helper's own files, and never
 * in a project: no tool writes here, and a project file an agent can rewrite must not grant anything.
 */
export class ComputerUseStore {
    private readonly directory: string;
    private readonly now: () => number;
    private readonly writes = new Serializer();
    private settings: Settings = { enabled: false };
    private grants: Grants = { always: [], terminals: [] };

    constructor(home: string, now: () => number = Date.now) {
        this.directory = helperDirectory(home);
        this.now = now;
    }

    async load(): Promise<void> {
        this.settings = await readStored(this.settingsPath, SettingsSchema, { enabled: false });
        this.grants = await readStored(this.grantsPath, GrantsSchema, { always: [], terminals: [] });
    }

    get enabled(): boolean {
        return this.settings.enabled;
    }

    get language(): string | undefined {
        return this.settings.language;
    }

    get agentScreen(): boolean {
        return this.settings.agentScreen === true;
    }

    async setAgentScreen(agentScreen: boolean): Promise<void> {
        this.settings = { ...this.settings, agentScreen };
        await this.write(this.settingsPath, this.settings);
    }

    async setEnabled(enabled: boolean, language: string | undefined): Promise<void> {
        this.settings = { ...this.settings, enabled, language: language ?? this.settings.language };
        await this.write(this.settingsPath, this.settings);
    }

    async setLanguage(language: string): Promise<void> {
        this.settings = { ...this.settings, language };
        await this.write(this.settingsPath, this.settings);
    }

    alwaysAllowed(bundleId: string): boolean {
        return this.grants.always.some((entry) => entry.bundleId === bundleId);
    }

    async allowAlways(bundleId: string, name: string): Promise<void> {
        if (this.alwaysAllowed(bundleId)) {
            return;
        }
        this.grants = { ...this.grants, always: [...this.grants.always, { bundleId, name, at: this.now() }] };
        await this.write(this.grantsPath, this.grants);
    }

    /* A person takes "always" back: agents are asked again for that app. False when it was not allowed. */
    revokeAlways(bundleId: string): Promise<boolean> {
        return this.drop('always', bundleId);
    }

    knownTerminal(bundleId: string): boolean {
        return this.grants.terminals.some((entry) => entry.bundleId === bundleId);
    }

    async rememberTerminal(bundleId: string, name: string): Promise<void> {
        if (this.knownTerminal(bundleId)) {
            return;
        }
        this.grants = { ...this.grants, terminals: [...this.grants.terminals, { bundleId, name, at: this.now() }] };
        await this.write(this.grantsPath, this.grants);
    }

    /* A person says the app is no terminal. False when it was not remembered as one. */
    forgetTerminal(bundleId: string): Promise<boolean> {
        return this.drop('terminals', bundleId);
    }

    /* The apps allowed for always and those remembered as terminals, oldest first. */
    lasting(): Pick<ComputerAppGrants, 'always' | 'terminals'> {
        return { always: [...this.grants.always], terminals: [...this.grants.terminals] };
    }

    private async drop(list: keyof Grants, bundleId: string): Promise<boolean> {
        const kept = this.grants[list].filter((entry) => entry.bundleId !== bundleId);
        if (kept.length === this.grants[list].length) {
            return false;
        }
        this.grants = { ...this.grants, [list]: kept };
        await this.write(this.grantsPath, this.grants);
        return true;
    }

    private get settingsPath(): string {
        return join(this.directory, 'settings.json');
    }

    private get grantsPath(): string {
        return join(this.directory, 'grants.json');
    }

    /* One at a time, or an older snapshot could land last. */
    private write(path: string, value: unknown): Promise<void> {
        return this.writes.run(() => writeHelperFile(path, `${JSON.stringify(value, null, 2)}\n`));
    }
}

/* A file in the helper's folder, readable by this user alone. */
export async function writeHelperFile(path: string, text: string): Promise<void> {
    // The helper keeps its socket and screenshots here and expects the folder to be this user's alone.
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeAtomic(path, text, 0o600);
}
