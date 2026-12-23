/* oxlint-disable react/only-export-components -- gone once `Icon` takes a name. */
import type { BannerProps } from '@ruimte/extension/ui';
import { forwardRef, type ReactNode, type SVGProps } from 'react';

type Glyph = BannerProps['icon'];
type GlyphProps = SVGProps<SVGSVGElement> & { size?: string | number; absoluteStrokeWidth?: boolean };

// `Banner` and `IconButton` take a component of lucide-react. Two shapes do not earn a copy of that library in the pack.
function glyph(shape: ReactNode): Glyph {
    return forwardRef<SVGSVGElement, GlyphProps>(function SlipwayGlyph({ size = 16, absoluteStrokeWidth: _absoluteStrokeWidth, ...props }, ref) {
        return (
            <svg
                ref={ref}
                width={size}
                height={size}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
                {...props}
            >
                {shape}
            </svg>
        );
    });
}

export const RefreshGlyph = glyph(
    <>
        <path d="M20 11a8 8 0 1 0-2.3 6.3" />
        <path d="M20 4v7h-7" />
    </>
);

export const NoticeGlyph = glyph(
    <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6" />
        <path d="M12 16.5v.01" />
    </>
);

export const RemoveGlyph = glyph(<path d="M6 6l12 12M18 6L6 18" />);
