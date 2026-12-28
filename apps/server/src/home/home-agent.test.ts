import { expect, test } from 'bun:test';
import { HomeAgent } from './home-agent.ts';
import { HomeStore } from './home-store.ts';
import { MAC, PHONE } from './home-test-helpers.ts';

test('a write goes to the device it was asked from, also when another one speaks up before the write is checked', async () => {
    const store = new HomeStore(undefined, () => 0);
    store.meet(MAC);
    store.meet(PHONE);
    const projects = Promise.withResolvers<[]>();
    let asking = MAC.id;

    const agent = new HomeAgent({
        store,
        home: { write: (pages) => store.write(pages) },
        roleOf: () => 'chat',
        visitor: () => null,
        promptDevice: () => asking,
        routineTitle: () => null,
        openProjects: () => projects.promise,
        reachable: () => false,
        now: () => 0
    });

    const writing = agent.write('home', { cards: [{ id: 'news', column: 'first', title: 'News', ui: '<Summary>News</Summary>' }] });
    asking = PHONE.id;
    projects.resolve([]);

    expect((await writing).devices.map(({ id }) => id)).toEqual([MAC.id]);
    expect(store.device(PHONE.id)!.page.cards).toEqual([]);
});
