import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callerProject, defineServer, emit, inProject, machine, onEvent, projects, schedule, storage, unwrap } from '@ruimte/extension/server';

const journal = join(machine.dataFolder, 'journal.txt');
const opened: string[] = [];
const ticks: string[] = [];

appendFileSync(journal, 'started\n');

onEvent('project.opened', ({ project }) => {
    opened.push(project.id);
});

schedule({
    id: 'tick',
    every: '10m',
    run: () => {
        ticks.push(new Date().toISOString().slice(11, 16));
    }
});

const countOf = async (): Promise<number> => unwrap(await storage.machine.get<number>('count')) ?? 0;

const api = defineServer({
    async runs() {
        return readFileSync(journal, 'utf8').trim().split('\n').length;
    },
    async opened() {
        return opened;
    },
    async ticks() {
        return ticks;
    },
    count: countOf,
    async add() {
        unwrap(await storage.machine.set('count', (await countOf()) + 1));
        emit('count.changed');
    },
    async inFront() {
        return callerProject()?.id ?? null;
    },
    async projectNames() {
        return unwrap(await projects.list()).map(({ name }) => name);
    },
    async branch(project: string) {
        return unwrap(await inProject({ id: project }).git.status()).branch;
    },
    async viewNames(project: string) {
        return unwrap(await inProject({ id: project }).views.list()).map(({ name }) => name);
    }
});

export type Api = typeof api;
export default api;
