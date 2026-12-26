/**
 * The reader's package manager. It's kept in localStorage and set on <html data-pm="…">, which
 * the CSS uses to show that manager's version of each block of commands. An inline script in the
 * page head sets it before the page paints (astro.config.mjs), so there's no flash of npm.
 */
export const PM_STORAGE_KEY = 'kernova-pm';
export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

const isPackageManager = (value: unknown): value is PackageManager =>
  typeof value === 'string' && (PACKAGE_MANAGERS as readonly string[]).includes(value);

export function readPackageManager(): PackageManager {
  try {
    const stored = localStorage.getItem(PM_STORAGE_KEY);
    if (isPackageManager(stored)) return stored;
  } catch {
    // Storage blocked: npm
  }
  return 'npm';
}

export function setPackageManager(value: string, { store = true } = {}) {
  if (!isPackageManager(value)) return;
  document.documentElement.dataset.pm = value;
  if (store) {
    try {
      localStorage.setItem(PM_STORAGE_KEY, value);
    } catch {
      // Storage blocked: the choice lasts for this page
    }
  }
  document.querySelectorAll<HTMLSelectElement>('kernova-pm-select select').forEach(select => {
    select.value = value;
  });
}
