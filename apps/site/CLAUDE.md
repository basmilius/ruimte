# Site and documentation

`apps/site` is the website at `ruimte.app` (Next.js on Cloudflare through OpenNext, prerendered). `/download/<platform>` redirects to the latest release's build, so a release needs no deploy.

- Its scenes are drawn in React: when a feature changes what it looks like, its scene in `src/components/film`, `src/components/home` or `src/components/features` changes with it, and `src/components/app` copies the client's measures.
- The galaxy behind the hero (`src/components/galaxy`) is drawn in WebGL by `packages/galaxy`, which the desktop's About shares. `public/galaxy.webp` stands in where WebGL is missing, and `about-sky.webp` in the client does the same there, so a change to the package's settings or a shader needs both pictures again. It stays in place while the page scrolls and goes black with the scroll, so what stands over it is measured along the whole fade.
- The scenes of the homepage tell one story in one invented project, `acme-web`, and lead with chats; the canvas has one modest scene.
- The iPhone (`src/components/app/iphone.tsx`) has the measures of an iPhone 18 Pro and shows the app as `apps/ios` draws it, so a change to Home there changes it here.
- The homepage lists each CLI with the models its picker shows (`src/components/home/providers.ts`), so a change to a model catalog changes that list.
- A control, a card and a picture take their radius from `--radius-control`, `-button`, `-action`, `-card` and `-picture` in `globals.css`. A scene keeps the app's own radii.
- The documentation lives here at `ruimte.app/docs`, as MDX: `/docs/guide` for people who use Ruimte, `/docs/extensions` for the extension API.
- The guide says what a person sees and does, in the UI's own words, never how Ruimte works inside.
- The extension reference comes from `packages/extension/*.d.ts` (`bun run --cwd apps/site reference`, held by a test), so a change to the API changes its page with it.
- Its figures are scenes drawn with `src/components/app`, and its UI comes from `@adecore/ui`.
- Every text goes through the `unslop` skill, and a code example puts each property of an object on its own line.
- The site has a typography of its own, outside the client's type sizes.
