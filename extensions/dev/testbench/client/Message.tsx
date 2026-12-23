import { Button } from '@ruimte/extension/ui';

export interface MessageProps {
    readonly title: string;
    readonly body: string;
    readonly action?: { readonly title: string; readonly run: () => void };
}

/** What stands in the panel where there is no tree to draw. */
export function Message({ title, body, action }: MessageProps) {
    return (
        <div className="testbench-message">
            <strong>{title}</strong>
            <p>{body}</p>
            {action !== undefined && (
                <Button size="sm" variant="secondary" onClick={action.run}>
                    {action.title}
                </Button>
            )}
        </div>
    );
}
