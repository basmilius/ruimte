import { useChatActions } from '@adecore/agents-react/chat';
import { Button, Spinner } from '@adecore/ui';
import { createElement, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SlotRow } from '@/extensions/SlotSurfaces';
import { useContributions, type Contributions } from '@/state/extension-registry';
import { orNull } from '@/transport-api/transport';

export interface DrawnTool {
    name: string;
    input: unknown;
    output: string | null;
    state: string;
}

interface ToolProps {
    tool: DrawnTool;
    chatId: string | undefined;
}

interface StoredOutput {
    chatId: string;
    itemId: string;
    /* Names the output by its content, so another one is read anew. */
    ref: string;
}

/* Where the rest is of a call the thread holds only the beginning of; null for one it holds whole. */
function storedOutputOf(tool: DrawnTool, chatId: string | undefined): StoredOutput | null {
    // The host's type names neither, though the call it hands over is the thread's own item.
    const { id, outputRef } = tool as DrawnTool & { id?: string; outputRef?: { id: string } };

    return chatId === undefined || id === undefined || outputRef === undefined ? null : { chatId, itemId: id, ref: outputRef.id };
}

/*
 * Draws something of an extension with the whole output of a call, asked of the machine the chat is on. An
 * extension never gets half of one: it cannot read half a JSON answer, and nothing it is handed says it is half.
 */
function WithStoredOutput({
    stored,
    loading,
    failed,
    draw
}: {
    stored: StoredOutput;
    loading: ReactNode;
    failed(again: () => void): ReactNode;
    draw(output: string): ReactNode;
}) {
    const { toolOutput } = useChatActions();
    const { chatId, itemId } = stored;
    const [read, setRead] = useState<{ output: string | null } | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let gone = false;

        void orNull('chat.toolOutput', toolOutput?.(chatId, itemId)).then((output) => {
            if (!gone) {
                setRead({ output });
            }
        });

        return () => {
            gone = true;
        };
    }, [toolOutput, chatId, itemId, attempt]);

    if (read === null) {
        return loading;
    }

    if (read.output === null) {
        return failed(() => {
            setRead(null);
            setAttempt(attempt + 1);
        });
    }

    return draw(read.output);
}

/* What an extension draws of a call. */
export function ToolResult({ component, tool, chatId }: ToolProps & { component: Contributions['toolResults'][number]['component'] }) {
    const { t } = useTranslation();
    const stored = storedOutputOf(tool, chatId);
    const draw = (output: string | null): ReactNode => createElement(component, { call: { name: tool.name, input: tool.input, output, state: tool.state } });

    if (stored === null) {
        return draw(tool.output);
    }

    return (
        <WithStoredOutput
            key={stored.ref}
            stored={stored}
            loading={<Spinner />}
            failed={(again) => (
                <div className="flex items-center gap-2 text-text-muted">
                    {t('agent-chat:work.fullOutputFailed')}
                    <Button size="sm" onClick={again}>
                        {t('common:action.retry')}
                    </Button>
                </div>
            )}
            draw={draw}
        />
    );
}

/* What extensions add to a call. Nothing is read while none adds anything, and a call whose output cannot be read gets none. */
export function ToolActions({ tool, chatId }: ToolProps) {
    const contributed = useContributions((state) => state.slotEntries.some((entry) => entry.slots.toolActions !== undefined));
    const stored = contributed ? storedOutputOf(tool, chatId) : null;
    const draw = (output: string | null): ReactNode => (
        <SlotRow
            place="toolActions"
            context={{ chat: { id: chatId ?? '' }, tool: { name: tool.name, input: tool.input, output, state: tool.state } }}
            wrap={(row) => <div className="flex items-center justify-end gap-1">{row}</div>}
        />
    );

    return stored === null ? draw(tool.output) : <WithStoredOutput key={stored.ref} stored={stored} loading={null} failed={() => null} draw={draw} />;
}
