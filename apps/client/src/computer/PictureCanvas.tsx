import { bytesOfBase64 } from '@ruimte/contracts/base64';
import { useEffect, useRef } from 'react';

/* A picture a machine sent as base64, drawn as it is decoded, so the one before it stays until then. */
export function PictureCanvas({ image, type, className }: { image: string; type: 'image/jpeg' | 'image/png'; className?: string }) {
    const canvas = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        let current = true;

        createImageBitmap(new Blob([bytesOfBase64(image)], { type })).then(
            (bitmap) => {
                const target = canvas.current;

                if (current && target !== null) {
                    target.width = bitmap.width;
                    target.height = bitmap.height;
                    target.getContext('2d')?.drawImage(bitmap, 0, 0);
                }

                bitmap.close();
            },
            (error: unknown) => console.debug('[computer] a picture could not be read', error)
        );

        return () => {
            current = false;
        };
    }, [image, type]);

    return <canvas ref={canvas} className={className} aria-hidden />;
}
