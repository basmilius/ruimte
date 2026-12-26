export interface RaisedNotification {
    readonly title: string;
    readonly options: NotificationOptions;
    onclick: (() => void) | null;
    closed: boolean;
}

/* A `Notification` the person allowed, and what it raised in order. A class per call, since test files share one process. */
export function fakeNotifications() {
    const raised: RaisedNotification[] = [];

    class FakeNotification implements RaisedNotification {
        static permission = 'granted';
        onclick: (() => void) | null = null;
        closed = false;
        readonly title: string;
        readonly options: NotificationOptions;

        constructor(title: string, options: NotificationOptions) {
            this.title = title;
            this.options = options;
            raised.push(this);
        }

        close(): void {
            this.closed = true;
        }
    }

    return { Notification: FakeNotification, raised };
}
