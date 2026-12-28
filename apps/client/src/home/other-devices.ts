import { formatMoment, useFormatLocale } from '@adecore/ui/format';
import type { HomeDeviceEntry, HomeState } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';

const KINDS = ['desktop', 'web', 'iphone', 'ipad'] as const;

/*
 * The other devices with a Home here, each under a name of its own: the app and the browser on one computer often
 * have the same, so those say what they are, and when their page was written where that is the same too.
 */
export function useOtherDevices(state: HomeState): HomeDeviceEntry[] {
    // Formatted times follow the locale, which the compiler cannot see.
    'use no memo';
    const { t } = useTranslation('home');
    useFormatLocale();

    const kindOf = ({ kind }: HomeDeviceEntry): string | null => {
        const known = KINDS.find((each) => each === kind);

        return known === undefined ? null : t(`device.${known}`);
    };

    return state.devices
        .filter((device) => device.id !== state.deviceId)
        .map((device) => {
            const alike = state.devices.filter((other) => other.id !== device.id && other.name === device.name);

            if (alike.length === 0) {
                return device;
            }

            const written = device.updatedAt !== null && alike.some((other) => other.kind === device.kind) ? formatMoment(device.updatedAt) : null;
            const detail = [kindOf(device), written].filter((part) => part !== null).join(', ');

            return detail === '' ? device : { ...device, name: `${device.name} (${detail})` };
        });
}
