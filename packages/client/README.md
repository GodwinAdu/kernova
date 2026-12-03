# @kernova/client

Talk to your [Kernova](https://kernova2026.vercel.app) agents from any JavaScript app: web, React Native, Expo, Node, Deno. Streaming replies, conversation history, and React hooks with no DOM dependencies.

```bash
npm install @kernova/client
```

Building with Expo? Use [`@kernova/expo`](../expo), which sets this up for you.

## Client

```ts
import { KernovaClient } from '@kernova/client';

const kernova = new KernovaClient({
  baseUrl: 'http://localhost:4555',   // your Kernova agent server
  getToken: () => session.token,      // optional: the signed-in user's token
});

// The whole reply
const { content } = await kernova.ask('assistant', 'What is on my calendar today?');

// The reply as it's written
for await (const text of kernova.stream('assistant', 'Plan my week', { threadId: 'week-plan' })) {
  process.stdout.write(text);
}

// Conversations
await kernova.threads.list();
await kernova.threads.messages('week-plan');
await kernova.threads.delete('week-plan');

await kernova.health();
```

Options: `baseUrl`, `getToken` (called before each request; sent as a Bearer token), `headers`, and `fetch` (any fetch-compatible function, for example `fetch` from `expo/fetch`).

Failed requests throw `KernovaError` with the HTTP `status` (0 when the server couldn't be reached) and the server's message. An error the server sends mid-stream is thrown too. Cancel with an `AbortSignal` (`signal` option); `isAbort(err)` tells cancellation apart from failure.

A `fetch` that can't stream (React Native's built-in one) still works: each reply arrives whole.

## React hooks

```tsx
import { KernovaClientProvider, useChat } from '@kernova/client/react';

<KernovaClientProvider client={kernova}>
  <Chat />
</KernovaClientProvider>

function Chat() {
  const { messages, send, streamingText, isLoading, stop, error } = useChat('assistant');
  // …
}
```

- `useChat(agent, { threadId?, loadHistory?, context?, stream?, onReply?, onError? })`
- `useThreads()`
- `useConnectionStatus({ intervalMs? })`
- `useKernovaClient()`

## License

MIT
