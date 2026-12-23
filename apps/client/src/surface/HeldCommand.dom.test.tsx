import { afterEach, beforeEach, expect, test } from 'bun:test';
import { HeldCommand } from '@/surface/HeldCommand';
import { clickOn, mount, type Mounted } from '../../testing/dom';

let page: Mounted;

beforeEach(() => {
    page = mount();
});

afterEach(async () => {
    await page.unmount();
});

function buttons(): (string | null)[] {
    return [...page.host.querySelectorAll('button')].map((button) => button.textContent);
}

test('a command and a variable too long for a card say how much is left out, and show it when asked', async () => {
    const env = { FLAGS: 'x'.repeat(700) };

    await page.render(<HeldCommand held={{ launchId: 'dev', command: `echo ${'\n'.repeat(40)}rm -rf ~`, cwd: '/work/app', env }} />);

    expect(page.host.textContent).not.toContain('rm -rf ~');
    expect(buttons()).toEqual(['Show all (100 more characters)', 'Show all (41 more characters)']);

    await clickOn(page.host.querySelectorAll('button')[1]!);

    expect(page.host.textContent).toContain('rm -rf ~');
    expect(buttons()).toEqual(['Show all (100 more characters)', 'Show less']);
});

test('more variables than fit on a card are counted, and shown when asked', async () => {
    const env = Object.fromEntries(Array.from({ length: 11 }, (_unused, index) => [`KEY_${index}`, 'on']));

    await page.render(<HeldCommand held={{ launchId: 'dev', command: 'bun dev', cwd: '/work/app', env }} />);

    expect(page.host.textContent).toContain('KEY_7');
    expect(page.host.textContent).not.toContain('KEY_8');
    expect(buttons()).toEqual(['Show all (3 more variables)']);

    await clickOn(page.host.querySelector('button'));

    expect(page.host.textContent).toContain('KEY_10');
});
