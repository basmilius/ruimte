import { ToolRefusal } from '@adecore/agents/context';
import type { PageSize } from './page-driver.ts';

const ENGINES = ['chrome', 'firefox', 'webkit'] as const;
export type EngineName = (typeof ENGINES)[number];

export const DEFAULT_SIZE: PageSize = { width: 1280, height: 800 };
const MIN_SIDE = 200;
const MAX_SIDE = 4000;
export const MAX_PAGES_PER_SESSION = 6;

export interface PageName {
    id: string;
    browser: EngineName;
    size: PageSize;
}

const TAKES = `browsers\ttakes ${ENGINES.join(', ')}, each with an optional size such as chrome@390x844`;

function pageName(id: string): PageName {
    const [, name, width, height] = /^([a-z]+)(?:@(\d{1,5})x(\d{1,5}))?$/.exec(id) ?? [];
    const browser = ENGINES.find((engine) => engine === name);
    if (browser === undefined) {
        throw new ToolRefusal('bad-arguments', `browsers: "${id}" is no page an agent browser opens`, [TAKES]);
    }
    if (width === undefined || height === undefined) {
        return { id, browser, size: DEFAULT_SIZE };
    }
    const size = { width: Number(width), height: Number(height) };
    if (Math.min(size.width, size.height) < MIN_SIDE || Math.max(size.width, size.height) > MAX_SIDE) {
        throw new ToolRefusal('bad-arguments', `browsers: ${id} is outside ${MIN_SIDE} to ${MAX_SIDE} pixels a side`, [TAKES]);
    }
    return { id, browser, size };
}

/* The pages of a new session; naming one twice opens it once. */
export function pageNames(browsers: readonly string[] | null): PageName[] {
    const ids = [...new Set(browsers ?? ['chrome'])];
    if (ids.length > MAX_PAGES_PER_SESSION) {
        throw new ToolRefusal('too-many-pages', `A session holds at most ${MAX_PAGES_PER_SESSION} pages, and this names ${ids.length}`);
    }
    return ids.map(pageName);
}
