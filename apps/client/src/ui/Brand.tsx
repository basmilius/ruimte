import clsx from 'clsx';
import { useTheme } from '@/state/theme';
import icon64 from '@/ui/app-icon/app-icon-64.png';
import icon128 from '@/ui/app-icon/app-icon-128.png';
import icon256 from '@/ui/app-icon/app-icon-256.png';
import iconDark64 from '@/ui/app-icon/app-icon-dark-64.png';
import iconDark128 from '@/ui/app-icon/app-icon-dark-128.png';
import iconDark256 from '@/ui/app-icon/app-icon-dark-256.png';
import { WORDMARK_HEIGHT, WORDMARK_PARTS, WORDMARK_VIEW_BOX, WORDMARK_WIDTH } from '@/ui/wordmark';

/* Copies of `assets/AppIcon.export`, so the browser picks the one that is sharp at the size and density it draws. */
const SOURCES = {
    light: { src: icon128, srcSet: `${icon64} 64w, ${icon128} 128w, ${icon256} 256w` },
    dark: { src: iconDark128, srcSet: `${iconDark64} 64w, ${iconDark128} 128w, ${iconDark256} 256w` }
};

interface BrandSymbolProps {
    size: number;
    className?: string;
}

/* The app icon on its own, sized in whole pixels. It is decorative wherever it appears. The word next
   to it, or the label of the pane it sits in, is what a screen reader reads. */
export function BrandSymbol({ size, className }: BrandSymbolProps) {
    const theme = useTheme((s) => s.resolved);

    return <img {...SOURCES[theme]} sizes={`${size}px`} width={size} height={size} alt="" draggable={false} className={clsx('shrink-0', className)} />;
}

interface WordmarkProps {
    width: number;
    className?: string;
}

/* The drawn word Ruimte in the color of the text around it. */
export function Wordmark({ width, className }: WordmarkProps) {
    return (
        <svg
            role="img"
            aria-label="Ruimte"
            viewBox={WORDMARK_VIEW_BOX}
            width={width}
            height={Math.round((width * WORDMARK_HEIGHT) / WORDMARK_WIDTH)}
            fill="currentColor"
            className={clsx('shrink-0', className)}
        >
            {WORDMARK_PARTS.map(({ x, d }) => (
                <path key={d} transform={`translate(${x})`} fillRule="evenodd" d={d} />
            ))}
        </svg>
    );
}

interface BrandProps {
    className?: string;
}

export function Brand({ className }: BrandProps) {
    return (
        <span className={clsx('inline-flex h-6 items-center text-text', className)} data-splash-landing>
            <Wordmark width={68} />
        </span>
    );
}
