import { describe, it, expect, afterEach } from 'vitest';
import type { WorkflowDefinition, WorkflowStep } from '@kernova/types';
import { KernovaKernel } from '../kernel.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function createTestDataDir() {
  const path = mkdtempSync(join(tmpdir(), 'kernova-wf-'));
  return { path, cleanup: () => rmSync(path, { recursive: true, force: true }) };
}

/** Waits until check() is true (polling), or fails after a few seconds */
async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function tool(id: string): WorkflowStep {
  return { id, name: id, type: 'tool', config: { toolId: `flow:${id}` }, onFailure: 'stop' };
}

function definition(steps: WorkflowStep[]): WorkflowDefinition {
  return {
    id: 'order-flow',
    type: 'workflow_definition',
    version: '1.0.0',
    owner: 'system',
    status: 'active',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    name: 'Order flow',
    description: 'Three steps',
    steps,
  } as WorkflowDefinition;
}

/** A kernel on dataDir with tools flow:s1..s3 that count their calls; `hold` makes a tool wait */
async function kernelWithTools(dataDir: string, hold: Record<string, Promise<void>> = {}) {
  const kernel = new KernovaKernel({ environment: 'development', dataDir });
  await kernel.start();
  const calls: Record<string, number> = { s1: 0, s2: 0, s3: 0 };
  await kernel.plugins.register({
    id: 'flow',
    name: 'flow',
    version: '1.0.0',
    type: 'tool',
    tools: ['s1', 's2', 's3'].map((id) => ({
      id,
      name: id,
      description: id,
      parameters: {},
      execute: async () => {
        calls[id]++;
        if (hold[id]) await hold[id];
        return `${id} done`;
      },
    })),
  } as never);
  return { kernel, calls };
}

describe('workflow runs survive a restart', () => {
  const dirs: Array<{ cleanup: () => void }> = [];
  const kernels: KernovaKernel[] = [];

  afterEach(async () => {
    for (const kernel of kernels.splice(0)) await kernel.stop();
    for (const dir of dirs.splice(0)) {
      try {
        dir.cleanup();
      } catch {
        // Windows may still hold a file for a moment
      }
    }
  });

  it('carries on from the step it was in, without running finished steps again', async () => {
    const dir = createTestDataDir();
    dirs.push(dir);

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const first = await kernelWithTools(dir.path, { s2: held });
    first.kernel.workflows.define(definition([tool('s1'), tool('s2'), tool('s3')]));
    const running = first.kernel.workflows.execute('order-flow');
    await until(() => first.calls.s2 === 1, 'step 2 to start');

    // The process stops during step 2
    await first.kernel.stop();
    release();
    const { id } = await running;

    const second = await kernelWithTools(dir.path);
    kernels.push(second.kernel);
    expect(second.kernel.workflows.getInstance(id)?.workflowStatus).toBe('running');

    second.kernel.workflows.define(definition([tool('s1'), tool('s2'), tool('s3')]));
    await until(() => second.kernel.workflows.getInstance(id)?.workflowStatus === 'completed', 'the run to finish');

    expect(second.calls).toEqual({ s1: 0, s2: 1, s3: 1 });
    const run = second.kernel.workflows.getInstance(id)!;
    expect(run.stepResults.map((r) => r.stepId)).toEqual(['s1', 's2', 's3']);
    expect(run.stepResults.map((r) => r.output)).toEqual(['s1 done', 's2 done', 's3 done']);
  });

  it('asks again for an approval it was waiting for', async () => {
    const dir = createTestDataDir();
    dirs.push(dir);
    const steps = (): WorkflowStep[] => [
      tool('s1'),
      { id: 'ok', name: 'Manager approves', type: 'approval', config: {}, onFailure: 'stop' },
      tool('s3'),
    ];

    const first = await kernelWithTools(dir.path);
    first.kernel.workflows.define(definition(steps()));
    void first.kernel.workflows.execute('order-flow');
    await until(() => first.kernel.workflows.getPendingApprovals().length === 1, 'the approval');
    const [{ workflowId }] = first.kernel.workflows.getPendingApprovals();
    await first.kernel.stop();

    const second = await kernelWithTools(dir.path);
    kernels.push(second.kernel);
    second.kernel.workflows.define(definition(steps()));
    await until(() => second.kernel.workflows.getPendingApprovals().length === 1, 'the approval again');
    expect(second.kernel.workflows.getPendingApprovals()[0]).toMatchObject({ workflowId, stepId: 'ok' });

    second.kernel.workflows.resolveApproval(workflowId, 'ok', true);
    await until(() => second.kernel.workflows.getInstance(workflowId)?.workflowStatus === 'completed', 'the run to finish');
    expect(second.calls).toEqual({ s1: 0, s2: 0, s3: 1 });
  });

  it('keeps finished runs, so they can be looked up after a restart', async () => {
    const dir = createTestDataDir();
    dirs.push(dir);
    const first = await kernelWithTools(dir.path);
    first.kernel.workflows.define(definition([tool('s1')]));
    const { id } = await first.kernel.workflows.execute('order-flow');
    await first.kernel.stop();

    const second = await kernelWithTools(dir.path);
    kernels.push(second.kernel);
    const run = second.kernel.workflows.getInstance(id);
    expect(run?.workflowStatus).toBe('completed');
    expect(run?.stepResults[0]?.output).toBe('s1 done');
    expect(second.calls.s1).toBe(0);
  });

  it('ends a run as failed after undoing its steps', async () => {
    const kernel = new KernovaKernel({ environment: 'development', ephemeral: true });
    kernels.push(kernel);
    await kernel.start();
    kernel.workflows.define(
      definition([
        { ...tool('s1'), compensation: { toolId: 'flow:none' } },
        { id: 'bad', name: 'bad', type: 'tool', config: { toolId: 'flow:missing' }, onFailure: 'compensate' },
      ]),
    );
    await kernel.plugins.register({
      id: 'flow',
      name: 'flow',
      version: '1.0.0',
      type: 'tool',
      tools: [{ id: 's1', name: 's1', description: 's1', parameters: {}, execute: async () => 'ok' }],
    } as never);
    const run = await kernel.workflows.execute('order-flow');
    expect(run.workflowStatus).toBe('failed');
  });

  it('gives the kernel durable tasks that carry on from their last step', async () => {
    const dir = createTestDataDir();
    dirs.push(dir);
    const first = await kernelWithTools(dir.path);
    let ran: string[] = [];
    const steps = (holdAt?: string) =>
      ['a', 'b'].map((name) => ({
        name,
        execute: async () => {
          ran.push(name);
          // The process stops while this step runs: it never finishes
          if (name === holdAt) await new Promise(() => {});
          return name;
        },
      }));
    void first.kernel.durable.run('job', steps('b'), { taskId: 'job-1', maxRetries: 0, stepTimeout: 100 }).catch(() => {});
    await until(() => ran.includes('b'), 'step b to start');
    await first.kernel.stop();

    ran = [];
    const second = await kernelWithTools(dir.path);
    kernels.push(second.kernel);
    await second.kernel.durable.run('job', steps(), { taskId: 'job-1' });
    expect(ran).toEqual(['b']);
  });
});
