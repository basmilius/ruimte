import { lazyDialog } from '@adecore/ui';
import { useCapturePicker } from '@/capture/picker-state';
import type { DialogContribution } from '@/registry/dialogs';

const CapturePicker = lazyDialog(
    () => import('@/capture/CapturePicker'),
    'CapturePicker',
    useCapturePicker,
    (s) => s.open
);

export const CAPTURE_DIALOGS: readonly DialogContribution[] = [{ id: 'capture-picker', surface: 'dialog', component: CapturePicker }];
