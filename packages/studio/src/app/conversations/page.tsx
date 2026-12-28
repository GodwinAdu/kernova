'use client';

import { useState } from 'react';
import { fetchConversations, fetchMessages } from '@/lib/api';
import { clock, dateTime } from '@/lib/format';
import { usePoll } from '@/lib/use-poll';
import { PageHeader, Problem } from '@/components/page';

export default function ConversationsPage() {
  const { data: conversations, error } = usePoll(fetchConversations, 5000);
  const [picked, setPicked] = useState<string | null>(null);
  const open = picked ?? conversations?.[0]?.id ?? null;

  return (
    <div className="space-y-6">
      <PageHeader title="Conversations">What people asked your agents, and what they answered.</PageHeader>
      {error && <Problem>{error}</Problem>}
      {conversations && !conversations.length ? (
        <div className="glass-card rounded-xl px-4 py-12 text-center text-sm text-zinc-500">No conversations yet. They appear here as people chat with your app.</div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[20rem_1fr]">
          <ul className="glass-card max-h-[75vh] divide-y divide-zinc-800/60 overflow-y-auto rounded-xl">
            {conversations?.map(c => (
              <li key={c.id}>
                <button onClick={() => setPicked(c.id)} aria-current={c.id === open} className={`w-full px-4 py-3 text-left ${c.id === open ? 'bg-kernova-600/15' : 'hover:bg-zinc-800/40'}`}>
                  <span className="block truncate text-sm text-zinc-200">{c.title || 'Untitled'}</span>
                  <span className="mt-0.5 block text-xs text-zinc-500">{dateTime(c.updatedAt)}{c.ownerId ? ` · ${c.ownerId}` : ''}</span>
                </button>
              </li>
            ))}
            {!conversations && <li className="px-4 py-12 text-center text-sm text-zinc-500">Loading…</li>}
          </ul>
          {open && <Messages key={open} id={open} />}
        </div>
      )}
    </div>
  );
}

function Messages({ id }: { id: string }) {
  const { data, error } = usePoll(() => fetchMessages(id), 4000);
  return (
    <div className="glass-card max-h-[75vh] space-y-4 overflow-y-auto rounded-xl p-5">
      {error && <Problem>{error}</Problem>}
      {!data && !error && <p className="text-sm text-zinc-500">Loading…</p>}
      {data?.map(m => (
        <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : ''}>
          <div className={`max-w-[85%] rounded-xl px-4 py-3 ${m.role === 'user' ? 'bg-kernova-600/20' : 'bg-zinc-800/50'}`}>
            <p className="mb-1 text-[11px] text-zinc-500">{m.role === 'user' ? 'User' : 'Agent'} · {clock(m.createdAt)}</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-200">{m.content}</p>
          </div>
        </div>
      ))}
      {data && !data.length && <p className="text-sm text-zinc-500">No messages in this conversation.</p>}
    </div>
  );
}
