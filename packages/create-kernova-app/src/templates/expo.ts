/**
 * The Expo template: agents on a Kernova server, and a mobile app in mobile/ that chats with them
 * through @kernova/expo. Versions match Expo SDK 58 (run `npx expo install --fix` in mobile/ to
 * move to a newer SDK).
 */

export function expoPackageJson(name: string): string {
  return JSON.stringify({
    name: `${name}-mobile`,
    version: '1.0.0',
    main: 'index.ts',
    private: true,
    scripts: {
      start: 'expo start',
      android: 'expo start --android',
      ios: 'expo start --ios',
    },
    dependencies: {
      '@kernova/expo': '^0.1.0',
      expo: '~58.1.0',
      'expo-constants': '~58.0.16',
      'expo-secure-store': '~58.0.3',
      'expo-status-bar': '~58.0.5',
      react: '19.3.0',
      'react-native': '0.88.1',
    },
    devDependencies: {
      '@types/react': '~19.3.0',
      typescript: '~6.0.3',
    },
  }, null, 2) + '\n';
}

export function expoAppJson(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  return JSON.stringify({
    expo: {
      name,
      slug,
      version: '1.0.0',
      orientation: 'portrait',
      userInterfaceStyle: 'automatic',
      plugins: ['expo-secure-store'],
    },
  }, null, 2) + '\n';
}

export function expoTsconfig(): string {
  return JSON.stringify({ extends: 'expo/tsconfig.base', compilerOptions: { strict: true } }, null, 2) + '\n';
}

export function expoIndex(): string {
  return `import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
`;
}

/** mobile/.env.local: the development sign-in token (the same one the server's .env.local has) */
export function expoEnv(token: string): string {
  return `# Signs the app in to your agents during development (KERNOVA_DEV_TOKEN on the server).
# For a real app, replace this with your own sign-in: see the Kernova guide "Mobile Apps (Expo)".
EXPO_PUBLIC_KERNOVA_TOKEN=${token}

# Where the agents run, for builds that don't run from your computer (default in development:
# your computer, found automatically)
# EXPO_PUBLIC_KERNOVA_URL=https://agents.example.com
`;
}

export function expoApp(name: string, devCommand = 'npm run dev'): string {
  return `import { StatusBar } from 'expo-status-bar';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KernovaProvider, useChat, useConnectionStatus, type ChatMessage } from '@kernova/expo';

// Development sign-in (mobile/.env.local). Replace with your own sign-in for a real app
const devToken = process.env.EXPO_PUBLIC_KERNOVA_TOKEN;

export default function App() {
  return (
    <KernovaProvider baseUrl={process.env.EXPO_PUBLIC_KERNOVA_URL} getToken={() => devToken}>
      <Chat />
      <StatusBar style="auto" />
    </KernovaProvider>
  );
}

function Chat() {
  // 'assistant' is the agent in agents/assistant.agent.ts
  const { messages, send, streamingText, isLoading, stop, error, reset } = useChat('assistant');
  const { status } = useConnectionStatus();
  const [text, setText] = useState('');
  const list = useRef<FlatList<ChatMessage>>(null);

  const submit = () => {
    if (!text.trim() || isLoading) return;
    void send(text);
    setText('');
  };

  const rows: ChatMessage[] = isLoading
    ? [...messages, { id: 'streaming', role: 'assistant', content: streamingText || '…', createdAt: '' }]
    : messages;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.header}>
        <View style={[styles.dot, status === 'online' ? styles.online : status === 'offline' ? styles.offline : styles.checking]} />
        <Text style={styles.title}>${name}</Text>
        <Pressable onPress={reset} hitSlop={10}>
          <Text style={styles.link}>New chat</Text>
        </Pressable>
      </View>

      <FlatList
        ref={list}
        data={rows}
        keyExtractor={m => m.id}
        contentContainerStyle={styles.list}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {status === 'offline'
              ? "Can't reach your agents. Start them with: ${devCommand}"
              : 'Ask your assistant anything.'}
          </Text>
        }
        renderItem={({ item }) => (
          <View style={[styles.bubble, item.role === 'user' ? styles.mine : styles.theirs]}>
            <Text style={item.role === 'user' ? styles.mineText : styles.theirsText}>{item.content}</Text>
            {item.stopped && <Text style={styles.note}>Stopped</Text>}
          </View>
        )}
      />

      {error && <Text style={styles.error}>{error.message}</Text>}

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="Message"
          multiline
          onSubmitEditing={submit}
        />
        {isLoading ? (
          <Pressable style={styles.button} onPress={stop}>
            <ActivityIndicator color="#fff" />
          </Pressable>
        ) : (
          <Pressable style={[styles.button, !text.trim() && styles.disabled]} onPress={submit} disabled={!text.trim()}>
            <Text style={styles.buttonText}>Send</Text>
          </Pressable>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f7f8', paddingTop: Platform.OS === 'android' ? 36 : 56 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  title: { flex: 1, fontSize: 18, fontWeight: '600', color: '#111' },
  link: { color: '#6d28d9', fontWeight: '500' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  online: { backgroundColor: '#16a34a' },
  offline: { backgroundColor: '#dc2626' },
  checking: { backgroundColor: '#a3a3a3' },
  list: { padding: 16, gap: 10, flexGrow: 1 },
  empty: { color: '#737373', textAlign: 'center', marginTop: 40 },
  bubble: { maxWidth: '85%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  mine: { alignSelf: 'flex-end', backgroundColor: '#6d28d9' },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#fff', borderWidth: StyleSheet.hairlineWidth, borderColor: '#e5e5e5' },
  mineText: { color: '#fff', fontSize: 15, lineHeight: 21 },
  theirsText: { color: '#111', fontSize: 15, lineHeight: 21 },
  note: { color: '#a3a3a3', fontSize: 11, marginTop: 4 },
  error: { color: '#dc2626', paddingHorizontal: 16, paddingBottom: 6 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#e5e5e5', backgroundColor: '#fff' },
  input: { flex: 1, maxHeight: 120, fontSize: 15, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#f4f4f5', borderRadius: 12 },
  button: { height: 42, minWidth: 64, borderRadius: 12, backgroundColor: '#6d28d9', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  disabled: { opacity: 0.4 },
  buttonText: { color: '#fff', fontWeight: '600' },
});
`;
}
