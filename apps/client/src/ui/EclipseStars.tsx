import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTheme } from '@/state/theme';
import { starsOf, type Star } from '@/ui/eclipse-stars';
import Galaxy from '@/ui/galaxy/Galaxy';

type StarColors = Record<Star['tone'], string>;

const STAR_COLORS: Record<'light' | 'dark', StarColors> = {
    light: { white: '#ffffff', cool: '#ffd9a3', warm: '#a8c8ff' },
    dark: { white: '#ffffff', cool: '#bfe3ff', warm: '#8fb8ff' }
};

function FallbackStars({ density, seed, colors }: { density: number; seed: number; colors: StarColors }) {
    const field = starsOf(Math.round(58 * density), seed);
    return field.map((star, index) => (
        <span
            key={index}
            className="eclipse-star"
            data-glint={star.glint ? '' : undefined}
            style={
                {
                    left: `${star.left}%`,
                    top: `${star.top}%`,
                    width: star.size,
                    height: star.size,
                    background: `color-mix(in srgb, ${colors[star.tone]} ${star.alpha * 100}%, transparent)`,
                    '--eclipse-duration': `${star.duration}s`,
                    '--eclipse-delay': `${star.delay}s`
                } as CSSProperties
            }
        />
    ));
}

export function EclipseStars({ center, density, seed }: { center: number; density: number; seed: number }) {
    const colors = STAR_COLORS[useTheme((state) => state.resolved)];
    const ref = useRef<HTMLDivElement>(null);
    const [height, setHeight] = useState(400);
    const [available, setAvailable] = useState(true);
    const unavailable = () => setAvailable(false);

    useEffect(() => {
        const element = ref.current;
        if (!element) {
            return;
        }
        const resize = (): void => setHeight(Math.max(1, element.clientHeight));
        const bounds = new ResizeObserver(resize);
        bounds.observe(element);
        resize();
        return () => bounds.disconnect();
    }, []);

    return (
        <div ref={ref} className="eclipse-stars">
            {available ? (
                <Galaxy
                    focal={[0.5, 1 - center / height]}
                    density={density}
                    starColors={[colors.white, colors.cool, colors.warm]}
                    onUnavailable={unavailable}
                />
            ) : (
                <FallbackStars density={density} seed={seed} colors={colors} />
            )}
        </div>
    );
}
