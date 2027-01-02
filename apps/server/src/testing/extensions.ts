import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExtensionHostOptions } from '../extensions/extension-host.ts';

function unexpected(what: string): () => Promise<never> {
    return async () => {
        throw new Error(`This test did not expect an extension to ${what}`);
    };
}

/* What an `ExtensionHost` asks of the machine, for a test that is about something else: a call of it fails. */
export const NO_MACHINE: Pick<ExtensionHostOptions, 'startChat' | 'runAction' | 'addLanguageServer'> = {
    startChat: unexpected('start a chat'),
    runAction: unexpected('run an action'),
    addLanguageServer: unexpected('add a language server')
};

/* Writes `files`, by their path in the project, and answers its folder. */
export function writeProject(folder: string, files: Record<string, string>): string {
    for (const [path, content] of Object.entries(files)) {
        const file = join(folder, path);

        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }

    return folder;
}
