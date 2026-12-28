import clsx from 'clsx';
import { useTheme } from '@/state/theme';
import icon64 from '@/ui/app-icon/app-icon-64.png';
import icon128 from '@/ui/app-icon/app-icon-128.png';
import icon256 from '@/ui/app-icon/app-icon-256.png';
import iconDark64 from '@/ui/app-icon/app-icon-dark-64.png';
import iconDark128 from '@/ui/app-icon/app-icon-dark-128.png';
import iconDark256 from '@/ui/app-icon/app-icon-dark-256.png';

/* Copies of `assets/AppIcon.export`, so the browser picks the one that is sharp at the size and density it draws. */
const SOURCES = {
    light: { src: icon128, srcSet: `${icon64} 64w, ${icon128} 128w, ${icon256} 256w` },
    dark: { src: iconDark128, srcSet: `${iconDark64} 64w, ${iconDark128} 128w, ${iconDark256} 256w` }
};

const WORDMARK_WIDTH = 2210;
const WORDMARK_HEIGHT = 488;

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

/* The drawn word Ruimte in the color of the text around it. Its R starts at x 32, so the view box does too. */
export function Wordmark({ width, className }: WordmarkProps) {
    return (
        <svg
            role="img"
            aria-label="Ruimte"
            viewBox={`32 0 ${WORDMARK_WIDTH} ${WORDMARK_HEIGHT}`}
            width={width}
            height={Math.round((width * WORDMARK_HEIGHT) / WORDMARK_WIDTH)}
            fill="currentColor"
            className={clsx('shrink-0', className)}
        >
            <path d="M32 32H48L240 224L32 432V295L103 224L32 153Z" />
            <path d="M82 32H286C495 32 526 270 363 341L480 480H326L196 320H262C381 320 381 128 262 128H178Z" />
            <path
                transform="translate(501)"
                d="M0 144H108V328C108 370 126 391 160 391C200 391 222 365 222 320V144H330V480H226V438Q193 488 118 488C46 488 0 441 0 359Z"
            />
            <path transform="translate(890)" d="M0 144H108V480H0ZM0 0H108V100H0Z" />
            <path
                transform="translate(1057)"
                d="M0 144H104V187Q138 136 208 136Q278 136 308 195Q345 136 425 136C500 136 544 182 544 263V480H436V290Q436 232 385 232C346 232 326 258 326 300V480H218V290Q218 232 167 232C128 232 108 258 108 300V480H0Z"
            />
            <path transform="translate(1631)" d="M0 144H55V63L163 32V144H239V232H163V354Q163 391 199 391H239V480H173Q55 480 55 371V232H0Z" />
            <path
                transform="translate(1894)"
                fillRule="evenodd"
                d="M345 341H107Q114 407 181 407Q224 407 240 377H343Q315 488 177 488C69 488 0 418 0 312C0 211 72 136 175 136C293 136 355 221 345 341ZM107 275H239Q233 216 175 216Q119 216 107 275Z"
            />
        </svg>
    );
}

interface BrandProps {
    className?: string;
}

export function Brand({ className }: BrandProps) {
    return (
        <span className={clsx('inline-flex h-6 items-center text-text', className)}>
            <Wordmark width={68} />
        </span>
    );
}

export function BrandIntro() {
    return (
        <header className="flex flex-col items-center gap-4 py-6 text-center">
            <h1 className="text-text">
                <Wordmark width={236} />
            </h1>
            <p className="text-base text-text-muted">Space for AI Engineering.</p>
        </header>
    );
}
