'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { fetchAbout, fetchConnection, type About, type Connection } from '@/lib/api';
import { usePoll } from '@/lib/use-poll';

interface AppConnection {
  connection: Connection;
  about: About | null;
}

const ConnectionContext = createContext<AppConnection>({ connection: { status: 'connecting' }, about: null });
export const useConnection = () => useContext(ConnectionContext);

/** Follows the running app: found when it starts, and again after a restart */
export function ConnectionProvider({ children }: { children: ReactNode }) {
  const { data } = usePoll(async (): Promise<AppConnection> => {
    const connection = await fetchConnection();
    return { connection, about: connection.status === 'ready' ? await fetchAbout().catch(() => null) : null };
  }, 4000);
  // A dev server restarts in a moment when a file is saved: don't blank the page for that
  const [shown, setShown] = useState<AppConnection>({ connection: { status: 'connecting' }, about: null });
  useEffect(() => {
    if (!data) return;
    const brief = shown.connection.status === 'ready' && data.connection.status === 'offline';
    const timer = setTimeout(() => setShown(data), brief ? 6000 : 0);
    return () => clearTimeout(timer);
  }, [data, shown.connection.status]);
  return <ConnectionContext.Provider value={shown}>{children}</ConnectionContext.Provider>;
}

/** The page, once an app is connected; until then, how to connect one */
export function WhenConnected({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  if (connection.status === 'ready') return children;
  if (connection.status === 'connecting') return <p className="py-24 text-center text-sm text-zinc-500">Looking for your app…</p>;
  const app = connection.name ?? 'The app';

  return (
    <div className="mx-auto max-w-xl py-16">
      {connection.status === 'offline' && (
        <Help title="Start your app" note="Studio connects by itself as soon as it runs.">
          <p>No Kernova app is answering{connection.url ? <> at <Code>{connection.url}</Code></> : ' on this computer'}. In your app&apos;s folder, run:</p>
          <Command>kernova dev</Command>
          <p>Running it on another port or machine? Start Studio with <Code>kernova studio --gateway http://host:port</Code>.</p>
        </Help>
      )}
      {connection.status === 'token' && (
        <Help title={`${app} needs its key`} note="Then restart the app and Studio.">
          {connection.message && <p>It said: “{connection.message}”</p>}
          <p>Set the app&apos;s key in its <Code>.env.local</Code>, and run Studio in the same folder:</p>
          <Command>KERNOVA_API_KEY=a-long-random-text</Command>
          <p>For an app elsewhere, pass its key: <Code>kernova studio --gateway &lt;url&gt; --token &lt;key&gt;</Code>.</p>
        </Help>
      )}
      {connection.status === 'old' && (
        <Help title={`Update ${app}`} note="Then start it again: Studio connects by itself.">
          <p>It runs a version of Kernova from before Studio could read apps. In its folder, run:</p>
          <Command>npm install @kernova/core@latest @kernova/framework@latest</Command>
        </Help>
      )}
      {connection.status === 'closed' && (
        <Help title="Studio was stopped" note="This page comes back when it runs again.">
          <p>In your app&apos;s folder, run:</p>
          <Command>kernova studio</Command>
        </Help>
      )}
    </div>
  );
}

function Help({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="glass-card space-y-4 rounded-xl p-8 text-sm leading-relaxed text-zinc-400">
      <h1 className="text-xl font-semibold text-white">{title}</h1>
      {children}
      <p className="text-xs text-zinc-500">{note}</p>
    </div>
  );
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-200">{children}</code>
);

const Command = ({ children }: { children: ReactNode }) => (
  <pre className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-3 font-mono text-sm text-kernova-300">{children}</pre>
);
