import type { CaptureControlsState, CaptureFilesBridge, CaptureHold, CaptureHoldAnswer, DesktopBridge } from '@ruimte/desktop-bridge';
import type { CaptureOutput, CaptureServices, CaptureSources } from '@/capture/ports';
import type {
    CaptureAim,
    CaptureProblem,
    CaptureRecorder,
    CaptureWarning,
    FinishedCapture,
    RecordingSettings,
    RecordingState,
    SavedCapture,
    SourceOpener
} from '@/capture/types';

/*
 * A recorder, sources and output that only remember what they were asked, so the controls are tested
 * without a stream, a worker or the shell. A test moves the recording itself (`begin`, `finish`).
 */
export class FakeRecorder implements CaptureRecorder {
    starts: { aim: CaptureAim; label: string; open: SourceOpener; settings: RecordingSettings }[] = [];
    retries = 0;
    discarded = 0;

    /* What the next stop or retry gives: a saved file, or null with the recording left unsaved. */
    nextSave: SavedCapture | null = { path: '/Users/person/Downloads/Main 2026-12-17 at 14.03.22.mp4', copied: true };

    startError: Error | null = null;
    private state: RecordingState | null = null;
    private readonly listeners = new Set<() => void>();
    private readonly finished = new Set<(finished: FinishedCapture) => void>();

    async start(aim: CaptureAim, label: string, open: SourceOpener, settings: RecordingSettings): Promise<void> {
        this.starts.push({ aim, label, open, settings });

        if (this.startError !== null) {
            throw this.startError;
        }

        this.set({ phase: 'starting', aim, label, startedAt: null, size: null, fps: settings.fps, repeatedFrames: 0, problem: null });
    }

    /* The first usable frame came. */
    begin(startedAt: number): void {
        if (this.state !== null) {
            this.set({ ...this.state, phase: 'recording', startedAt });
        }
    }

    warn(warning: CaptureWarning): void {
        if (this.state !== null) {
            this.set({ ...this.state, warning });
        }
    }

    async stop(): Promise<SavedCapture | null> {
        return this.save();
    }

    async retrySave(): Promise<SavedCapture | null> {
        this.retries += 1;

        return this.save();
    }

    discard(): void {
        this.discarded += 1;
        this.set(null);
    }

    current(): RecordingState | null {
        return this.state;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }

    onFinished(listener: (finished: FinishedCapture) => void): () => void {
        this.finished.add(listener);

        return () => {
            this.finished.delete(listener);
        };
    }

    /* A recording that ended on its own, such as its node closing, and was saved, or lost with `saved` null. */
    endOnItsOwn(saved: SavedCapture | null, problem: CaptureProblem | null): void {
        const label = this.state?.label ?? '';
        this.set(null);
        this.emit({ label, saved, problem, repeatedFrames: 0 });
    }

    private emit(finished: FinishedCapture): void {
        for (const listener of this.finished) {
            listener(finished);
        }
    }

    private async save(): Promise<SavedCapture | null> {
        if (this.state === null) {
            return null;
        }

        this.set({ ...this.state, phase: 'saving' });
        const saved = this.nextSave;

        if (saved === null) {
            this.set({ ...this.state, phase: 'unsaved', problem: 'Downloads is full.' });

            return null;
        }

        const label = this.state.label;
        this.set(null);
        this.emit({ label, saved, problem: null, repeatedFrames: 0 });

        return saved;
    }

    private set(state: RecordingState | null): void {
        this.state = state;

        for (const listener of this.listeners) {
            listener();
        }
    }
}

export interface FakeCapture {
    services: CaptureServices;
    recorder: FakeRecorder;

    /* The aim under a point; the test sets it. */
    under: (x: number, y: number) => CaptureAim;

    rects: Map<string, DOMRect>;
    screenshots: { aim: CaptureAim; label: string; copy: boolean }[];
    screenshotSaved: SavedCapture;
}

function aimKey(aim: CaptureAim): string {
    return aim.kind === 'window' ? 'window' : aim.kind === 'view' ? `view:${aim.viewId}` : `node:${aim.viewId}:${aim.nodeId}`;
}

export function fakeCapture(): FakeCapture {
    const recorder = new FakeRecorder();

    const fake: FakeCapture = {
        services: null as unknown as CaptureServices,
        recorder,
        under: () => ({ kind: 'window' }),
        rects: new Map([['window', new DOMRect(0, 0, 1280, 800)]]),
        screenshots: [],
        screenshotSaved: { path: '/Users/person/Downloads/Ruimte 2026-12-17 at 14.03.22.png', copied: true }
    };

    let lastAim: CaptureAim = { kind: 'window' };

    const sources: CaptureSources = {
        openerFor: () => async () => {
            throw new Error('No source in this test.');
        },
        screenshotOf: async (aim) => {
            lastAim = aim;

            return new Uint8Array([137, 80, 78, 71]);
        },
        labelOf: (aim) => (aim.kind === 'window' ? 'Ruimte' : aim.kind === 'view' ? `View ${aim.viewId}` : `Node ${aim.nodeId}`),
        aimAtPoint: (x, y) => fake.under(x, y),
        aimRect: (aim) => fake.rects.get(aimKey(aim)) ?? null
    };

    const output: CaptureOutput = {
        saveScreenshot: async (_png, label, copy) => {
            fake.screenshots.push({ aim: lastAim, label, copy });

            return { ...fake.screenshotSaved, copied: fake.screenshotSaved.copied && copy };
        }
    };

    fake.services = { recorder, sources, output };

    return fake;
}

export interface FakeCaptureShell {
    bridge: Partial<DesktopBridge>;
    controls: (CaptureControlsState | null)[];
    revealed: string[];
    holds: (CaptureHold | null)[];
    answerHold(answer: CaptureHoldAnswer): void;
    stop(): void;
}

/* The shell's side: what it was asked to show and reveal, and its floating stop button. */
export function fakeCaptureShell(platform: DesktopBridge['platform'] = 'darwin'): FakeCaptureShell {
    const stops = new Set<() => void>();
    const answers = new Set<(answer: CaptureHoldAnswer) => void>();

    const shell: FakeCaptureShell = {
        bridge: {},
        controls: [],
        revealed: [],
        holds: [],
        answerHold: (answer) => {
            for (const listener of answers) {
                listener(answer);
            }
        },
        stop: () => {
            for (const listener of stops) {
                listener();
            }
        }
    };

    const files: CaptureFilesBridge = {
        begin: async () => 'write-1',
        write: async () => undefined,
        end: async () => '/Users/person/Downloads/clip.mp4',
        abort: async () => undefined,
        reveal: async (path) => {
            shell.revealed.push(path);

            return true;
        },
        folder: async () => ({ path: '/Users/person/Downloads', chosen: false }),
        chooseFolder: async () => ({ path: '/Users/person/Clips', chosen: true }),
        resetFolder: async () => ({ path: '/Users/person/Downloads', chosen: false })
    };

    shell.bridge = {
        platform,
        captureWindow: async () => new Uint8Array([137, 80, 78, 71]),
        armCapture: async () => ({ route: 'display-media', id: 1, expiresInMs: 10_000 }),
        endCapture: () => undefined,
        captureFiles: files,
        setCaptureHold: (hold) => void shell.holds.push(hold),
        onCaptureHoldAnswer: (listener) => {
            answers.add(listener);

            return () => {
                answers.delete(listener);
            };
        },
        showCaptureControls: (state) => void shell.controls.push(state),
        onCaptureControlsStop: (listener) => {
            stops.add(listener);

            return () => {
                stops.delete(listener);
            };
        }
    };

    return shell;
}
