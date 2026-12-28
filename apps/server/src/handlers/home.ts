import type { Area } from '../area.ts';
import type { Home } from '../home/home.ts';

interface HomeAreaDeps {
    home: Home;
}

/* The pages of Home for the person's own clients. None of these is on a peer's list, and an agent has its tools. */
export function homeArea({ home }: HomeAreaDeps): Area {
    return {
        name: 'home',
        sources: [home],
        handlers: (dispatcher) => {
            dispatcher.register('home.watch', ({ device }, client) => {
                const state = home.watch(client.id, device);

                // A channel that went while this was on its way would leave a watch nobody hears.
                if (client.closed === true) {
                    home.gone(client.id);
                }

                return state;
            });

            dispatcher.register('home.unwatch', (_payload, client) => {
                home.unwatch(client.id);

                return {};
            });

            dispatcher.register('home.take', (payload) => home.take(payload));

            dispatcher.register('home.forget', ({ deviceId }) => {
                home.forget(deviceId);

                return {};
            });

            dispatcher.register('home.start', (payload) => home.start(payload));
            dispatcher.register('home.query', (payload, client) => home.query(client.id, payload));
            dispatcher.register('home.link', (payload, client) => home.link(client.id, payload));
            dispatcher.register('home.choose', (payload, client) => home.choose(client.id, payload));
        }
    };
}
