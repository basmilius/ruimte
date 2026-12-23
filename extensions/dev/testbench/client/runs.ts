import { agents, canvas, getServer, host, unwrap, type Result } from '@ruimte/extension/client';
import type { Api } from '../server';
import type { Scope } from '../server/types';
import { panel } from './rail';

export function tellFailure(message: string): void {
    host.notify(message, { tone: 'error' });
}

/** What a button of the panel does: a refusal reaches the person as a toast, in the words `server/` gave it. */
async function told(asked: Promise<Result<unknown>>): Promise<void> {
    const answer = await asked;

    if (!answer.ok) {
        tellFailure(answer.error.message);
    }
}

export function run(scope: Scope): Promise<void> {
    return told(getServer<Api>().run(scope));
}

export function runAt(path: string, line: number): Promise<void> {
    return told(getServer<Api>().runAt(path, line));
}

export function stop(): Promise<void> {
    return told(getServer<Api>().stop());
}

/** What an action does: the panel shows the run it starts, and Ruimte tells the person what it throws. */
export async function fromAction(asked: Promise<Result<unknown>>): Promise<void> {
    panel.open();
    unwrap(await asked);
}

export async function askAgent(id: string): Promise<void> {
    const brief = await getServer<Api>().brief(id);
    const chat = brief.ok ? await agents.start(brief.value) : brief;

    if (!chat.ok) {
        tellFailure(chat.error.message);

        return;
    }

    host.notify({ t: 'chat.started' }, { action: { title: { t: 'chat.show' }, run: () => canvas.reveal(chat.value) } });
}
