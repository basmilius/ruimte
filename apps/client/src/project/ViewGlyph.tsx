import { DisplayImage } from '@adecore/agents-react/images';
import { AgentIcon } from '@adecore/agents-react/providers';
import { useChats } from '@adecore/agents-react/state';
import { FileIcon, Icon } from '@adecore/ui';
import type { AgentKind, ProjectIconChoice, ProjectViewKind, ViewImage } from '@ruimte/contracts';
import clsx from 'clsx';
import {
    CircleQuestionMark,
    FileText,
    Frame,
    Globe,
    Heading,
    MessageSquare,
    Minus,
    Package,
    PenTool,
    Smartphone,
    SwatchBook,
    Table,
    Terminal,
    Workflow,
    type LucideIcon
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { viewIconAppearance } from '@/clients/project/icon-appearance';
import { useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { extensionKeyOf, useContributions } from '@/state/extension-registry';
import { useProject } from '@/state/project';
import { nodeProvider } from '@/state/sessions';
import { useTheme } from '@/state/theme';
import { Favicon } from '@/surface/Favicon';
import { projectIconGlyphOf } from '@/surface/project-icons';
import { viewImageResource } from '@/surface/view-image-resource';
import { transportFor } from '@/transport';
import { useMachineAnswers } from '@/transport/features';
import { useMachineUrl } from '@/transport/machine-url';

const VIEW_KIND_GLYPHS: Record<ProjectViewKind, LucideIcon> = {
    canvas: Frame,
    chat: MessageSquare,
    terminal: Terminal,
    browser: Globe,
    device: Smartphone,
    drawing: PenTool,
    diagram: Workflow,
    file: FileText,
    database: Table,
    separator: Minus,
    subheader: Heading,
    artifact: Package,
    design: SwatchBook,
    unknown: CircleQuestionMark
};

interface ViewGlyphProps {
    id: string;
    kind: ProjectViewKind;
    icon?: ProjectIconChoice | null;
    /* The image the view wears over `icon`, which stays for when the image cannot be read. */
    image?: ViewImage | null;
    /* The project and machine the view is in, for a row of a project other than the open one. */
    projectId?: string;
    endpointId?: string;
    /* The CLI a chat or terminal view stores, whose mark it wears instead of its kind's. A chat without one wears its thread's. */
    provider?: AgentKind | null;
    path?: string | null;
    size?: number;
    className?: string;
}

/*
 * The mark of one view, everywhere a view is listed. The chain runs from the most deliberate to the
 * least: an image a person gave it, the symbol a person picked, then what a browser's own page says,
 * then the CLI behind a session, and the kind itself as the floor.
 */
export function ViewGlyph(props: ViewGlyphProps) {
    if (props.image) {
        return <ViewImageGlyph {...props} image={props.image} />;
    }
    return <ViewMarkGlyph {...props} />;
}

function ViewMarkGlyph({ id, kind, icon = null, provider: stored = null, path = null, size = 14, className }: ViewGlyphProps) {
    const endpointId = useEndpointId();
    const provider = useChats((s) => nodeProvider({ id, kind, provider: stored ?? undefined }, s.statusByKey, endpointId));
    const picked = icon?.kind === 'lucide' ? projectIconGlyphOf(icon.value) : null;
    if (picked) {
        return <Icon icon={picked} size={size} className={clsx('shrink-0', className)} />;
    }
    if (kind === 'browser') {
        return <Favicon id={id} size={size} className={className} />;
    }
    // The one place the app steps outside Lucide, the way the files panel and the tabs do.
    if (kind === 'file' && path) {
        return <FileIcon path={path} size={size} className={className} />;
    }
    if (provider && (kind === 'chat' || kind === 'terminal')) {
        return <AgentIcon kind={provider} size={size} className={className} />;
    }
    if (kind === 'unknown') {
        return <ExtensionViewGlyph id={id} size={size} className={className} />;
    }
    return <Icon icon={VIEW_KIND_GLYPHS[kind]} size={size} className={className} />;
}

/*
 * An image in the same box as a Lucide mark, contained so a row never jumps. While the bytes are on their way the box
 * holds its place; bytes that cannot be had or read give the mark the view kept underneath.
 */
function ViewImageGlyph(props: ViewGlyphProps & { image: ViewImage }) {
    const { id, image, size = 14, className } = props;
    const theme = useTheme((s) => s.resolved);
    const workspaceEndpointId = useEndpointId();
    const currentProjectId = useProject((s) => s.current?.projectId ?? null);
    const endpointId = props.endpointId ?? workspaceEndpointId;
    const projectId = props.projectId ?? currentProjectId;
    // A machine from before view images serves none, so a shared view that wears one there keeps its mark.
    const served = useMachineAnswers(endpointId, 'project.setViewImage');
    const resource = projectId === null || !served ? null : viewImageResource(image, { projectId, viewId: id }, theme);
    const shown = useMachineUrl(resource, endpointId);
    const key = resource === null ? null : JSON.stringify([endpointId, resource.projectId, resource.viewId, resource.theme, resource.version]);
    const [broken, setBroken] = useState<string | null>(null);
    const [blackImage, setBlackImage] = useState<string | null>(null);
    // A black drawing made for a light page would vanish on a dark one; only the light variant shown in the dark is judged.
    const judged = theme === 'dark' && resource?.theme === 'light' ? key : null;

    const version = resource?.version ?? null;
    useEffect(() => {
        if (judged === null || projectId === null || version === null) {
            return;
        }
        const transport = transportFor(endpointId);
        if (!transport) {
            return;
        }
        let cancelled = false;
        void viewIconAppearance(transport, { projectId, viewId: id, theme: 'light', version }).then((appearance) => {
            if (!cancelled) {
                setBlackImage(appearance.black ? judged : null);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [judged, endpointId, projectId, id, version]);

    if (resource === null || shown.failure !== null || broken === key) {
        return <ViewMarkGlyph {...props} />;
    }
    const box = { width: size, height: size };
    if (shown.url === null) {
        return <span aria-hidden data-view-image-pending className={clsx('shrink-0', className)} style={box} />;
    }
    return (
        <DisplayImage
            src={shown.url}
            alt=""
            width={size}
            height={size}
            data-view-image={resource.version}
            className={clsx('shrink-0 object-contain', className)}
            style={{ ...box, ...(blackImage !== null && blackImage === judged ? { filter: 'brightness(0) invert(1)' } : {}) }}
            onError={() => setBroken(key)}
        />
    );
}

/* A view of an extension is kept as `unknown`; the icon its `defineView` names is the one it wears. */
function ExtensionViewGlyph({ id, size, className }: { id: string; size: number; className: string | undefined }) {
    const key = useDocument((state) => {
        const view = state.views.find((each) => each.id === id);

        return view?.kind === 'unknown' ? extensionKeyOf(view.raw) : null;
    });
    const icon = useContributions((state) => (key === null ? undefined : state.extensionViews.find((entry) => entry.id === key)?.icon));

    return <Icon icon={icon ?? VIEW_KIND_GLYPHS.unknown} size={size} className={className} />;
}
