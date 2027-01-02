import { Icon } from '@ruimte/extension/ui';
import type { TestState } from '../server/types';

const STATES = { passed: 'check', failed: 'x', skipped: 'minus', unknown: 'dot' };

export function StateIcon({ state, label }: { state: TestState | null; label: string }) {
    return (
        <span className={`testbench-state testbench-state-${state ?? 'unknown'}`} role="img" aria-label={label}>
            <Icon icon={STATES[state ?? 'unknown']} size={14} />
        </span>
    );
}
