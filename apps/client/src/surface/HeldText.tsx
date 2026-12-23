import { formatNumber } from '@adecore/ui/format';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { visibleText } from '@/surface/visible-text';

const SHOWN_CHARACTERS = 600;
const SHOWN_LINES = 8;

/* Counted in code points, so a cut never lands inside a character. */
function headOf(text: string): { shown: string; hidden: number } {
    const characters = [...text];
    const lines = text.split('\n').slice(0, SHOWN_LINES).join('\n');
    const shown = [...lines].slice(0, SHOWN_CHARACTERS);

    return { shown: shown.join(''), hidden: characters.length - shown.length };
}

interface HeldMoreProps {
    unit: 'characters' | 'variables';
    count: number;
    whole: boolean;
    onToggle(): void;
}

/* Says how much a card leaves out and shows it, or folds it again. */
export function HeldMore({ unit, count, whole, onToggle }: HeldMoreProps) {
    const { t } = useTranslation('common');

    return (
        <button
            type="button"
            className="font-sans text-xs text-left font-medium whitespace-normal text-text underline"
            aria-expanded={whole}
            onClick={onToggle}
        >
            {whole ? t('held.less') : t(`held.${unit}`, { count, number: formatNumber(count) })}
        </button>
    );
}

/*
 * What a yes covers, wherever that yes is asked, with what would hide a part of it made visible. A long text is cut and says
 * by how much rather than running on under an edge, where its end would be missed.
 */
export function HeldText({ text }: { text: string }) {
    const [whole, setWhole] = useState(false);
    const visible = visibleText(text);
    const { shown, hidden } = headOf(visible);

    if (hidden === 0) {
        return visible;
    }

    return (
        <>
            {whole ? visible : `${shown}…`} <HeldMore unit="characters" count={hidden} whole={whole} onToggle={() => setWhole(!whole)} />
        </>
    );
}
