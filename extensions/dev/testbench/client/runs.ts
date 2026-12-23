import { agents, canvas, getServer, host, type ProjectInfo } from '@ruimte/extension/client';
import type { Api } from '../server';
import type { ProjectAt, Scope } from '../server/types';
import { panel } from './rail';

/** `server/` throws a key of `locales/`, and any other message has no such key, so it reads as itself. */
export function tellFailure(message: string): void {
    host.notify({ t: message }, { tone: 'error' });
}

export function projectAt(project: ProjectInfo): ProjectAt | null {
    return project.folder === null || project.id === '' ? null : { id: project.id, folder: project.folder };
}

export async function run(project: ProjectAt, scope: Scope): Promise<void> {
    const started = await getServer<Api>().run(project, scope);

    if (!started.ok) {
        tellFailure(started.error.message);
    }
}

export async function runAt(project: ProjectAt, path: string, line: number): Promise<void> {
    const started = await getServer<Api>().runAt(project, path, line);

    if (!started.ok) {
        tellFailure(started.error.message);
    }
}

export async function stop(project: ProjectAt): Promise<void> {
    const stopped = await getServer<Api>().stop(project);

    if (!stopped.ok) {
        tellFailure(stopped.error.message);
    }
}

/** What an action does: the panel shows the run it starts. */
export async function fromAction(info: ProjectInfo, begin: (project: ProjectAt) => Promise<void>): Promise<void> {
    const project = projectAt(info);

    if (project === null) {
        tellFailure('error.noFolder');

        return;
    }

    panel.open();
    await begin(project);
}

export async function askAgent(project: ProjectAt, id: string): Promise<void> {
    const brief = await getServer<Api>().brief(project, id);

    if (!brief.ok) {
        tellFailure(brief.error.message);

        return;
    }

    const chat = await agents.start(brief.value);

    if (!chat.ok) {
        tellFailure(chat.error.message);

        return;
    }

    host.notify({ t: 'chat.started' }, { action: { title: { t: 'chat.show' }, run: () => canvas.reveal(chat.value) } });
}
