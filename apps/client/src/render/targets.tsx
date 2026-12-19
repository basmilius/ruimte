import type { ProjectText } from '@ruimte/contracts';
import { Component, lazy, Suspense, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { accentColor, lineStroke } from '@/canvas-model/accents';
import { DocumentImageContext, type DocumentImageProps } from '@/files/document-image';
import { MarkdownDocument } from '@/files/MarkdownDocument';
import { FOREIGN_SCOPE_ATTRIBUTE, foreignHtmlFragment } from '@/foreign-html';
import type { RenderTarget, SceneBody, SceneNodePart, SceneTarget } from '@/render-port/render-port';
import { ChatThread } from './ChatThread';
import { Failed, FileRead, Pending } from './document';
import { StageImage } from './images';
import { MemberBoundary, Omitted } from './member';
import { fillingSvg } from './scene';
import { failureOf, readStageFile, readStageFileHead, useStageSources, type Failure } from './sources';

/*
 * What each target draws on the stage. A file is drawn as a document: markdown as the files panel reads it, code as a code
 * block and an image as itself, and any other kind of file is unavailable. A component of an extension draws inside a
 * boundary that turns a throw into a failure, and foreign HTML is drawn once it is cleaned. A scene is a canvas: each node
 * a frame with its title where it stands, back to front, and groups under the lines and texts and every other node over
 * them, as on the canvas.
 */

function drawStageImage(props: DocumentImageProps) {
    return <StageImage {...props} />;
}

function drawForeignAsPlaceholder(props: DocumentImageProps) {
    return <StageImage {...props} foreign="placeholder" />;
}

/* A path of another machine is never looked up on this one. */
function drawElsewhereAsPlaceholder(props: DocumentImageProps) {
    return <StageImage {...props} path={null} foreign="placeholder" />;
}

/* A throw of what it holds, or of a lazy import that failed, as a failure the stage reads. */
class StageBoundary extends Component<{ children: ReactNode }, { failure: Failure | null }> {
    override state: { failure: Failure | null } = { failure: null };

    static getDerivedStateFromError(error: unknown) {
        return { failure: { ...failureOf(error), code: 'failed' } };
    }

    override render() {
        return this.state.failure === null ? this.props.children : <Failed failure={this.state.failure} />;
    }
}

/* The file as the machine holds it now, within the project the render began in; with `head`, its beginning alone. */
function FileTarget({ path, head }: { path: string; head: boolean }) {
    const sources = useStageSources();
    const [read] = useState(() => (file: string) => (head ? readStageFileHead(sources, file) : readStageFile(sources, file)));

    return <FileRead path={path} read={read} staged head={head} />;
}

function ComponentTarget({ load, props }: { load: () => Promise<{ default: ComponentType<object> }>; props: object }) {
    const [Loaded] = useState(() => lazy(load));

    return (
        <Suspense fallback={<Pending what="the component" />}>
            <Loaded {...props} />
        </Suspense>
    );
}

/*
 * Foreign HTML, cleaned of scripts, handlers, frames and anything it would fetch, and put in as nodes, so its markup is
 * never parsed again in the page of the client. Its styles hold only inside this element (`scopeForeignCss`).
 */
function HtmlTarget({ html, scope }: { html: string; scope: number }) {
    const holder = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const element = holder.current;

        if (element === null) {
            return;
        }

        const fragment = foreignHtmlFragment(html, element.ownerDocument, scope);

        // What it would have fetched went with its address, and a picture without one counts as broken, here and in the shell.
        for (const image of fragment.querySelectorAll('img:not([src])')) {
            image.replaceWith(image.getAttribute('alt') ?? '');
        }

        element.replaceChildren(fragment);
    }, [html, scope]);

    return <div ref={holder} {...{ [FOREIGN_SCOPE_ATTRIBUTE]: scope }} />;
}

function SceneNodeBody({ body, title, scope }: { body: SceneBody; title: string; scope: number }) {
    if (body.kind === 'picture') {
        // As markup and not as an `<img>`, which loads no font of the page: a drawing would fall back from its hand. Ruimte's
        // own painters wrote it, with every text escaped.
        return <div role="img" aria-label={title} className="h-full" dangerouslySetInnerHTML={{ __html: fillingSvg(body.svg) }} />;
    }

    if (body.kind === 'document') {
        return (
            <div className={body.end === true ? 'flex h-full flex-col justify-end px-3 pb-3' : 'px-3 pb-3'}>
                <TargetBody target={body.target} scope={scope} />
            </div>
        );
    }

    return body.omitted === undefined ? null : <Omitted code={body.omitted} reason={body.reason} />;
}

function SceneNode({ part, scene, scope }: { part: SceneNodePart; scene: SceneTarget; scope: number }) {
    const group = part.kind === 'group';
    const place = {
        left: part.x - scene.x,
        top: part.y - scene.y,
        width: part.w,
        height: part.h,
        ...(part.ground === undefined ? {} : { backgroundColor: part.ground })
    };

    return (
        <div
            data-scene-node={part.id}
            style={place}
            className={
                group
                    ? 'absolute flex flex-col overflow-hidden rounded-lg border border-dashed border-separator'
                    : 'absolute flex flex-col overflow-hidden rounded-lg border border-separator bg-surface-raised'
            }
        >
            <div className="flex h-7 shrink-0 items-center gap-1.5 px-3 text-xs">
                <span className="min-w-0 truncate font-medium">{part.title}</span>
            </div>
            <div className="min-h-0 grow overflow-hidden">
                <MemberBoundary>
                    <SceneNodeBody body={part.body} title={part.title} scope={scope} />
                </MemberBoundary>
            </div>
        </div>
    );
}

function decorationOf(text: ProjectText): string | undefined {
    const lines = [text.underline === true ? 'underline' : null, text.strikethrough === true ? 'line-through' : null].filter((line) => line !== null);

    return lines.length === 0 ? undefined : lines.join(' ');
}

/* A free text as the canvas sets it (`TextElementView`), where it stands in the box. */
function SceneText({ text, scene }: { text: ProjectText; scene: SceneTarget }) {
    return (
        <div
            data-scene-text={text.id}
            className={`absolute rounded-sm px-1 py-0.5 leading-tight ${text.bold === true ? 'font-bold' : 'font-medium'} ${text.italic === true ? 'italic' : ''}`}
            style={{
                left: text.x - scene.x,
                top: text.y - scene.y,
                fontSize: text.size,
                color: accentColor(text.color),
                fontFamily: `var(--font-${text.font ?? 'sans'})`,
                width: text.maxWidth,
                maxWidth: text.maxWidth,
                whiteSpace: text.maxWidth === undefined ? 'pre' : 'pre-wrap',
                overflowWrap: 'anywhere',
                textAlign: text.align ?? 'left',
                textDecorationLine: decorationOf(text)
            }}
        >
            {text.text}
        </div>
    );
}

/*
 * One world unit is one CSS pixel, so the box is as wide as the canvas it shows, whatever the camera. A scene with a
 * `fit` below 1 is drawn the same and shrunk as a whole, in a box of its shrunk size, so the document is no taller.
 */
function SceneTargetBody({ scene, scope }: { scene: SceneTarget; scope: number }) {
    const fit = scene.fit ?? 1;

    if (fit >= 1) {
        return <SceneBox scene={scene} scope={scope} />;
    }

    return (
        <div data-scene-fit={fit} className="overflow-hidden" style={{ width: Math.round(scene.width * fit), height: Math.ceil(scene.height * fit) }}>
            <div style={{ transform: `scale(${fit})`, transformOrigin: '0 0' }}>
                <SceneBox scene={scene} scope={scope} />
            </div>
        </div>
    );
}

function SceneBox({ scene, scope }: { scene: SceneTarget; scope: number }) {
    return (
        <div data-scene="" className="relative overflow-hidden bg-canvas-bg" style={{ width: scene.width, height: scene.height }}>
            {scene.nodes
                .filter((part) => part.kind === 'group')
                .map((part) => (
                    <SceneNode key={part.id} part={part} scene={scene} scope={scope} />
                ))}
            <svg
                className="absolute left-0 top-0"
                width={scene.width}
                height={scene.height}
                viewBox={`${scene.x} ${scene.y} ${scene.width} ${scene.height}`}
                aria-hidden
            >
                {scene.edges.map((edge) => (
                    <path key={edge.id} d={edge.d} fill="none" stroke="var(--edge-line)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                ))}
                {scene.marks.map((mark) => (
                    <g key={mark.id} data-scene-mark={mark.id} stroke={lineStroke(mark.stroke)} strokeWidth={mark.width} fill="none" strokeLinecap="round">
                        <path d={mark.d} strokeDasharray={mark.dash} />
                        {mark.arrows.map((arrow) => (
                            <path key={arrow} d={arrow} strokeLinejoin="round" />
                        ))}
                    </g>
                ))}
            </svg>
            {scene.texts.map((text) => (
                <SceneText key={text.id} text={text} scene={scene} />
            ))}
            {scene.nodes
                .filter((part) => part.kind !== 'group')
                .map((part) => (
                    <SceneNode key={part.id} part={part} scene={scene} scope={scope} />
                ))}
        </div>
    );
}

function TargetBody({ target, scope }: { target: RenderTarget; scope: number }) {
    if (target.kind === 'scene') {
        return <SceneTargetBody scene={target} scope={scope} />;
    }

    if (target.kind === 'file') {
        return <FileTarget path={target.path} head={target.head === true} />;
    }

    if (target.kind === 'html') {
        return <HtmlTarget html={target.html} scope={scope} />;
    }

    if (target.kind === 'markdown') {
        return (
            <DocumentImageContext.Provider value={drawStageImage}>
                <MarkdownDocument path={target.path} text={target.text} />
            </DocumentImageContext.Provider>
        );
    }

    if (target.kind === 'chat') {
        return (
            <DocumentImageContext.Provider value={target.elsewhere ? drawElsewhereAsPlaceholder : drawForeignAsPlaceholder}>
                <ChatThread document={target.document} path={target.path} />
            </DocumentImageContext.Provider>
        );
    }

    return <ComponentTarget load={target.load} props={target.props ?? {}} />;
}

/* What `target` draws; `scope` is the render's own, which keeps the styles of foreign HTML to it. */
export function StagedContent({ target, scope }: { target: RenderTarget; scope: number }) {
    return (
        <StageBoundary>
            <TargetBody target={target} scope={scope} />
        </StageBoundary>
    );
}
