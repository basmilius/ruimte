import type { ComposerHeaderSlotProps } from '@adecore/agents-react';
import { DraftNotice } from '@/chat/DraftNotice';

export function ComposerHeader(props: ComposerHeaderSlotProps) {
    return props.disabled ? null : <DraftNotice endpointId={props.scopeId} chatId={props.chatId} focused={props.focused} />;
}
