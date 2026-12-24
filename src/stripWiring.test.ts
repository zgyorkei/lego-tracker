import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.REFRESH-STRIP.429: the refresh strip's Refresh now runs the page's own batch
// refresh (Update All's path: nothing new read from Firestore, writes through the
// SDK), not the local service's full read of the account, which the free read
// quota refuses. App cannot be mounted here, so the source is read, as
// useDesktopWorker.test.ts does for the hook's effect.
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');

describe("the refresh strip runs Update All's path (LT.REFRESH-STRIP.429)", () => {
  it('gives the strip a page refresh that runs handleBatchRefresh, prices only, over the planned sets', () => {
    expect(app).toMatch(/pageRefresh=\{stripRefresh\}/);
    expect(app).toMatch(
      /batchRefreshRef\s*\.current\(\{\s*targets:\s*plannedToRefresh,\s*pricesOnly:\s*true\s*\}\)/
    );
    expect(app).toMatch(/plannedToRefresh\s*=\s*useMemo\(\(\)\s*=>\s*setsToPrice\(activeSets\)/);
  });

  it('leaves the strip to the service only when the page has no planned sets or is in Demo Mode', () => {
    expect(app).toMatch(/isDemoMode\s*\|\|\s*plannedToRefresh\.length\s*===\s*0\s*\?\s*undefined/);
  });

  it('takes the sets and phases from batchRefreshPlan, so Update All and the strip share one rule', () => {
    expect(app).toMatch(/batchRefreshPlan\(\s*targets,\s*pricesOnly\s*\)/);
  });
});
