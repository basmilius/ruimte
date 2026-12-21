import { captureName } from '@ruimte/desktop-bridge';

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/*
 * The name a capture is saved under, the way a Mac names a screenshot. It is a file name and not text
 * on screen, so it keeps one order that sorts and no character a file system refuses. A device's
 * screenshot and recording, and a screenshot or recording of Ruimte itself, share it.
 */
export function captureFileName(title: string, at: Date, extension: 'png' | 'mp4'): string {
    const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
    const time = `${pad(at.getHours())}.${pad(at.getMinutes())}.${pad(at.getSeconds())}`;

    return captureName(title, ` ${day} at ${time}.${extension}`);
}
