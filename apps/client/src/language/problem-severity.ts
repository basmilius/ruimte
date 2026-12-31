import type { ProblemCounts } from '@adecore/editor-react';
import { CircleX, Info, TriangleAlert } from 'lucide-react';

export type Severity = keyof ProblemCounts;

export const SEVERITIES: readonly Severity[] = ['error', 'warning', 'info'];
export const SEVERITY_ICONS = { error: CircleX, warning: TriangleAlert, info: Info } as const;
export const SEVERITY_COLORS = { error: 'text-status-error', warning: 'text-status-needs-you', info: 'text-status-running' } as const;
