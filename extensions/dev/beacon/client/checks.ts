import { agents, artifacts, browser, devices, getServer, storage, unwrap, type NodeInfo } from '@ruimte/extension/client';
import type { BeaconServer, Finding } from '../server/index';

export const LAST = 'last';
export const NOTES = 'notes';

/* What the panel and a chat read of the last check. */
export type LastReport = {
    title: string;
    subject: string;
    findings: Finding[];
    summary: string | null;
    artifact: string;
};

/* A key Output takes: lower case letters, digits and dashes, 64 at most. */
export function keyOf(subject: string): string {
    const words = subject
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    return `beacon-${words}`.slice(0, 64);
}

function base64Of(bytes: Uint8Array): string {
    let binary = '';

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary);
}

// The last check this computer keeps, held here too, since a slot asks for it and cannot wait for storage to answer.
let last: LastReport | null = null;

async function readLast(): Promise<void> {
    const stored = await storage.computer.get<LastReport>(LAST);

    last = stored.ok ? (stored.value ?? null) : null;
}

void readLast();
// Another window of this computer may check a page too.
storage.computer.watch(LAST, () => void readLast());

export function lastReport(): LastReport | null {
    return last;
}

export async function notes(): Promise<string[]> {
    const stored = await storage.computer.get<string[]>(NOTES);

    return stored.ok ? (stored.value ?? []) : [];
}

/* The last report as a chat reads it. */
export function reportMessage(report: LastReport): string {
    const findings = report.findings.map((finding) => `- ${finding.severity}: ${finding.text}`);

    return [`Beacon checked ${report.subject} and found ${report.findings.length} things to fix:`, ...findings, '', 'Fix these, the high ones first.'].join(
        '\n'
    );
}

/* Sums up with an agent of the person, and goes without when none answers: the findings stand without a summary. */
async function summaryOf(findings: readonly Finding[]): Promise<string | null> {
    if (findings.length === 0) {
        return null;
    }

    const answer = await agents.run({
        prompt: 'Sum up these findings of a QA check in two lines, for the person who fixes them.',
        context: findings.map((finding) => `${finding.severity}: ${finding.text}`)
    });

    return answer.ok ? answer.value.text : null;
}

const PICTURE = 'screenshot.png';
// Output takes 2 MB per publish, every file together, and the report needs a little of it.
const PICTURE_MAX_BYTES = 1.5 * 1024 * 1024;

/* Publishes the report, with the picture of what was checked beside it when there is one that fits. */
async function keep(title: string, subject: string, state: string[], findings: Finding[], png: Uint8Array | null): Promise<LastReport> {
    const summary = await summaryOf(findings);
    const picture = png !== null && png.byteLength <= PICTURE_MAX_BYTES ? png : null;
    const lines = picture === null ? state : [...state, `Picture: ${PICTURE}`];
    const text = unwrap(await getServer<BeaconServer>().report({ title, subject, state: lines, findings, notes: await notes(), summary }));
    const files =
        picture === null
            ? [{ name: 'report.md', text }]
            : [
                  { name: 'report.md', text },
                  { name: PICTURE, base64: base64Of(picture) }
              ];
    // One artifact per subject, so a second check is a new version of the same report.
    const published = unwrap(await artifacts.publish({ files, title, kind: 'report', key: keyOf(subject) }));
    const report = { title, subject, findings, summary, artifact: published.artifact.id };

    unwrap(await storage.computer.set(LAST, report));
    last = report;
    unwrap(await storage.computer.delete(NOTES));

    return report;
}

export async function checkPage(node: NodeInfo): Promise<LastReport> {
    const { page } = unwrap(await browser.inspect({ node }));

    if (page === null) {
        throw new Error('Open the page in this browser first');
    }

    const findings = unwrap(await getServer<BeaconServer>().findings(page.url));
    const shot = unwrap(await browser.screenshot({ node }));

    return keep(`Beacon: ${page.title || page.url}`, page.url, [`Title: ${page.title}`], findings, shot.png);
}

export async function checkDevice(node: NodeInfo): Promise<LastReport> {
    const state = unwrap(await devices.inspect({ node }));

    if (!state.present || state.state !== 'booted') {
        throw new Error(`${state.device.name} is not running`);
    }

    const findings = unwrap(await getServer<BeaconServer>().deviceFindings());
    const shot = unwrap(await devices.screenshot({ node }));

    return keep(`Beacon: ${state.device.name}`, state.device.name, [`${state.device.platform} ${state.device.runtime}`], findings, shot.png);
}
