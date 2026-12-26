import type { ExtensionErrorCode } from '@ruimte/contracts';
import { Component, createRef, type ReactNode } from 'react';
import { MemberContext, OMITTED_TEXT, RENDER_OMITTED } from './member-failure';
import { MEMBER_FAILED, RENDER_MEMBER } from './ready';
import type { Failure } from './sources';

/*
 * The boundary of one member of a scene. A member that cannot be drawn, a file of a kind the stage does not draw, one
 * outside the project, gone or too large, or content that fails, is its frame and title with a line that says so, as a
 * drawing with nothing to draw is, so one node never costs the canvas around it. What the extension lacks the permission
 * for, or a stage that ran out of time, still fails the whole render.
 */

export function Omitted({ code, reason }: { code: ExtensionErrorCode; reason?: string | undefined }) {
    return (
        <div {...{ [RENDER_OMITTED]: code }} className="px-3 pb-3 text-xs text-text-muted">
            {reason ?? OMITTED_TEXT[code] ?? 'Could not be drawn'}
        </div>
    );
}

export class MemberBoundary extends Component<{ children: ReactNode }, { failure: Failure | null }> {
    override state: { failure: Failure | null } = { failure: null };

    private readonly omit: (failure: Failure) => void;
    private readonly drawn = createRef<HTMLDivElement>();

    constructor(props: { children: ReactNode }) {
        super(props);
        this.omit = (failure) => this.setState((state) => (state.failure === null ? { failure } : state));
    }

    static getDerivedStateFromError(error: unknown) {
        return { failure: { code: 'failed', message: error instanceof Error ? error.message : String(error) } };
    }

    override componentDidMount() {
        this.drawn.current?.addEventListener(MEMBER_FAILED, () => this.omit({ code: 'failed', message: 'Part of it could not be drawn' }));
    }

    override render() {
        if (this.state.failure !== null) {
            return <Omitted code={this.state.failure.code} />;
        }

        return (
            <MemberContext.Provider value={this.omit}>
                <div ref={this.drawn} {...{ [RENDER_MEMBER]: '' }} className="contents">
                    {this.props.children}
                </div>
            </MemberContext.Provider>
        );
    }
}
