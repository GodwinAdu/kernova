/**
 * useChat: a conversation with one agent, with the reply streaming in as it's written.
 *
 *   const { messages, send, streamingText, isLoading, stop } = useChat('assistant');
 *
 * Pass a `threadId` to resume a conversation: its earlier messages are loaded from the server.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbort, KernovaError } from '../client.js';
import { useKernovaClient } from './provider.js';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  /** The reply was stopped before it finished */
  stopped?: boolean;
}

export interface UseChatOptions {
  /** Resume this conversation (default: start a new one) */
  threadId?: string;
  /** Load the thread's earlier messages when resuming (default: true) */
  loadHistory?: boolean;
  /** Extra context sent with each message */
  context?: Record<string, unknown>;
  /** Stream replies as they're written (default: true); false waits for the whole reply */
  stream?: boolean;
  /** Called with each finished reply */
  onReply?: (message: ChatMessage) => void;
  /** Called when sending fails */
  onError?: (error: Error) => void;
}

export interface UseChatReturn {
  messages: ChatMessage[];
  /** Sends a message; ignored while a reply is still coming */
  send: (text: string) => Promise<void>;
  /** True from sending until the reply is complete */
  isLoading: boolean;
  /** The reply so far, while it streams in */
  streamingText: string;
  error: Error | null;
  threadId: string;
  /** Stops the reply; what arrived so far is kept */
  stop: () => void;
  /** Starts a new conversation */
  reset: () => void;
}

let counter = 0;
function newId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function useChat(agent: string, options: UseChatOptions = {}): UseChatReturn {
  const client = useKernovaClient();
  const [threadId, setThreadId] = useState(() => options.threadId ?? newId('thread'));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState<Error | null>(null);

  // Latest options without making send() change on every render
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const abortRef = useRef<AbortController | null>(null);

  // Follow a threadId the caller changes
  useEffect(() => {
    if (options.threadId && options.threadId !== threadId) {
      abortRef.current?.abort();
      setThreadId(options.threadId);
      setMessages([]);
    }
  }, [options.threadId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load a resumed conversation's earlier messages
  useEffect(() => {
    if (!options.threadId || options.loadHistory === false) return;
    let cancelled = false;
    client.threads.messages(options.threadId).then(history => {
      if (cancelled) return;
      const earlier = history.map(m => ({
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.createdAt ?? new Date().toISOString(),
      }));
      // Keep anything sent while the history was loading
      setMessages(current => [...earlier, ...current.filter(m => !earlier.some(e => e.id === m.id))]);
    }).catch(err => {
      // A thread the server doesn't know yet is simply new
      if (!cancelled && !(err instanceof KernovaError && err.status === 404)) setError(err as Error);
    });
    return () => { cancelled = true; };
  }, [client, options.threadId, options.loadHistory]);

  // Stop a reply that's still coming when the component goes away
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(async (text: string) => {
    const input = text.trim();
    if (!input || abortRef.current) return;
    const { context, stream = true, onReply, onError } = optionsRef.current;

    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setIsLoading(true);
    setStreamingText('');
    setMessages(current => [...current, { id: newId('msg'), role: 'user', content: input, createdAt: new Date().toISOString() }]);

    let reply = '';
    const finish = (stopped: boolean) => {
      const message: ChatMessage = {
        id: newId('msg'),
        role: 'assistant',
        content: reply,
        createdAt: new Date().toISOString(),
        ...(stopped && { stopped: true }),
      };
      setMessages(current => [...current, message]);
      return message;
    };

    try {
      if (stream) {
        for await (const piece of client.stream(agent, input, { threadId, context, signal: controller.signal })) {
          reply += piece;
          setStreamingText(reply);
        }
      } else {
        reply = (await client.ask(agent, input, { threadId, context, signal: controller.signal })).content;
      }
      // Not onReply?.(finish(false)): optional chaining would skip finish() when there's no onReply
      const message = finish(false);
      onReply?.(message);
    } catch (err) {
      if (isAbort(err)) {
        if (reply) finish(true);
      } else {
        const failure = err instanceof Error ? err : new Error(String(err));
        setError(failure);
        onError?.(failure);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsLoading(false);
      setStreamingText('');
    }
  }, [agent, client, threadId]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setError(null);
    setStreamingText('');
    setThreadId(newId('thread'));
  }, []);

  return { messages, send, isLoading, streamingText, error, threadId, stop, reset };
}
