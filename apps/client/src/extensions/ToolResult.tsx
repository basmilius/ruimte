import { useChatActions } from '@adecore/agents-react/chat';
import { Button, Spinner } from '@adecore/ui';
import { createElement, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { useContributions } from '@/state/extension-registry';
import { orNull } from '@/transport-api/transport';

export interface DrawnTool {
    name: string;
    input: unknown;
    output: string | null;
    state: string;
}

type ResultComponent = ReturnType<typeof useContributions.getState>['toolResults'][number]['component'];

/* What an extension draws of a call. It always gets the whole output: half a JSON answer is one it cannot read, and nothing it is handed says so. */
export function ToolResult({ component, tool, chatId }: { component: ResultComponent; tool: DrawnTool; chatId: string | undefined }) {
    // The host's type names neither, though the call it hands over is the thread's own item.
    const { id, outputRef } = tool as DrawnTool & { id?: string; outputRef?: { id: string } };

    if (chatId !== undefined && id !== undefined && outputRef !== undefined) {
        return <StoredToolResult key={outputRef.id} component={component} tool={tool} chatId={chatId} itemId={id} />;
    }

    return createElement(component, { call: { name: tool.name, input: tool.input, output: tool.output, state: tool.state } });
}

/* The same for a call the thread holds only the beginning of, once the machine the chat is on sent the rest. */
function StoredToolResult({ component, tool, chatId, itemId }: { component: ResultComponent; tool: DrawnTool; chatId: string; itemId: string }) {
    const { t } = useTranslation();
    const { toolOutput } = useChatActions();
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
        return <Spinner />;
    }

    if (read.output === null) {
        const again = (): void => {
            setRead(null);
            setAttempt(attempt + 1);
        };

        return (
            <div className="flex items-center gap-2 text-text-muted">
                {t('agent-chat:work.fullOutputFailed')}
                <Button size="sm" onClick={again}>
                    {t('common:retry')}
                </Button>
            </div>
        );
    }

    return createElement(component, { call: { name: tool.name, input: tool.input, output: read.output, state: tool.state } });
}
