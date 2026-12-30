import { Markdown } from '@adecore/agents-react/chat/ui';
import { useChats } from '@adecore/agents-react/state';
import { Button, messageOf } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import type { ChatAttachResult, ChatQueuedMessage, FromMachine } from '@ruimte/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { endpointKey } from '@/state/keys';
import { fireAndForget, TransportError } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { machineTransport } from '@/transport/index';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';
import { closingQuestion, holdOf, type ClosingQuestion } from './held-tasks';

const SHOWN_TASKS = 4;

/* The hold a card shows, as its chat was read at `seq`. */
interface HoldRead {
    hold: string;
    seq: number | undefined;
    question: ClosingQuestion | null;
}

/* Something else holds the tasks by now than what the person saw. */
class HoldChangedError extends Error {}

/* The machine puts a chat at rest out of memory, and one that is not in it answers nothing. */
async function load(endpointId: string, chatId: string): Promise<void> {
    const info = useChats.getState().statusByKey[endpointKey(endpointId, chatId)]?.info;

    if (info !== undefined) {
        const { cwd, provider, account } = info;
        await machineTransport(endpointId).request('chat.create', { chatId, cwd, provider, ...(account === undefined ? {} : { account }) });
    }
}

function questionOf({ info, items }: FromMachine<ChatAttachResult>): ClosingQuestion | null {
    const reply =
        info.queueAsked === undefined ? undefined : items.findLast((item) => item.kind === 'assistant' && !item.parentToolUseId && item.text.trim() !== '');

    return reply?.kind === 'assistant' ? closingQuestion(reply) : null;
}

async function readHold(endpointId: string, chatId: string): Promise<HoldRead | null> {
    await load(endpointId, chatId);
    const read = await chatClientFor(endpointId)?.inspect(chatId);

    if (read === undefined) {
        return null;
    }

    return {
        hold: holdOf(read.info),
        seq: read.seq,
        question: questionOf(read)
    };
}

async function goOn(endpointId: string, chatId: string, tasks: readonly ChatQueuedMessage[], shown: HoldRead | null): Promise<void> {
    const transport = machineTransport(endpointId);
    const [missed, next] = tasks.filter((message) => message.undelivered !== undefined);

    if (missed === undefined) {
        await load(endpointId, chatId);

        try {
            await transport.request('chat.stopQueue', { chatId, stops: false, ...(shown?.seq === undefined ? {} : { seq: shown.seq }) });
        } catch (e) {
            throw e instanceof TransportError && e.code === 'request-not-found' ? new HoldChangedError() : e;
        }

        return;
    }

    // `chat.sendNow` takes no seq, so the hold is read right before it.
    if ((await readHold(endpointId, chatId))?.hold !== shown?.hold) {
        throw new HoldChangedError();
    }

    if (next !== undefined) {
        // The queue skips a message the agent never got, so without a pause the tasks would go out ahead of the next one.
        await transport.request('chat.stopQueue', { chatId, stops: true });
    }

    await transport.request('chat.sendNow', { chatId, messageId: missed.id });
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
    const hold = useChats((state) => {
        const info = state.statusByKey[endpointKey(endpointId, chatId)]?.info;

        return info === undefined ? null : holdOf(info);
    });
    const connection = useEndpointConnection(endpointId);
    const resumes = machineAnswers(connection, 'chat.stopQueue');
    const open = connection.status === 'open';
    const [read, setRead] = useState<HoldRead | null>(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    const readAgain = useCallback(() => readHold(endpointId, chatId).then(setRead), [endpointId, chatId]);

    useEffect(() => {
        if (open) {
            void fireAndForget('chat.attach', readAgain());
        }
    }, [readAgain, hold, open]);

    // A read of another hold than the card shows says nothing about it; the machine tells of that one next.
    const shown = read !== null && read.hold === hold ? read : null;

    const act = (work: typeof goOn): void => {
        setBusy(true);
        setFailure(null);
        work(endpointId, chatId, tasks, shown)
            .catch(async (e: unknown) => {
                if (!(e instanceof HoldChangedError)) {
                    setFailure(messageOf(e));

                    return;
                }

                setFailure(t('needsYou.changed'));
                await fireAndForget('chat.attach', readAgain());
            })
            .finally(() => setBusy(false));
    };

    const more = tasks.length - SHOWN_TASKS;

    return (
        <div className="flex flex-col gap-2 p-3 text-sm">
            {shown?.question?.text != null && <Markdown text={shown.question.text} fileLinks={false} />}
            {shown?.question != null && shown.question.options.length > 0 && (
                <ul className="flex list-disc flex-col gap-1 pl-4">
                    {shown.question.options.map((option, i) => (
                        <li key={i}>{option}</li>
                    ))}
                </ul>
            )}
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
                    <Button variant="primary" size="sm" disabled={busy || shown === null} onClick={() => act(goOn)}>
                        {t('needsYou.goOn')}
                    </Button>
                )}
            </div>
        </div>
    );
}
