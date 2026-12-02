# Snaps

Glare-free multi-angle photo scanning PWA. The full specification and milestone plan is in `SPEC.md`. Read it before starting any work.

## Working rules
- Follow the milestones in `SPEC.md` in order and meet each milestone's "done" condition before moving on.
- Record judgment calls in `DECISIONS.md` and manual device checks in `TESTING.md`.
- Commit at the end of each milestone with a descriptive message.
- Keep all branding in `src/config/brand.ts`.
- Keep OpenCV inside the worker, and release every OpenCV object through the scope helper.
