import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * The layout of `$RUIMTE_HOME` as far as more than one module has to agree on it: the file only the
 * local account reads and the folders whose contents agents and clients are handed. Who may read which
 * folder is the daemon's policy (`apps/server/src/disk/agent-folders.ts`), not decided here.
 */

/* The secret a process on this computer proves itself with; read by the daemon, the app, the CLI and the Windows installer. */
export const LOCAL_KEY_FILE = 'local.key';

export function localKeyPath(home: string): string {
    return join(home, LOCAL_KEY_FILE);
}

/* Who has the home locked, for the messages of a daemon and the app that find it taken. The lock beside it decides, never this file. */
const HOME_HOLDER_FILE = 'daemon.json';

export interface HomeHolder {
    pid: number | null;

    /* Null for a daemon that asked for any free port. */
    port: number | null;
}

export function homeHolderPath(home: string): string {
    return join(home, HOME_HOLDER_FILE);
}

/* Nulls for a file that is missing or does not say: a holder has the lock a moment before it wrote down who it is. */
export function readHomeHolder(home: string): HomeHolder {
    try {
        const { pid, port } = JSON.parse(readFileSync(homeHolderPath(home), 'utf8')) as Record<string, unknown>;

        return { pid: numberOf(pid), port: numberOf(port) };
    } catch {
        return { pid: null, port: null };
    }
}

function numberOf(value: unknown): number | null {
    return Number.isInteger(value) ? (value as number) : null;
}

export const HOME_FOLDERS = {
    /* The Chats project's folders, one per view. */
    scratch: 'scratch',
    /* The checkouts of agents started with a worktree. */
    worktrees: 'worktrees',
    checkpoints: 'checkpoints',
    /* The shots agents take of a browser, a window or a device. */
    screenshots: 'screenshots',
    /* The throwaway profiles of the browsers agents run, one folder per browser. */
    browserRuns: 'browser-runs',
    /* A person's captures and recordings of a device. */
    deviceCaptures: 'device-captures',
    /* The helper of computer use: its socket, its overlay words and the shots it takes. */
    computerUse: 'computer-use',
    /* The files people attach to a chat, one folder per chat. */
    attachments: 'attachments',
    /* The threads of the chats, and beside each the folder of its visuals. */
    chats: 'chats',
    /* A node's binding to another machine. */
    remote: 'remote',
    /* The Claude Code config folder and usage of an Anthropic API key. */
    anthropicClaudeApi: 'anthropic-claude-api',
    /* The skills Ruimte ships, which the daemon writes and the chats' CLIs read. */
    skills: 'skills'
} as const;

export type HomeFolder = keyof typeof HOME_FOLDERS;

/*
 * What a machine holds of its extensions, under `extensions`: the ids installed, each one's version in use and whether it
 * is on, and the folders `ruimte extension dev` linked with the ones a person turned off. The daemon writes them
 * (`apps/server/src/extensions/store.ts`); the desktop shell in machine mode `none` reads them, to know without
 * starting its quiet machine whether an extension there needs it.
 */
export const EXTENSION_STORE = {
    folder: 'extensions',
    installed: 'installed.json',
    current: 'current.json',
    versions: 'versions',
    links: 'dev-links.json',
    linksOff: 'dev-links-off.json',
    builtInsOff: 'built-ins-off.json'
} as const;

/* The shots computer use takes, under its helper's folder. */
const COMPUTER_USE_SCREENSHOTS = 'screenshots';

export function homeFolder(home: string, folder: HomeFolder): string {
    return join(home, HOME_FOLDERS[folder]);
}

export function computerUseScreenshots(home: string): string {
    return join(homeFolder(home, 'computerUse'), COMPUTER_USE_SCREENSHOTS);
}

/* Ends the folder of a chat's visuals, which `@adecore/agents`' `VisualStore` names `<encoded chat id>.visuals`. */
export const CHAT_VISUALS_SUFFIX = '.visuals';

export function chatVisualsFolder(home: string, chatId: string): string {
    return join(homeFolder(home, 'chats'), `${encodeURIComponent(chatId)}${CHAT_VISUALS_SUFFIX}`);
}

/* The folder of one chat's attachments, named as `@adecore/agents`' `AttachmentStore.folderOf` names it. */
export function chatAttachmentsFolder(home: string, chatId: string): string {
    // `encodeURIComponent` leaves `.` and `..` as they are, and those would name the folder above.
    const segment = chatId === '.' || chatId === '..' ? chatId.replaceAll('.', '%2E') : encodeURIComponent(chatId);

    return join(homeFolder(home, 'attachments'), segment);
}
