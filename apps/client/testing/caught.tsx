import { Component, type ReactNode } from 'react';

/* Keeps what a child threw, as the boundary of a surface would show it. */
export class Caught extends Component<{ caught: string[]; children?: ReactNode }, { failed: boolean }> {
    override state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    override componentDidCatch(error: unknown) {
        this.props.caught.push(error instanceof Error ? error.message : String(error));
    }

    override render() {
        return this.state.failed ? null : this.props.children;
    }
}
