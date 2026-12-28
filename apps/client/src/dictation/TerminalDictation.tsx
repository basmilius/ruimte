import { Button, ErrorBoundary, ScrollArea, TextArea } from '@adecore/ui';
import { useEffect, useId, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { observeSpeech, registerDictationTarget, useDictation } from './controller';
import { terminalDictationText } from './terminal';
import { registerTerminalDictationTarget } from './terminal-targets';

/* The words of a dictation behind the draft a person did not paste yet. */
function addedToDraft(draft: string | null, words: string): string {
    const kept = draft?.trimEnd() ?? '';

    return kept === '' ? words : `${kept} ${words.trimStart()}`;
}

function TerminalControl({
    terminalId,
    targetRef,
    paste,
    disabled
}: {
    terminalId: string;
    targetRef: RefObject<HTMLElement | null>;
    paste(text: string): void;
    disabled: boolean;
}) {
    const { t } = useTranslation('voice');
    const endpointId = useEndpointId();
    const id = useId();
    const [draft, setDraft] = useState<string | null>(null);
    const text = useDictation((state) => (state.targetId === id && state.phase !== 'error' ? state.text : ''));
    const error = useDictation((state) => (state.targetId === id ? state.error : null));
    const running = useDictation((state) => state.targetId === id && state.phase !== 'error');
    // Unregistering cancels, and recognition needs no socket, so a run stays registered through a dropped one.
    const registered = running || !disabled;
    useEffect(observeSpeech, []);
    useEffect(() => {
        const element = targetRef.current;
        if (!element || !registered) {
            return;
        }
        const target = {
            id,
            element,
            capture: () => ({ insert: (text: string) => setDraft((current) => addedToDraft(current, terminalDictationText(text))) })
        };
        const unregister = registerDictationTarget(target);
        const unregisterTerminal = registerTerminalDictationTarget(endpointKey(endpointId, terminalId), target);
        return () => {
            unregisterTerminal();
            unregister();
        };
    }, [id, endpointId, terminalId, targetRef, registered]);
    return (
        <div className="relative shrink-0 bg-term-bg" onPointerDown={(event) => event.stopPropagation()}>
            {text && (
                <ScrollArea
                    render={<p />}
                    className="max-h-32"
                    viewportClassName="whitespace-pre-wrap break-words p-2 text-sm text-text"
                    aria-label={t('dictation.preview')}
                >
                    {text}
                </ScrollArea>
            )}
            {error && (
                <span role="alert" className="sr-only">
                    {error}
                </span>
            )}
            {draft !== null && (
                <div className="flex flex-col gap-2 border-t border-border p-2">
                    <TextArea
                        resize="vertical"
                        className="w-full"
                        aria-label={t('dictation.terminalDraft')}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => event.stopPropagation()}
                    />
                    <div className="flex items-center gap-2">
                        <Button
                            size="sm"
                            disabled={disabled || !draft.trim()}
                            onClick={() => {
                                paste(terminalDictationText(draft));
                                setDraft(null);
                            }}
                        >
                            {t('dictation.paste')}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setDraft(null)}>
                            {t('dictation.discard')}
                        </Button>
                        <span className="text-xs text-text-muted">{t('dictation.noEnter')}</span>
                    </div>
                </div>
            )}
        </div>
    );
}

export function TerminalDictation(props: Parameters<typeof TerminalControl>[0]) {
    const { t } = useTranslation('voice');
    return (
        <ErrorBoundary label={t('dictation.failed')} className="relative" compact>
            <TerminalControl {...props} />
        </ErrorBoundary>
    );
}
