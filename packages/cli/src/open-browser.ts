import { spawn } from 'node:child_process';

/** Opens a URL in the default browser */
export function openInBrowser(url: string): void {
  const [command, args] = process.platform === 'win32'
    ? ['explorer.exe', [url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(command, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // No browser to open
  }
}
