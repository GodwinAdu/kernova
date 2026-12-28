import type { Metadata } from 'next';
import './globals.css';
import { ConnectionProvider, WhenConnected } from '@/components/connection';
import { Sidebar } from '@/components/sidebar';

export const metadata: Metadata = {
  title: 'Kernova Studio',
  description: 'The dashboard for your running Kernova app',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased">
        <ConnectionProvider>
          <div className="flex min-h-screen">
            <Sidebar />
            <main className="flex-1 ml-60 min-w-0 p-8">
              <div className="max-w-[1400px] mx-auto">
                <WhenConnected>{children}</WhenConnected>
              </div>
            </main>
          </div>
        </ConnectionProvider>
      </body>
    </html>
  );
}
