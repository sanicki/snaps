import { ensureFixture } from '../scripts/make-fixture.mjs';

/** Builds the fake-camera video once (it's gitignored). */
export default function globalSetup(): void {
  ensureFixture();
}
