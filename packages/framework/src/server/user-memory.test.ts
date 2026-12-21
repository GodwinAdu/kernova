import { describe, it, expect, afterEach } from 'vitest';
import { KernovaKernel, createMemoryEngine, InMemoryAdapter } from '@kernova/core';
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
});
