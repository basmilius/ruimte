import { DisplayImage } from '@adecore/agents-react/images';
import { Icon } from '@adecore/ui';
import type { ProjectIcon } from '@ruimte/contracts';
import clsx from 'clsx';
import { MessagesSquare } from 'lucide-react';
import { projectIconAppearance } from '@/clients/project/icon-appearance';
import { INVERTED_IMAGE, useBlackImage } from '@/project/use-black-image';
import { useEndpoints } from '@/state/endpoints';
import { useTheme } from '@/state/theme';
import { projectIconGlyphOf } from '@/surface/project-icons';
import { useMachineUrl } from '@/transport/machine-url';

interface ProjectGlyphProps {
    projectId: string;
    /* The machine the project is on; without one the glyph asks the machine being worked on. */
    endpointId?: string;
    icon: ProjectIcon;
    color: string;
    size?: number;
    className?: string;
    /* The machine's Chats project, which is no folder and wears a mark of its own whatever its icon says. */
    scratch?: boolean;

    /* Every mark in the project's color alone, so it can stand for the project where that color does, as in a legend. */
    mono?: boolean;
}

export function ProjectGlyph({ projectId, endpointId, icon, color, size = 16, className, scratch = false, mono = false }: ProjectGlyphProps) {
    const theme = useTheme((s) => s.resolved);
    const box = { width: size, height: size };
    const image = useMachineUrl(icon.kind === 'image' && !scratch ? { kind: 'projectIcon', projectId, theme, version: icon.version } : null, endpointId);
    const picked = icon.kind === 'lucide' ? projectIconGlyphOf(icon.value) : null;
    const activeEndpointId = useEndpoints((s) => s.activeId);
    const machineId = endpointId ?? activeEndpointId;
    const judged = icon.kind === 'image' && !scratch && theme === 'dark' ? JSON.stringify([machineId, projectId, icon.version]) : null;
    const black = useBlackImage(machineId, judged, (transport) => projectIconAppearance(transport, { projectId, icon }, theme));

    if (scratch) {
        return (
            <span
                aria-hidden
                className={clsx('flex shrink-0 items-center justify-center', !mono && 'text-text-muted', className)}
                style={mono ? { ...box, color } : box}
            >
                <Icon icon={picked ?? MessagesSquare} size={size >= 32 ? 20 : size >= 20 ? 14 : 12} />
            </span>
        );
    }

    if (picked) {
        return (
            <span className={clsx('flex shrink-0', className)} style={{ color }}>
                <Icon icon={picked} size={size} />
            </span>
        );
    }
    if (icon.kind === 'image') {
        // The box holds its place while the bytes are on their way, so the name beside it does not jump.
        if (image.url === null) {
            return <span aria-hidden className={clsx('shrink-0', className)} style={box} />;
        }
        if (mono) {
            // The logo's shape as a mask, filled with the color; a logo without transparency fills its whole box.
            const mask = { maskImage: `url("${image.url}")`, maskSize: 'contain', maskRepeat: 'no-repeat', maskPosition: 'center' };
            return <span aria-hidden className={clsx('shrink-0', className)} style={{ ...box, ...mask, backgroundColor: color }} />;
        }
        return (
            <DisplayImage
                src={image.url}
                alt=""
                width={size}
                height={size}
                className={clsx('shrink-0 object-contain', className)}
                style={{ ...box, ...(black ? INVERTED_IMAGE : {}) }}
            />
        );
    }
    // The letter takes the project's own color on a tint of it, so nothing has to guess what reads
    // on an arbitrary hex. Never under 12 pixels, which a 16 pixel box still holds.
    return (
        <span
            aria-hidden
            className={clsx('flex shrink-0 items-center justify-center leading-none font-semibold', className)}
            style={{
                ...box,
                // As round at every size, from a row of a list to the start screen.
                borderRadius: Math.round(size * 0.22),
                ...(mono ? {} : { background: `color-mix(in oklab, ${color} 20%, transparent)` }),
                color,
                fontSize: Math.max(12, Math.round(size * 0.68))
            }}
        >
            {icon.kind === 'initial' ? icon.value : '?'}
        </span>
    );
}
