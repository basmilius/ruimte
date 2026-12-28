import type { ComposerHeaderSlotProps } from '@adecore/agents-react';
import { DraftNotice } from '@/chat/DraftNotice';
import { DesignComposerHeader } from '@/design/DesignChats';

export function ComposerHeader(props: ComposerHeaderSlotProps) {
    return (
        <>
            <DesignComposerHeader {...props} />
            {!props.disabled && <DraftNotice endpointId={props.scopeId} chatId={props.chatId} focused={props.focused} />}
        </>
    );
}
