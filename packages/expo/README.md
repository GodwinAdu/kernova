# @kernova/expo

Build iOS and Android apps on your [Kernova](https://kernova2026.vercel.app) agents. Chat hooks with streaming replies, automatic discovery of your dev server, and secure token storage.

Your agents run on your Kernova server. The app never holds a model API key.

```bash
npx expo install @kernova/expo expo-constants
npx expo install expo-secure-store   # optional: keep sign-in tokens in Keychain / Keystore
```

Requires Expo SDK 52 or newer (for streaming `expo/fetch`).

## Quick start

New project: `npx create-kernova-app my-app --expo` (agents, a mobile app, and sign-in, wired up).

Existing app:

1. Run your agents so the phone can reach them: `kernova dev --lan` (port 4555).
2. Run the app on the same Wi-Fi: `npx expo start`.

```tsx
import { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { KernovaProvider, useChat } from '@kernova/expo';

function Chat() {
  const { messages, send, streamingText, isLoading, stop } = useChat('assistant');
  const [text, setText] = useState('');
  return (
    <View style={{ flex: 1, padding: 16 }}>
      <FlatList data={messages} keyExtractor={m => m.id} renderItem={({ item }) => <Text>{item.content}</Text>} />
      {isLoading && <Text>{streamingText || 'Thinking…'}</Text>}
      <TextInput value={text} onChangeText={setText} />
      <Pressable onPress={() => { send(text); setText(''); }}><Text>Send</Text></Pressable>
      {isLoading && <Pressable onPress={stop}><Text>Stop</Text></Pressable>}
    </View>
  );
}

export default function App() {
  return (
    <KernovaProvider baseUrl={process.env.EXPO_PUBLIC_KERNOVA_URL}>
      <Chat />
    </KernovaProvider>
  );
}
```

In development the provider finds your computer by itself (Metro's address, port 4555). For production, set `EXPO_PUBLIC_KERNOVA_URL` to your deployed server over HTTPS.

## API

- `<KernovaProvider baseUrl? getToken? headers? devPort?>`
- `useChat(agent, { threadId?, context?, stream?, onReply?, onError? })` → `messages`, `send`, `streamingText`, `isLoading`, `error`, `stop`, `reset`, `threadId`
- `useThreads()` → `threads`, `refresh`, `remove`
- `useConnectionStatus()` → `status` (`'checking' | 'online' | 'offline'`)
- `useKernovaClient()` → the [`KernovaClient`](../client)
- `secureToken(key?)` from `@kernova/expo/secure-token` → `{ get, set, clear }`

## Signed-in users

```tsx
import { secureToken } from '@kernova/expo/secure-token';
const token = secureToken();

<KernovaProvider getToken={token.get}>
```

The token is sent as `Authorization: Bearer <token>`. On the server, `auth.authenticate` in `kernova.config.ts` turns it into a user; each user then sees only their own conversations:

```ts
auth: {
  authenticate: async ({ token }) => (await verifySession(token)) ?? null, // → { id: 'user-123' }
},
```

Never ship the server's `KERNOVA_API_KEY` in an app.

Full guide: [Mobile Apps (Expo)](https://kernova2026.vercel.app/guides/expo/)

## License

MIT
