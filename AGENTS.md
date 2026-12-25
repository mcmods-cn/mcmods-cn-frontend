<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Mandatory frontend UI rules

Before editing any component or page, read and follow [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) and the [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines). This applies to all work, including Waves 4–7. Use the shared semantic tokens and owned primitives in `app/_components/ui/`. Verify keyboard, touch, focus clearance, both themes, localization and reduced motion in Chrome. Update the contract and tests alongside any design-system change.
