# Development

## Stack

- Runtime and server: Bun
- Frontend: React 19
- Styling: Tailwind CSS v4 through `bun-plugin-tailwind`
- UI primitives: shadcn-style components in `src/components/ui`
- Tests: `bun test`

There is no Vite or PostCSS pipeline in this repo. Bun serves the frontend through an HTML import in `server/index.ts` and bundles production output through `build.ts`.

## Development Workflow

Install dependencies:

```bash
bun install
```

Run the app locally:

```bash
bun run dev
```

Useful commands:

```bash
bun run test
bun run build
bun run start
bun run start:dist
```

## Architecture

### Runtime loading

- `server/admx-loader.ts` scans `./admx` at startup.
- Each server start rebuilds the in-memory ADMX catalog from the filesystem.
- Available languages come from the discovered ADML subfolders for each template.

### HTTP surface

- `GET /` serves the React app through Bun HTML imports.
- `GET /api/catalog` returns template summaries and available languages.
- `GET /api/templates/:templateId?lang=<code>` returns localized template details.

### Shared logic

- `shared/admx-types.ts` defines the normalized template and policy model.
- `shared/policy-utils.ts` handles search parsing, draft coercion, validation, and export generation.

### Frontend

- `src/App.tsx` owns the three-panel browsing experience and export drawer.
- `src/lib/api.ts` calls the Bun API endpoints.
- `src/index.css` contains the Tailwind v4 import, design tokens, and custom utility classes.

## Tailwind Notes

- Tailwind runs through `bun-plugin-tailwind` configured in [bunfig.toml](./bunfig.toml).
- Theme tokens such as `bg-background`, `text-muted-foreground`, and `border-border` are defined in [src/index.css](./src/index.css) via `@theme inline`.
- Custom classes like `shadow-panel` and `bg-grid` are also defined in `src/index.css`.

## Production Build

`build.ts` uses `Bun.build()` with `target: "bun"` so the server bundle includes Bun's HTML-import manifest for the React frontend.

Build output goes to `dist/`. After building, start the compiled app with:

```bash
bun run start:dist
```

## Testing

Current coverage is intentionally focused on the non-UI logic:

- ADMX/ADML catalog loading
- Localization resolution
- Export bundle generation

Add Bun tests next to the server/shared modules when changing parsing, search, validation, or export behavior.
