/**
 * Where the app finds the Kernova server.
 *
 * In development the phone runs the app from your computer (Metro), so the Kernova server is on
 * that same computer: we take Metro's address and use the Kernova port. A real phone reaches it
 * over Wi-Fi; `kernova dev` listens on every network interface, so no setup is needed.
 */

/** The port `kernova dev` serves agents on */
export const KERNOVA_DEV_PORT = 4555;

export interface ServerUrlInputs {
  /** Address given to <KernovaProvider baseUrl> */
  baseUrl?: string;
  /** EXPO_PUBLIC_KERNOVA_URL */
  envUrl?: string;
  /** Metro's host:port as the app sees it (expo-constants hostUri), e.g. "192.168.1.20:8081" */
  hostUri?: string | null;
  /** Running a development build */
  isDev: boolean;
  /** Kernova server port in development (default 4555) */
  port?: number;
}

export function resolveServerUrl({ baseUrl, envUrl, hostUri, isDev, port = KERNOVA_DEV_PORT }: ServerUrlInputs): string {
  const explicit = baseUrl?.trim() || envUrl?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  if (isDev && hostUri) {
    const host = hostFrom(hostUri);
    if (/\.exp\.direct$|\.ngrok/i.test(host)) {
      throw new Error(
        `Kernova: the app is running through an Expo tunnel (${host}), which can't reach the Kernova ` +
        `server on your computer. Set EXPO_PUBLIC_KERNOVA_URL to an address the phone can reach, ` +
        `or start Expo without --tunnel on the same Wi-Fi.`,
      );
    }
    return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
  }

  throw new Error(
    isDev
      ? "Kernova: couldn't find your computer's address. Pass <KernovaProvider baseUrl=\"http://<your-computer-ip>:4555\">, or set EXPO_PUBLIC_KERNOVA_URL."
      : 'Kernova: set EXPO_PUBLIC_KERNOVA_URL (or <KernovaProvider baseUrl>) to your deployed Kernova server for production builds.',
  );
}

/** "192.168.1.20:8081" → "192.168.1.20"; "[fe80::1]:8081" → "fe80::1"; "exp://host:8081/--/x" → "host" */
function hostFrom(hostUri: string): string {
  const withoutScheme = hostUri.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0];
  const bracketed = withoutScheme.match(/^\[([^\]]+)\]/);
  if (bracketed) return bracketed[1];
  return withoutScheme.replace(/:\d+$/, '');
}
