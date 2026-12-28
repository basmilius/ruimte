'use client';

import { Pill } from '@adecore/ui';
import type { AgentStatus } from '../../app/canvas.tsx';

type Status = AgentStatus | 'error' | 'exited' | 'delegating';

/* The words of `canvas.status.*` in the client, on the tone of the status. */
const STATUS: Record<Status, { readonly label: string; readonly tone: 'accent' | 'needsYou' | 'idle' | 'error' | 'muted' }> = {
    running: { label: 'Running', tone: 'accent' },
    'needs-you': { label: 'Needs you', tone: 'needsYou' },
    idle: { label: 'Idle', tone: 'idle' },
    error: { label: 'Error', tone: 'error' },
    exited: { label: 'Session ended', tone: 'muted' },
    delegating: { label: 'Working in the background', tone: 'accent' }
};

export function StatusPill({ status }: { readonly status: Status }) {
    return <Pill tone={STATUS[status].tone}>{STATUS[status].label}</Pill>;
}
