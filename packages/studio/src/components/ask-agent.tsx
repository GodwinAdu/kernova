'use client';

import { useState } from 'react';
import { askAgent, type Agent } from '@/lib/api';
import { duration } from '@/lib/format';
import { buttonClass, inputClass, Problem, Select } from './page';

/** A question to an agent, and its answer */
export function AskAgent({ agents }: { agents: Agent[] }) {
  const [agent, setAgent] = useState('');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<{ answer: string; ok: boolean; ms: number } | null>(null);

  const ask = async () => {
    if (!question.trim() || asking) return;
    setAsking(true);
    setReply(null);
    const started = Date.now();
    try {
      setReply({ ...(await askAgent(question, agent || agents[0]?.id)), ms: Date.now() - started });
    } catch (err) {
      setReply({ answer: (err as Error).message, ok: false, ms: Date.now() - started });
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="glass-card space-y-3 rounded-xl p-4">
      <h2 className="text-sm font-medium text-zinc-300">Ask an agent</h2>
      <form className="flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        {agents.length > 1 && <Select label="Agent" value={agent || agents[0].id} onChange={setAgent} options={agents.map(a => [a.id, a.name])} />}
        <input aria-label="Your question" value={question} onChange={e => setQuestion(e.target.value)} placeholder={agents.length === 1 ? `Ask ${agents[0].name} something…` : 'Ask something…'} className={`${inputClass} min-w-60 flex-1`} />
        <button type="submit" disabled={asking || !question.trim() || !agents.length} className={buttonClass}>{asking ? 'Thinking…' : 'Ask'}</button>
      </form>
      {reply && (reply.ok ? (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-4">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">{reply.answer || '(an empty answer)'}</p>
          <p className="mt-3 text-xs text-zinc-500">answered in {duration(reply.ms)}</p>
        </div>
      ) : <Problem>{reply.answer}</Problem>)}
    </div>
  );
}
