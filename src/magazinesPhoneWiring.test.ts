import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.PHONE.MAGAZINES-EMPTY: a phone never asks BrickBudget's local service (127.0.0.1 is the phone's own address), so its
// list is the synced copy at once, and the view words an empty list for it. The hook and the view cannot be mounted
// here, so the source is read (as phoneServiceWiring.test.ts does).
const hook = readFileSync(new URL('./hooks/useMagazines.ts', import.meta.url), 'utf8');
const view = readFileSync(new URL('./components/MagazinesView.tsx', import.meta.url), 'utf8');

describe('the Magazines list on a phone (LT.PHONE.MAGAZINES-EMPTY)', () => {
  it('asks the device once, never the window width', () => {
    expect(hook).toMatch(/const \[phone\] = useState\(onPhoneDevice\)/);
    expect(hook).not.toMatch(/innerWidth|matchMedia/);
  });

  it('does not ask the local service, and does not poll it, on a phone', () => {
    expect(hook).toMatch(/setCatalog\(phone \? null : await fetchMagazineCatalog\(\)\)/);
    expect(hook).toMatch(/void load\(\);\s*if \(phone\) return;\s*const timer = setInterval/);
  });

  it("still marks the service as asked, so the synced copy's turn comes at once", () => {
    expect(hook).toMatch(/finally \{[^}]*setAsked\(true\)/);
  });

  it('picks the source by the one pure rule', () => {
    expect(hook).toMatch(/pickMagazineSource\(\{/);
    expect(hook).toMatch(/cloudFailed: cloudError !== null/);
  });

  it('words the empty view by its reason, for the device it is on', () => {
    expect(view).toMatch(/phone = onPhoneDevice\(\)/);
    expect(view).toMatch(/emptyMagazinesNote\(\{ source, cloudState: cloud\.state, phone \}\)/);
    expect(view).not.toMatch(/innerWidth|matchMedia/);
  });
});
