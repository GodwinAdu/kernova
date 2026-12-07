/**
 * kernova login
 *
 * Authenticates with Kernova Cloud by opening the browser
 * for API key creation, or accepting a key directly.
 *
 * Usage:
 *   kernova login                  # Opens browser to create key
 *   kernova login --key kn_live_xxxxx   # Use existing key
 *   kernova logout                 # Remove saved credentials
 *
 * The key is checked with Cloud before it's saved. In CI, set KERNOVA_CLOUD_TOKEN instead.
 */

import { existsSync, unlinkSync } from 'node:fs';
import { printBanner, success, info, error, warn } from '../ui.js';
import { cloudRequest, CloudError, credentialsFile, DEFAULT_CLOUD_URL, saveCredentials } from '../cloud.js';

export { getCredentials } from '../cloud.js';

const CLOUD_URL = (process.env.KERNOVA_CLOUD_URL || DEFAULT_CLOUD_URL).replace(/\/+$/, '');

/**
 * Saves the key once Cloud knows it, saying who it is. A refused key isn't saved; when Cloud can't
 * be asked (offline, or a Cloud without the API), it's saved with a warning.
 */
async function checkAndSave(key: string): Promise<boolean> {
  try {
    const me = await cloudRequest<{ user: { email: string }; key: { scope: string } | null; workspaces: Array<{ name: string }> }>(
      { apiKey: key, cloudUrl: CLOUD_URL }, '/me',
    );
    saveCredentials({ apiKey: key, cloudUrl: CLOUD_URL, createdAt: new Date().toISOString() });
    success(`Logged in to Kernova Cloud as ${me.user.email}`);
    if (me.key) console.log(`    Scope: ${me.key.scope}, in ${me.workspaces.length === 1 ? me.workspaces[0].name : 'all your workspaces'}`);
    return true;
  } catch (err) {
    if (err instanceof CloudError && err.status === 401) {
      error("Kernova Cloud refused that key: it's wrong, deleted or expired. Create one in Settings and try again.");
      return false;
    }
    saveCredentials({ apiKey: key, cloudUrl: CLOUD_URL, createdAt: new Date().toISOString() });
    success('Saved the key');
    warn(`Couldn't check it with Kernova Cloud: ${(err as Error).message}`);
    return true;
  }
}

export async function handleLogin(args: string[]): Promise<void> {
  printBanner();

  // Check for --key flag (direct key input)
  const keyIdx = args.indexOf('--key');
  if (keyIdx !== -1 && args[keyIdx + 1]) {
    const key = args[keyIdx + 1];

    if (!key.startsWith('kn_live_') && !key.startsWith('kn_test_')) {
      error('Invalid API key format. Keys start with "kn_live_" or "kn_test_".');
      process.exit(1);
    }

    if (!(await checkAndSave(key))) process.exit(1);
    console.log(`    Key: ${key.slice(0, 16)}...`);
    console.log(`    Cloud: ${CLOUD_URL}`);
    console.log('');
    return;
  }

  // Interactive: open browser
  info('To deploy to Kernova Cloud, you need an API key.');
  console.log('');
  console.log(`  1. Open: ${CLOUD_URL}/dashboard/settings`);
  console.log('  2. Create a new API key');
  console.log('  3. Run: kernova login --key YOUR_KEY');
  console.log('');

  // Try to open browser
  try {
    const { exec } = await import('node:child_process');
    const url = `${CLOUD_URL}/dashboard/settings`;

    if (process.platform === 'win32') {
      exec(`start ${url}`);
    } else if (process.platform === 'darwin') {
      exec(`open ${url}`);
    } else {
      exec(`xdg-open ${url}`);
    }
    info('Browser opened. Create an API key and paste it below.');
  } catch {
    // Browser open failed — just show instructions
  }

  // Wait for user to paste key (simple stdin read)
  console.log('');
  process.stdout.write('  Paste your API key: ');

  const key = await readLine();

  if (!key || (!key.startsWith('kn_live_') && !key.startsWith('kn_test_'))) {
    error('Invalid API key. Run "kernova login --key YOUR_KEY" with a valid key.');
    process.exit(1);
  }

  console.log('');
  if (!(await checkAndSave(key.trim()))) process.exit(1);
  console.log('');
  info('You can now run "kernova deploy" to deploy your project.');
  console.log('');
}

export async function handleLogout(_args: string[]): Promise<void> {
  printBanner();

  if (existsSync(credentialsFile())) {
    unlinkSync(credentialsFile());
    success('Logged out. Credentials removed.');
  } else {
    info('Not logged in.');
  }
}

function readLine(): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.resume();
    process.stdin.on('data', (chunk) => {
      data += chunk;
      if (data.includes('\n')) {
        process.stdin.pause();
        resolve(data.trim());
      }
    });
  });
}
