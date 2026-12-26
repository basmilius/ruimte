import { Kbd, type KbdProps } from '@adecore/ui';
import { useKeyOf, type RowId } from '@/surface/shortcut-overrides';

interface RowKbdProps extends Omit<KbdProps, 'shortcut' | 'children'> {
    row: RowId;
}

export function RowKbd({ row, ...props }: RowKbdProps) {
    const key = useKeyOf(row);

    return key === undefined ? null : <Kbd shortcut={key} {...props} />;
}
