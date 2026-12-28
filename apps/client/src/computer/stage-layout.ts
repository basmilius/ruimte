import type { ComputerPicture } from '@ruimte/contracts';

/* Room around a whole window, so its corners and its shadow show. */
const MARGIN = 12;
/* A close-up a little under the size the app draws at, which stays readable and shows more of the window. */
const CLOSE_UP = 0.85;

interface StageBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

function along(room: number, length: number, at: number): number {
    return length <= room ? (room - length) / 2 : Math.min(0, Math.max(room - length, room / 2 - at * length));
}

/* Where the picture goes in a stage: the whole window, never larger than it is on the Mac, or the part around the cursor. */
export function stageBox(
    room: { width: number; height: number },
    picture: Pick<ComputerPicture, 'width' | 'height' | 'scale' | 'cursor'>,
    closeUp: boolean
): StageBox {
    const points = { width: picture.width / picture.scale, height: picture.height / picture.scale };
    const fit = closeUp ? CLOSE_UP : Math.max(0, Math.min(1, (room.width - MARGIN * 2) / points.width, (room.height - MARGIN * 2) / points.height));
    const width = Math.round(points.width * fit);
    const height = Math.round(points.height * fit);
    const cursor = picture.cursor ?? { x: 0, y: 0 };

    return { left: Math.round(along(room.width, width, cursor.x)), top: Math.round(along(room.height, height, cursor.y)), width, height };
}
