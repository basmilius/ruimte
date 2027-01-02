import type { BrowserInput, LiveStreamFrame } from '@ruimte/contracts';
import type { AddressRefusal, NetworkGate } from './address-gate.ts';

export const ENGINES = ['chrome', 'firefox', 'webkit'] as const;
export type EngineName = (typeof ENGINES)[number];

export interface PageSize {
    width: number;
    height: number;
}

export type MouseButton = 'left' | 'right' | 'middle';

export type PageInput =
    | { kind: 'move'; x: number; y: number }
    /* Pressed and released `count` times in a row, since a browser counts a double click by itself. */
    | { kind: 'click'; x: number; y: number; button: MouseButton; count: number }
    | { kind: 'wheel'; x: number; y: number; deltaY: number }
    | Extract<BrowserInput, { kind: 'key' }>
    | { kind: 'text'; text: string };

export interface CaptureOptions {
    /* The whole page instead of what its size shows. */
    full: boolean;
}

/* What a page does by itself, which no command answers. */
export interface PageEvents {
    /* A line the page or its browser put on the console. */
    console(level: 'error' | 'warning', text: string): void;
    /* A dialog of the page, which the driver answered at once so no step waits on it. */
    dialog(kind: string, text: string): void;
    /* The page stands on another address, whether a step, a script or a link brought it there. */
    moved(url: string): void;
    /* A request the page made by itself did not leave the browser. */
    blocked(url: string, why: AddressRefusal): void;
    /* The page is gone and takes no command any more. */
    gone(why: string): void;
}

/* One page of one browser. It only translates: locators, waiting and limits sit above it, once for every browser. */
export interface PageDriver {
    /* Resolves once the page answers from the new address, before everything on it loaded. Throws a `StepProblem` when it does not, also for an address that gives no page. */
    navigate(url: string): Promise<void>;
    /* The value of a script in the page, a promise waited for. Throws a `ScriptError` for one that threw. */
    evaluate<T>(expression: string): Promise<T>;
    input(input: PageInput): Promise<void>;
    /* A png. */
    capture(options: CaptureOptions): Promise<Uint8Array>;
    /* Pushes frames at most `width` pixels wide until the returned function is called. */
    film(width: number, publish: (frame: LiveStreamFrame) => void): Promise<() => Promise<void>>;
    close(): Promise<void>;
}

/* A running browser, whose pages share its process and nothing else. */
export interface BrowserProcess {
    page(size: PageSize, events: PageEvents): Promise<PageDriver>;
    /* Resolves when the process is gone and its profile with it. */
    close(): Promise<void>;
}

export interface LaunchOptions {
    /* A folder of this browser alone, which goes with it. */
    profile: string;
    network: NetworkGate;
    /* The process ended without being asked to. */
    crashed(): void;
    /* Aborted when the session ends, which a browser that is still starting does not outlive. */
    signal: AbortSignal;
}

export interface BrowserEngine {
    /* Null when this machine has no such browser. */
    launch(options: LaunchOptions): Promise<BrowserProcess | null>;
}

/* What the sessions stand on that a test replaces: the browsers, the name lookup and the disk. */
export interface BrowserRunSeam {
    engines: Readonly<Record<EngineName, BrowserEngine>>;
    resolve(host: string): Promise<string[]>;
    isLocal(address: string): boolean;
    /* Where the picture was put, among those of this home. */
    writeShot(home: string, name: string, image: Uint8Array): Promise<string>;
    /* Ends the browsers and removes the profiles a daemon before this one left. */
    clearLeftovers(folder: string): Promise<void>;
}

/* Why a step did not do what it says, in the code and words the agent reads. */
export class StepProblem extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

/* An address that answered with a download or with nothing, which leaves the page where it was. */
export function noPage(): StepProblem {
    return new StepProblem('no-page', 'That address gives no page but a download or an empty answer, so the page stayed where it was');
}

/* A script of the page or the agent that threw, apart from a page that went away under it. */
export class ScriptError extends Error {}
