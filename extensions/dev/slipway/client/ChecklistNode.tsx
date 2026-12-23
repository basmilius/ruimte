import { useLocale, useNodeData } from '@ruimte/extension/client';
import { IconButton, Input, ScrollArea } from '@ruimte/extension/ui';
import { useState, type FormEvent } from 'react';
import { STEPS, type Checklist, type Step } from '../shared/checklist';
import { RemoveGlyph } from './icons';
import './slipway.css';

export default function ChecklistNode() {
    const { t } = useLocale();
    const [data, setData] = useNodeData<Checklist>();
    const [label, setLabel] = useState('');
    const total = STEPS.length + data.extra.length;
    const done = data.done.length + data.extra.filter((item) => item.done).length;

    const toggleStep = (step: Step) => setData({ ...data, done: data.done.includes(step) ? data.done.filter((each) => each !== step) : [...data.done, step] });
    const toggleItem = (id: string) => setData({ ...data, extra: data.extra.map((item) => (item.id === id ? { ...item, done: !item.done } : item)) });
    const removeItem = (id: string) => setData({ ...data, extra: data.extra.filter((item) => item.id !== id) });

    const add = (event: FormEvent) => {
        event.preventDefault();

        if (label.trim() === '') {
            return;
        }

        setData({ ...data, extra: [...data.extra, { id: crypto.randomUUID(), label: label.trim(), done: false }] });
        setLabel('');
    };

    return (
        <ScrollArea className="slipway-scroll">
            <div className="slipway-checklist">
                <div className="slipway-row">
                    <strong className="slipway-grow">{data.version === '' ? t('checklist.noVersion') : data.version}</strong>
                    <span className="slipway-hint">{t('checklist.progress', { done, total })}</span>
                </div>
                {STEPS.map((step) => (
                    <label key={step} className="slipway-check">
                        <input type="checkbox" checked={data.done.includes(step)} onChange={() => toggleStep(step)} />
                        {t(`step.${step}`)}
                    </label>
                ))}
                {data.extra.map((item) => (
                    <div key={item.id} className="slipway-row">
                        <label className="slipway-check slipway-grow">
                            <input type="checkbox" checked={item.done} onChange={() => toggleItem(item.id)} />
                            {item.label}
                        </label>
                        <IconButton icon={RemoveGlyph} size="xs" label={t('checklist.remove', { label: item.label })} onClick={() => removeItem(item.id)} />
                    </div>
                ))}
                <form onSubmit={add}>
                    <Input
                        size="sm"
                        value={label}
                        placeholder={t('checklist.add')}
                        aria-label={t('checklist.add')}
                        onChange={(event) => setLabel(event.target.value)}
                    />
                </form>
            </div>
        </ScrollArea>
    );
}
