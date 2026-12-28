'use client';

/**
 * useAgentStream — Streaming hook for real-time agent responses.
 *
 * Usage:
 *   import { useAgentStream } from '@kernova/framework/react';
 *
 *   function ChatPage() {
 *     const { messages, send, streamingContent, isStreaming } = useAgentStream('support');
 *
 *     return (
 *       <div>
 *         {messages.map(m => <p key={m.id}>{m.content}</p>)}
 *         {isStreaming && <p className="animate-pulse">{streamingContent}</p>}
 *       </div>
 *     );
 *   }
 */

import { useState, useCallback, useRef } from 'react';
import { readEventData } from '@kernova/client';
import { useKernovaContext } from './provider.js';
import type { AgentMessage } from './use-agent.js';

export interface UseAgentStreamOptions {
  threadId?: string;
  context?: Record<string, unknown>;
  user?: { id: string; [key: string]: unknown };
  onChunk?: (chunk: string) => void;
  onComplete?: (message: AgentMessage) => void;
  onError?: (error: Error) => void;
}

export interface UseAgentStreamReturn {
  messages: AgentMessage[];
  send: (input: string) => Promise<void>;
  isStreaming: boolean;
  streamingContent: string;
  /** What the agent is doing while it uses a tool ("Searching the web…"), or null */
  status: string | null;
  error: Error | null;
  threadId: string;
  clear: () => void;
  abort: () => void;
}

function generateId(): string {
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function generateThreadId(): string {
  return `thread_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Hook for streaming agent responses (Server-Sent Events).
 */
export function useAgentStream(agentName: string, options: UseAgentStreamOptions = {}): UseAgentStreamReturn {
  const { baseUrl, headers } = useKernovaContext();
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const threadIdRef = useRef(options.threadId || generateThreadId());
  const abortControllerRef = useRef<AbortController | null>(null);

  const send = useCallback(async (input: string) => {
    setError(null);
    setIsStreaming(true);
    setStreamingContent('');
    setStatus(null);

    // Add user message
    const userMessage: AgentMessage = {
      id: generateId(),
      role: 'user',
      content: input,
      timestamp: new Date(),
    };
    setMessages((prev: AgentMessage[]) => [...prev, userMessage]);

    // Create abort controller for this request
    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Kept outside the try so a stopped reply keeps what arrived
    let fullContent = '';

    try {
      const response = await fetch(`${baseUrl}/agents/${agentName}/stream`, {
        method: 'POST',
        headers: {
          ...headers,
          'Accept': 'text/event-stream',
        },
        body: JSON.stringify({
          input,
          threadId: threadIdRef.current,
          context: options.context,
          user: options.user,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Stream request failed (${response.status}): ${errorBody}`);
      }

      if (!response.body) {
        throw new Error('No response body reader available');
      }

      // Shared with @kernova/client: buffers events split across network chunks
      for await (const data of readEventData(response.body)) {
        if (data === '[DONE]') break;

        let content = '';
        try {
          const parsed = JSON.parse(data);
          if (parsed?.error) throw new Error(String(parsed.error));
          content = parsed.choices?.[0]?.delta?.content || parsed.content || '';
          if (typeof parsed.status === 'string') setStatus(parsed.status);
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
          // Not JSON: a plain text chunk
          content = data;
        }
        if (content) {
          setStatus(null);
          fullContent += content;
          setStreamingContent(fullContent);
          options.onChunk?.(content);
        }
      }

      // Finalize the message
      const assistantMessage: AgentMessage = {
        id: generateId(),
        role: 'assistant',
        content: fullContent,
        timestamp: new Date(),
      };
      setMessages((prev: AgentMessage[]) => [...prev, assistantMessage]);
      setStreamingContent('');
      options.onComplete?.(assistantMessage);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        // User aborted, save partial content
        if (fullContent) {
          const partialMessage: AgentMessage = {
            id: generateId(),
            role: 'assistant',
            content: fullContent + ' [aborted]',
            timestamp: new Date(),
          };
          setMessages((prev: AgentMessage[]) => [...prev, partialMessage]);
        }
      } else {
        const error = err instanceof Error ? err : new Error(String(err));
        setError(error);
        options.onError?.(error);
      }
    } finally {
      setIsStreaming(false);
      setStatus(null);
      abortControllerRef.current = null;
    }
  }, [agentName, baseUrl, headers, options]);

  const clear = useCallback(() => {
    setMessages([]);
    setError(null);
    setStreamingContent('');
    threadIdRef.current = generateThreadId();
  }, []);

  const abort = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  return {
    messages,
    send,
    isStreaming,
    streamingContent,
    status,
    error,
    threadId: threadIdRef.current,
    clear,
    abort,
  };
}
