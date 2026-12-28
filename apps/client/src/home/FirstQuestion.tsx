import { useChatPreferences } from '@adecore/agents-react/chat';
import { ComposerBox, ComposerInput } from '@adecore/agents-react/chat/ui';
import { Icon, Tooltip } from '@adecore/ui';
import { ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ask, useAsking } from './asking';
import { HomeBoxHeader } from './HomeBoxHeader';

/*
 * The prompt box before there is a Home chat. The composer of a chat needs one, so this one only sends:
 * the model, the mode, files and dictation come with the first question.
 */
export function FirstQuestion({ endpointId, disabled, placeholder }: { endpointId: string; disabled: boolean; placeholder: string }) {
    const { t } = useTranslation(['home', 'agent-chat']);
    const sendKey = useChatPreferences((preferences) => preferences.sendKey);
    const sending = useAsking((state) => state.sending);
    const failure = useAsking((state) => state.failure);
    const [text, setText] = useState('');
    const [aria] = useState(() => ({ 'aria-label': t('box.label') }));
    const blocked = disabled || sending || text.trim() === '';

    const send = async (): Promise<void> => {
        if (!blocked && (await ask(endpointId, text.trim()))) {
            setText('');
        }
    };

    const onKeyDown = (event: KeyboardEvent): boolean => {
        const mod = event.metaKey || event.ctrlKey;
        const needsMod = sendKey === 'mod-enter' || (sendKey === 'mod-enter-multiline' && text.includes('\n'));

        if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || (needsMod && !mod)) {
            return false;
        }

        void send();

        return true;
    };

    return (
        <ComposerBox
            className="@container/composer pointer-events-auto shadow-float backdrop-blur-[14px]"
            footer={
                <>
                    <span className="min-w-0 grow text-xs text-status-error" role={failure === null ? undefined : 'alert'}>
                        {failure}
                    </span>
                    <Tooltip label={t('agent-chat:composer.send')} name>
                        <button
                            type="button"
                            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-text hover:brightness-90 disabled:opacity-50 disabled:hover:brightness-100"
                            disabled={blocked}
                            onClick={() => void send()}
                        >
                            <Icon icon={ArrowUp} size={16} />
                        </button>
                    </Tooltip>
                </>
            }
        >
            <HomeBoxHeader />
            <ComposerInput
                className="composer-input select-text text-sm leading-normal text-text"
                value={text}
                placeholder={placeholder}
                disabled={disabled || sending}
                tabbable
                aria={aria}
                onChange={setText}
                onKeyDown={onKeyDown}
            />
        </ComposerBox>
    );
}
