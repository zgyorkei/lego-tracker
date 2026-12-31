import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// LT.PHONE.SERVICE-LINE-HIDE: "the local service is not running on this PC" is not shown on a phone, and a phone
// does not look for a service it can never have. App cannot be mounted here, so the source is read (as
// stripWiring.test.ts does).
const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const refreshPanel = readFileSync(
  new URL('./components/ServiceRefreshPanel.tsx', import.meta.url),
  'utf8'
);
const teachPanel = readFileSync(
  new URL('./components/TeachSourcePanel.tsx', import.meta.url),
  'utf8'
);

describe('the local service is not looked for, or talked about, on a phone (LT.PHONE.SERVICE-LINE-HIDE)', () => {
  it('asks the device once, never the window width', () => {
    expect(app).toMatch(/const onPhone = useMemo\(\(\) => onPhoneDevice\(\), \[\]\)/);
    expect(app).not.toMatch(/onPhone[^\n]*(innerWidth|matchMedia)/);
  });

  it('keeps the refresh strip and its polling off on a phone', () => {
    expect(app).toMatch(/const refreshServiceOn = [^;]*&& !onPhone;/);
  });

  it('does not poll the lookup service on a phone', () => {
    expect(app).toMatch(/useLocalBrowser\(!isDemoMode && user != null && !onPhone\)/);
  });

  it('hides the strip and the Teach panel on a phone by the device, in the panels themselves', () => {
    for (const source of [refreshPanel, teachPanel]) {
      expect(source).toMatch(/phone = onPhoneDevice\(\)/);
      expect(source).not.toMatch(/innerWidth|matchMedia/);
    }
    expect(refreshPanel).toMatch(/if \(phone \|\| !view\) return null;/);
    expect(teachPanel).toMatch(/if \(phone\) return null;/);
  });
});
