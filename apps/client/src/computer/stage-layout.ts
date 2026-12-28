import type { ComputerPicture } from '@ruimte/contracts';

interface StageBox {
    left: number;
    top: number;
    width: number;
    height: number;
}

/* Where the picture goes in a stage: the whole window in the middle, `margin` clear of the edges and never larger than it is on the Mac. */
export function stageBox(room: { width: number; height: number }, picture: Pick<ComputerPicture, 'width' | 'height' | 'scale'>, margin: number): StageBox {
    const points = { width: picture.width / picture.scale, height: picture.height / picture.scale };
    const fit = Math.max(0, Math.min(1, (room.width - margin * 2) / points.width, (room.height - margin * 2) / points.height));
    const width = Math.round(points.width * fit);
    const height = Math.round(points.height * fit);

    return { left: Math.round((room.width - width) / 2), top: Math.round((room.height - height) / 2), width, height };
}
