import { Icon } from '@adecore/ui';
import { AppWindow } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ComputerApp } from '@/computer/actions';
import { PictureCanvas } from '@/computer/PictureCanvas';
import { transportFor } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

/* One ask per app and machine. An app without an icon is asked again later, since the helper may not have run. */
const icons = new Map<string, Promise<string | null>>();

function iconOf(endpointId: string, app: string): Promise<string | null> {
    const key = `${endpointId}\u0000${app}`;
    const known = icons.get(key);

    if (known !== undefined) {
        return known;
    }

    const asked = orNull('computer.icon', transportFor(endpointId)?.request('computer.icon', { app })).then((answer) => {
        if (!answer?.image) {
            icons.delete(key);
        }

        return answer?.image ?? null;
    });
    icons.set(key, asked);

    return asked;
}

/* The icon of an app on that machine, or a plain window while there is none. */
export function AppIcon({ endpointId, app, size }: { endpointId: string; app: ComputerApp | null; size: 16 | 28 }) {
    const answers = useMachineAnswers(endpointId, 'computer.icon');
    // An answer that only did something names the app without its bundle id.
    const asked = app?.bundleId ?? app?.name ?? null;
    const [icon, setIcon] = useState<{ app: string; image: string } | null>(null);

    useEffect(() => {
        if (!answers || asked === null) {
            return;
        }

        let current = true;

        void iconOf(endpointId, asked).then((image) => {
            if (current && image !== null) {
                setIcon({ app: asked, image });
            }
        });

        return () => {
            current = false;
        };
    }, [answers, endpointId, asked]);

    return (
        <span className="grid shrink-0 place-items-center text-text-muted" style={{ width: size, height: size }}>
            {icon !== null && icon.app === asked ? (
                <PictureCanvas image={icon.image} type="image/png" className="size-full" />
            ) : (
                <Icon icon={AppWindow} size={size === 16 ? 14 : 20} />
            )}
        </span>
    );
}
