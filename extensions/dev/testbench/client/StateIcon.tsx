import type { TestState } from '../server/types';
import { FailedIcon, PassedIcon, SkippedIcon, UnknownIcon } from './icons';

const STATES = { passed: PassedIcon, failed: FailedIcon, skipped: SkippedIcon, unknown: UnknownIcon };

export function StateIcon({ state, label }: { state: TestState | null; label: string }) {
    const Glyph = STATES[state ?? 'unknown'];

    return (
        <span className={`testbench-state testbench-state-${state ?? 'unknown'}`} role="img" aria-label={label}>
            <Glyph width={14} height={14} />
        </span>
    );
}
