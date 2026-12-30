import { Markdown } from '@adecore/agents-react/chat/ui';
import { useChats } from '@adecore/agents-react/state';
import { Button, messageOf } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import type { ChatQueuedMessage } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chatOf, lastTextOf } from '@/attention/chat-read';
import { endpointKey } from '@/state/keys';
import { fireAndForget, TransportError } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { machineTransport } from '@/transport/index';
import { chatClientFor } from '@/workspace/connections';
import { closingQuestion, isTask } from './held-tasks';

const SHOWN_TASKS = 4;

/* The machine puts a chat at rest out of memory, and one that is not in it answers nothing. */
async function load(endpointId: string, chatId: string): Promise<void> {
    const info = useChats.getState().statusByKey[endpointKey(endpointId, chatId)]?.info;

    if (info !== undefined) {
        const { cwd, provider, account } = info;
        await machineTransport(endpointId).request('chat.create', { chatId, cwd, provider, ...(account === undefined ? {} : { account }) });
    }
}

async function readQuestion(endpointId: string, chatId: string): Promise<string | null> {
    await load(endpointId, chatId);
    const read = await chatClientFor(endpointId)?.inspect(chatId);

    return read === undefined ? null : closingQuestion(lastTextOf(chatOf(read)) ?? '');
}

async function goOn(endpointId: string, chatId: string, tasks: readonly ChatQueuedMessage[]): Promise<void> {
    await load(endpointId, chatId);
    const transport = machineTransport(endpointId);

    if (tasks.some(isTask)) {
        await transport.request('chat.stopQueue', { chatId, stops: false });
    } else if (tasks[0] !== undefined) {
        await transport.request('chat.sendNow', { chatId, messageId: tasks[0].id });
    }
}

async function removeTasks(endpointId: string, chatId: string, tasks: readonly ChatQueuedMessage[]): Promise<void> {
    await load(endpointId, chatId);

    for (const { id } of tasks) {
        try {
            await machineTransport(endpointId).request('chat.unqueue', { chatId, messageId: id });
        } catch (e) {
            // Another device removed it first.
            if (!(e instanceof TransportError && e.code === 'request-not-found')) {
                throw e;
            }
        }
    }
}

/* An earlier question of Home whose tasks go no further by themselves: what its agent asked, what waits, and what to do with it. */
export function HeldTasks({ endpointId, chatId, tasks }: { endpointId: string; chatId: string; tasks: readonly ChatQueuedMessage[] }) {
    // Formatted numbers follow the locale, which the compiler cannot see.
    'use no memo';
    const { t } = useTranslation('home');
    useFormatLocale();
    const askedIn = useChats((state) => state.statusByKey[endpointKey(endpointId, chatId)]?.info.queueAsked?.turnId);
    const resumes = useMachineAnswers(endpointId, 'chat.stopQueue');
    const [question, setQuestion] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;

        if (askedIn !== undefined) {
            void fireAndForget(
                'chat.attach',
                readQuestion(endpointId, chatId).then((text) => {
                    if (alive) {
                        setQuestion(text);
                    }
                })
            );
        }

        return () => {
            alive = false;
        };
    }, [endpointId, chatId, askedIn]);

    const act = (work: typeof goOn): void => {
        setBusy(true);
        setFailure(null);
        work(endpointId, chatId, tasks)
            .catch((e: unknown) => setFailure(messageOf(e)))
            .finally(() => setBusy(false));
    };

    const more = tasks.length - SHOWN_TASKS;

    return (
        <div className="flex flex-col gap-2 p-3 text-sm">
            {askedIn !== undefined && question !== null && <Markdown text={question} fileLinks={false} />}
            <p className="text-xs text-text-muted">{t('needsYou.tasks', { count: tasks.length, shown: formatNumber(tasks.length) })}</p>
            <ul className="flex flex-col gap-1">
                {tasks.slice(0, SHOWN_TASKS).map(({ id, text, attachments }) => (
                    <li key={id} className="truncate text-text-muted">
                        {text || attachments?.map(({ name }) => name).join(', ')}
                    </li>
                ))}
                {more > 0 && <li className="text-xs text-text-faint">{t('needsYou.moreTasks', { shown: formatNumber(more) })}</li>}
            </ul>
            {failure !== null && (
                <p role="alert" className="text-xs text-status-error">
                    {failure}
                </p>
            )}
            <div className="flex items-center gap-2">
                <Button size="sm" disabled={busy} onClick={() => act(removeTasks)}>
                    {t('needsYou.removeTasks')}
                </Button>
                <span className="grow" />
                {resumes && (
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => act(goOn)}>
                        {t('needsYou.goOn')}
                    </Button>
                )}
            </div>
        </div>
    );
}
