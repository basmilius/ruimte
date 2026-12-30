import { useChatPreferences } from '@adecore/agents-react/chat';
import { ComposerBox, ComposerInput, type ComposerInputHandle } from '@adecore/agents-react/chat/ui';
import { Icon, Tooltip } from '@adecore/ui';
import { ArrowUp } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { askFirst, questionOf, setQuestion, useQuestion } from './asking';
import { HomeBoxMachine } from './HomeBoxMachine';

/*
 * The prompt box while there is no chat to show the composer of: until the machine made and read one, and for as long
 * as it cannot. So this one only sends.
 */
export function FirstQuestion({ endpointId, disabled, placeholder }: { endpointId: string; disabled: boolean; placeholder: string }) {
    const { t } = useTranslation(['home', 'agent-chat']);
    const sendKey = useChatPreferences((preferences) => preferences.sendKey);
    const { draft: text, sending, failure, wantsFocus } = useQuestion(endpointId);
    const label = t('box.label');
    // The input sets its attributes anew for every other object.
    const aria = useMemo(() => ({ 'aria-label': label }), [label]);
    const input = useRef<ComposerInputHandle | null>(null);
    const blocked = disabled || sending || text.trim() === '';

    useEffect(() => {
        if (wantsFocus) {
            input.current?.setCaret(questionOf(endpointId).draft.length);
            setQuestion(endpointId, { wantsFocus: false });
        }
    }, [wantsFocus, endpointId]);

    const send = (): void => {
        if (!blocked) {
            void askFirst(endpointId);
        }
    };

    const onKeyDown = (event: KeyboardEvent): boolean => {
        const mod = event.metaKey || event.ctrlKey;
        const needsMod = sendKey === 'mod-enter' || (sendKey === 'mod-enter-multiline' && text.includes('\n'));

        if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || (needsMod && !mod)) {
            return false;
        }

        send();

        return true;
    };

    return (
        <ComposerBox
            collapsible
            expanded={text.trim() !== '' || sending || failure !== null}
            className="@container/composer pointer-events-auto shadow-float backdrop-blur-[14px]"
            footer={
                <>
                    <HomeBoxMachine />
                    <span className="min-w-0 grow text-xs text-status-error" role={failure === null ? undefined : 'alert'}>
                        {failure}
                    </span>
                    <Tooltip label={t('agent-chat:composer.send')} name>
                        <button
                            type="button"
                            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-text hover:brightness-90 disabled:opacity-50 disabled:hover:brightness-100"
                            disabled={blocked}
                            onClick={send}
                        >
                            <Icon icon={ArrowUp} size={16} />
                        </button>
                    </Tooltip>
                </>
            }
        >
            <ComposerInput
                ref={input}
                className="composer-input select-text text-sm leading-normal text-text"
                value={text}
                placeholder={placeholder}
                disabled={disabled || sending}
                tabbable
                aria={aria}
                onChange={(draft) => setQuestion(endpointId, { draft })}
                onKeyDown={onKeyDown}
            />
        </ComposerBox>
    );
}
