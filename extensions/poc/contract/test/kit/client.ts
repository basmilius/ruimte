import { defineExtensionSettings } from '@ruimte/extension/client';

defineExtensionSettings({
    fields: [
        { key: 'loud', type: 'boolean', default: false, label: 'Loud' },
        { key: 'time', type: 'time', default: '09:00', label: 'Time', scope: 'machine' },
        {
            key: 'color',
            type: 'select',
            default: 'red',
            label: 'Color',
            options: [
                { value: 'red', label: 'Red' },
                { value: 'blue', label: 'Blue' }
            ]
        }
    ]
});
