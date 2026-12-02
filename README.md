# Snaps

An open-source Progressive Web App that removes glare from photographed prints by capturing several frames from different angles, aligning them, and blending them. It runs entirely in the browser and deploys to GitHub Pages.

Status: in development. See `SPEC.md` for the plan.

## Local development

Requires Node 22.

```sh
npm install
npm run dev            # dev server at http://localhost:5173/
npm run lint
npm run typecheck
npm test               # unit tests (Vitest)
BASE_PATH=/snaps/ npm run build
npm run check:precache # confirm OpenCV is in the service worker precache
npm run test:e2e       # Playwright against `vite preview`; uses BASE_PATH (default /snaps/)
```

The e2e tests serve the existing `dist/`, so build with the same `BASE_PATH` first.

## Deployment

`.github/workflows/deploy.yml` lints, type-checks, tests and builds on every push and pull request, and deploys `main` to GitHub Pages. The base path comes from `actions/configure-pages`, so project sites (`/<repo>/`) and `<user>.github.io` repos (`/`) both work.

**One-time setup:** in the repository's **Settings > Pages > Source**, choose **GitHub Actions**.

## Branding

The name, description, seed color and icon paths live in `src/config/brand.ts`. The manifest and page title are generated from it. Run `npm run icons` after changing the seed color.

## License

MIT. Third-party components are listed in `THIRD_PARTY_NOTICES.md`.
