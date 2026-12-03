## What changes

<!-- One or two sentences. Link the brief section (docs/BRIEF.md §x) or PROGRESS item. -->

## How it was checked

- [ ] `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test --workspace` (parity gates)
- [ ] `npm run lint`, `npm run typecheck`, `npm test`, `npm run e2e`
- [ ] Screenshots for UI changes

## Checklist

- [ ] Version bumped in `package.json` (user-visible change)
- [ ] Attribution headers on any file ported from slot or slot-mini
- [ ] No ROMs or unlicensed art committed; new bundled assets recorded in `docs/THIRD-PARTY.md` and `licenses/`
- [ ] Golden images unchanged, or changed in their own commit with before/after images below
- [ ] No new network requests except to the configured art host
- [ ] `docs/PROGRESS.md` / `docs/DECISIONS.md` updated if needed
