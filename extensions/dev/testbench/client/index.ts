import { defineAction, defineEditorDecoration, defineProjectSettings, getServer, onServerEvent } from '@ruimte/extension/client';
import type { Api } from '../server';
import { COMMAND_KEY, DEFAULT_COMMAND, DEFAULT_NAME_FLAG, NAME_FLAG_KEY } from '../shared/test-command';
import { isTestFile } from '../shared/test-files';
import { panel } from './rail';
import { fromAction, run, runAt } from './runs';

function insideOf(folder: string | null, path: string): string | null {
    return folder !== null && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null;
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
    run: ({ project }) => fromAction(project, (at) => run(at, { kind: 'all' }))
});

defineAction({
    id: 'run-file',
    title: { t: 'action.runFile' },
    icon: 'play',
    slots: {
        editorToolbar: ({ project, file }) => insideOf(project.folder, file.path) !== null && isTestFile(file.path),
        editorMenu: ({ project, file }) => insideOf(project.folder, file.path) !== null && isTestFile(file.path),
        fileMenu: ({ project, file }) => insideOf(project.folder, file.path) !== null && isTestFile(file.path)
    },
    async run({ project, file }) {
        const path = insideOf(project.folder, file.path);

        if (path !== null) {
            await fromAction(project, (at) => run(at, { kind: 'file', path }));
        }
    }
});

defineAction({
    id: 'run-test',
    title: { t: 'action.runTest' },
    icon: 'text-cursor',
    slots: {
        editorMenu: ({ file, selection }) => isTestFile(file.path) && selection !== null && selection !== undefined
    },
    async run({ project, selection }) {
        if (selection !== null && selection !== undefined) {
            await fromAction(project, (at) => runAt(at, selection.path, selection.line));
        }
    }
});

const failures = defineEditorDecoration({
    id: 'failures',
    async provide(file) {
        if (!isTestFile(file.path)) {
            return [];
        }

        const lines = await getServer<Api>().marks(file.path);

        return lines.ok ? lines.value.map((line) => ({ line, kind: 'error' })) : [];
    }
});

onServerEvent('results.changed', () => failures.refresh());
