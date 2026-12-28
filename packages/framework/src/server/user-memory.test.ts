import { describe, it, expect, afterEach, vi } from 'vitest';
import { KernovaKernel, createMemoryEngine, InMemoryAdapter, InMemoryProvider } from '@kernova/core';
import { RecallCache } from './performance.js';
import { createUserMemory } from './user-memory.js';

const noEmbed = async () => null;

describe('memories belong to a user', () => {
  const kernels: KernovaKernel[] = [];
  afterEach(async () => {
    for (const kernel of kernels.splice(0)) await kernel.stop();
  });

  async function kernel() {
    const k = new KernovaKernel({ environment: 'development', ephemeral: true });
    kernels.push(k);
    await k.start();
    return k;
  }

  it('kernel memory: recalls only the caller’s own memories, plus the shared ones', async () => {
    const k = await kernel();
    const memory = createUserMemory({ kernel: k as any, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama’s email is ama@example.com', 'ama');
    await memory.save('Kofi lives in Kumasi', 'kofi');
    await memory.save('The shop opens at 9', undefined);
    // An agent's remember() for a user keeps them as owner too
    await k.memoryEngine.store({ content: 'Ama likes jollof', layer: 'longterm', owner: 'ama' });

    const forKofi = await memory.recall('what do you know', 'kofi', 't1');
    expect(forKofi).toContain('Kofi lives in Kumasi');
    expect(forKofi).toContain('The shop opens at 9');
    expect(forKofi.join(' ')).not.toMatch(/Ama/);

    const forAma = await memory.recall('what do you know', 'ama', 't2');
    expect(forAma).toEqual(expect.arrayContaining(['Ama’s email is ama@example.com', 'Ama likes jollof', 'The shop opens at 9']));
    expect(forAma.join(' ')).not.toMatch(/Kofi/);

    const anonymous = await memory.recall('what do you know', undefined, 't3');
    expect(anonymous).toEqual(['The shop opens at 9']);
  });

  it('memory.shared: false keeps shared memories from signed-in users', async () => {
    const k = await kernel();
    const memory = createUserMemory({ kernel: k as any, memoryConfig: { shared: false }, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Kofi lives in Kumasi', 'kofi');
    await memory.save('The shop opens at 9', undefined);
    expect(await memory.recall('anything', 'kofi', 't')).toEqual(['Kofi lives in Kumasi']);
  });

  it('the recall cache is kept per user', async () => {
    const k = await kernel();
    const memory = createUserMemory({ kernel: k as any, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama’s secret', 'ama');
    expect(await memory.recall('same words', 'ama', 'same-thread')).toEqual(['Ama’s secret']);
    expect(await memory.recall('same words', 'kofi', 'same-thread')).toEqual([]);
  });

  it('memory engine v2: the user’s namespace, plus the shared one', async () => {
    const k = await kernel();
    const engine = await createMemoryEngine({ adapter: new InMemoryAdapter(), defaultNamespace: 'default' });
    const memory = createUserMemory({ kernel: k as any, memoryEngine: engine as any, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama is a nurse', 'ama');
    await memory.save('Kofi is a teacher', 'kofi');
    await memory.save('The clinic is on Ring Road', undefined);

    const forKofi = await memory.recall('teacher nurse clinic', 'kofi', 't');
    expect(forKofi).toEqual(expect.arrayContaining(['Kofi is a teacher', 'The clinic is on Ring Road']));
    expect(forKofi).not.toContain('Ama is a nurse');
  });

  it('v1 memory provider: saves the owner in metadata and filters by it', async () => {
    const k = await kernel();
    const rows: any[] = [];
    const provider = {
      async store(entry: any) { rows.push(entry); },
      async count() { return rows.length; },
      async getAll() { return rows; },
      async search() { return rows; },
    };
    const memory = createUserMemory({ kernel: k as any, memoryProvider: provider, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama is a nurse', 'ama');
    await memory.save('Kofi is a teacher', 'kofi');
    rows.push({ content: 'Saved before per-user memory', metadata: {} });

    expect(rows[0].metadata.owner).toBe('ama');
    expect(await memory.recall('x', 'kofi', 't')).toEqual(['Kofi is a teacher', 'Saved before per-user memory']);
    expect(await memory.recall('x', undefined, 't')).toEqual(['Saved before per-user memory']);
  });

  /** One of each store the app can have: engine v2, a v1 provider, or only the kernel's */
  const stores: Array<[string, () => Promise<Record<string, any>>]> = [
    ['kernel memory', async () => ({})],
    ['the v1 provider', async () => ({ memoryProvider: new InMemoryProvider() })],
    ['memory engine v2', async () => ({ memoryEngine: await createMemoryEngine({ adapter: new InMemoryAdapter() }) })],
  ];

  it.each(stores)('%s: finds what was saved, and deletes it for good', async (_name, store) => {
    const k = await kernel();
    const memory = createUserMemory({ kernel: k as any, ...await store(), embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama has a cat called Pixel', 'ama', { tags: ['pets'] });
    await memory.save('Kofi has a dog', 'kofi');
    await memory.save('The shop sells cat food', undefined);

    const everyone = await memory.search('Tell me about the cat');
    expect(everyone.map((m) => m.content).sort()).toEqual(['Ama has a cat called Pixel', 'The shop sells cat food']);
    expect(everyone.find((m) => m.owner === 'ama')).toMatchObject({ tags: ['pets'] });
    expect((await memory.search('cat', { user: 'ama' })).map((m) => m.content)).toEqual(['Ama has a cat called Pixel']);
    expect((await memory.search('')).length).toBe(3);

    // An agent's own recall(): the user's and the shared ones, nobody else's
    expect((await memory.find('cat', 'kofi')).map((m) => m.content)).toEqual(['The shop sells cat food']);
    expect((await memory.find('dog', undefined))).toEqual([]);

    const [{ id }] = await memory.search('Pixel');
    expect(await memory.remove(id)).toBe(true);
    expect(await memory.search('Pixel')).toEqual([]);
    expect((await memory.recall('cat', 'ama', 't')).join(' ')).not.toContain('Pixel');
    expect(await memory.remove(id)).toBe(false);
  });

  it('memory engine v2: "What do you know about me?" gets the latest memories', async () => {
    const k = await kernel();
    const memoryEngine = await createMemoryEngine({ adapter: new InMemoryAdapter() });
    const memory = createUserMemory({ kernel: k as any, memoryEngine, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama is a nurse', 'ama');
    await memory.save('Kofi is a teacher', 'kofi');
    expect(await memory.recall('What do you know about me?', 'ama', 't')).toEqual(['Ama is a nurse']);
  });

  it('keeps what the app remembered before it turned memory v2 on', async () => {
    const k = await kernel();
    const before = createUserMemory({ kernel: k as any, embed: noEmbed, recallCache: new RecallCache() });
    await before.save('Ama has a cat', 'ama');
    const memoryEngine = await createMemoryEngine({ adapter: new InMemoryAdapter() });
    const memory = createUserMemory({ kernel: k as any, memoryEngine, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama is a nurse', 'ama');

    expect(await memory.recall('cat', 'ama', 't')).toEqual(expect.arrayContaining(['Ama is a nurse', 'Ama has a cat']));
    expect(await memory.recall('cat', 'kofi', 't')).toEqual([]);
    const [{ id }] = await memory.search('cat');
    expect(await memory.remove(id)).toBe(true);
    expect(await memory.search('cat')).toEqual([]);
  });

  it('a search says when the main store is down, and skips an earlier one that is', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const k = await kernel();
    const down = { search: async () => { throw new Error('store is down'); }, count: async () => 1, getAll: async () => { throw new Error('store is down'); } };
    const main = createUserMemory({ kernel: k as any, memoryProvider: down, embed: noEmbed, recallCache: new RecallCache() });
    await expect(main.search('cat')).rejects.toThrow('store is down');

    const memoryEngine = await createMemoryEngine({ adapter: new InMemoryAdapter() });
    const memory = createUserMemory({ kernel: k as any, memoryEngine, memoryProvider: down, embed: noEmbed, recallCache: new RecallCache() });
    await memory.save('Ama has a cat', 'ama');
    expect(await memory.search('cat')).toHaveLength(1);
    expect(await memory.recall('cat', 'ama', 't')).toEqual(['Ama has a cat']);
    quiet.mockRestore();
  });
});
