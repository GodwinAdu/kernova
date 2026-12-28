# @kernova/studio

Kernova Studio: a dashboard for a running Kernova app (agents, conversations, memory, events, logs, model use, free models, tools).

> This package is **private** and is not published to npm on its own. It is built as a static export and bundled into [`@kernova/cli`](../cli#kernova-studio), so end users open it with `kernova studio`. This README is for contributors working on Studio.

## Development

From the repository root:

```bash
npm install
npm run dev --workspace=@kernova/studio
```

Studio runs at <http://localhost:4200>. In `npm run dev` the browser calls a [gateway](https://docs-app.kernova.site/guides/studio/#customizing-studio) directly, which must allow its origin (`cors`). To see your changes against a framework app instead, build Studio and the CLI, then run `node packages/cli/dist/bin.js studio` in the app's folder: the CLI's server finds the app and forwards the calls.

Pages show only what the app reports. `GET /v1/studio` ([`StudioApi`](../core/src/gateway/studio-api.ts)) lists the features it can fill, and the sidebar hides the rest.

### The app's address

The API client ([`src/lib/api.ts`](src/lib/api.ts)) picks it in this order:

1. `window.__KERNOVA_GATEWAY__`, set by `kernova studio`
2. `NEXT_PUBLIC_KERNOVA_URL` at build time
3. `http://localhost:3000`

## Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Dev server on port 4200 |
| `npm run build` | Static export to `out/` (also copied into `packages/cli/studio` by the CLI build) |
| `npm run start` | Serve the built export through `kernova studio` on port 4200 |

Studio uses `output: 'export'`, so every page must work as a static client-side page: no API routes, server actions, or request-time server rendering.

## Structure

```
src/
├── app/            # One route per dashboard page (agents, events, memory, ...)
├── components/     # Shared UI: connection, sidebar, tables, asking an agent
└── lib/api.ts      # What Studio reads from the app
```

Built with Next.js 16, React 19, and Tailwind CSS 4.

## Contributing

See the [contributing guide](../../CONTRIBUTING.md).
