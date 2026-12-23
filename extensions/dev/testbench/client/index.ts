import { defineAction, defineEditorDecoration, defineProjectSettings, getServer, onServerEvent, type FileInfo } from '@ruimte/extension/client';
import type { Api } from '../server';
import { COMMAND_KEY, DEFAULT_COMMAND, DEFAULT_NAME_FLAG, NAME_FLAG_KEY } from '../shared/test-command';
import { isTestFile } from '../shared/test-files';
import { panel } from './rail';
import { fromAction } from './runs';

const server = getServer<Api>();

/** Only a file of the project is one its test command can run. */
function isOwnTest({ path }: FileInfo): boolean {
    return path !== null && isTestFile(path);
}

defineProjectSettings({
    id: 'command',
    title: { t: 'settings.title' },
    description: { t: 'settings.description' },
    icon: 'flask-conical',
    fields: [
        {
            key: COMMAND_KEY,
            type: 'text',
            label: { t: 'settings.command' },
            description: { t: 'settings.commandHint' },
            default: DEFAULT_COMMAND
        },
        {
            key: NAME_FLAG_KEY,
            type: 'text',
            label: { t: 'settings.nameFlag' },
            description: { t: 'settings.nameFlagHint' },
            default: DEFAULT_NAME_FLAG
        }
    ]
});

defineAction({
    id: 'open',
    title: { t: 'action.open' },
    icon: 'flask-conical',
    slots: { commandPalette: ({ project }) => project.folder !== null },
    run: () => panel.open()
});

defineAction({
    id: 'run-all',
    title: { t: 'action.runAll' },
    icon: 'play',
    slots: { commandPalette: ({ project }) => project.folder !== null },
    run: () => fromAction(server.run({ kind: 'all' }))
});

defineAction({
    id: 'run-file',
    title: { t: 'action.runFile' },
    icon: 'play',
    slots: {
        editorToolbar: ({ file }) => isOwnTest(file),
        editorMenu: ({ file }) => isOwnTest(file),
        fileMenu: ({ file }) => isOwnTest(file)
    },
    async run({ file: { path } }) {
        if (path !== null) {
            await fromAction(server.run({ kind: 'file', path }));
        }
    }
});

defineAction({
    id: 'run-test',
    title: { t: 'action.runTest' },
    icon: 'text-cursor',
    slots: {
        editorMenu: ({ file, selection }) => isOwnTest(file) && selection !== null && selection !== undefined
    },
    async run({ selection }) {
        if (selection !== null && selection !== undefined) {
            await fromAction(server.runAt(selection.path, selection.line));
        }
    }
});

const failures = defineEditorDecoration({
    id: 'failures',
    async provide({ path }) {
        if (path === null || !isTestFile(path)) {
            return [];
        }

        const lines = await server.marks(path);

        return lines.ok ? lines.value.map((line) => ({ line, kind: 'error' })) : [];
    }
});

onServerEvent('results.changed', () => failures.refresh());
