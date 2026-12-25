/**
 * Kernova Workflow Engine
 * 
 * Pillar: Coordination — "How do multiple systems work together?"
 * 
 * Executes multi-step plans with:
 * - Sequential and parallel steps
 * - Conditional branching
 * - Human-in-the-loop approval gates
 * - Compensation (undo on failure)
 * - Long-running process support
 * - Timeout and retry policies
 *
 * With a run store (the kernel's kernova.db), runs survive a restart: each is saved after every
 * top-level step, and on start (or when its workflow is defined again) an unfinished run carries
 * on from the step it was in. Steps already done aren't run again; the step under way is (at least
 * once), and an approval that was waiting is asked for again.
 */

import type {
  WorkflowDefinition,
  WorkflowInstance,
  WorkflowStep,
  StepResult,
  KernovaId,
  Intent,
  ComputedContext,
} from '@kernova/types';
import { EventBus } from '../events/event-bus.js';
import { AgentRegistry } from '../agents/agent-registry.js';
import { PluginRegistry } from '../plugins/plugin-registry.js';
import { generateId, now } from '../utils.js';
import { InMemoryWorkflowRunStore, type WorkflowRunStore } from './workflow-store.js';

export interface WorkflowEngineConfig {
  /** Maximum concurrent workflows */
  maxConcurrent?: number;

  /** Default step timeout in ms */
  defaultStepTimeoutMs?: number;

  /** Where runs are kept (default: in memory, lost on restart) */
  store?: WorkflowRunStore;

  /** Finished runs are forgotten after this many days (default 30) */
  retentionDays?: number;
}

/** Approval callback for human-in-the-loop */
export type ApprovalHandler = (
  workflowId: KernovaId,
  stepId: string,
  description: string,
) => Promise<{ approved: boolean; reason?: string }>;

export class WorkflowEngine {
  private definitions: Map<KernovaId, WorkflowDefinition> = new Map();
  private instances: Map<KernovaId, WorkflowInstance> = new Map();
  private pendingApprovals: Map<string, (result: { approved: boolean; reason?: string }) => void> = new Map();
  private eventBus: EventBus;
  private agents: AgentRegistry;
  private plugins: PluginRegistry;
  private config: { maxConcurrent: number; defaultStepTimeoutMs: number; retentionDays: number };
  private approvalHandler: ApprovalHandler | null = null;
  private store: WorkflowRunStore;
  /** start() was called: unfinished runs carry on as their workflows are defined */
  private started = false;
  /** stop() was called: nothing more is saved */
  private stopped = false;
  /** Unfinished runs from before a restart, waiting for their workflow's definition */
  private interrupted = new Map<KernovaId, WorkflowInstance>();

  constructor(
    eventBus: EventBus,
    agents: AgentRegistry,
    plugins: PluginRegistry,
    config: WorkflowEngineConfig = {},
  ) {
    this.eventBus = eventBus;
    this.agents = agents;
    this.plugins = plugins;
    this.config = {
      maxConcurrent: config.maxConcurrent || 10,
      defaultStepTimeoutMs: config.defaultStepTimeoutMs || 60000,
      retentionDays: config.retentionDays ?? 30,
    };
    this.store = config.store ?? new InMemoryWorkflowRunStore();
  }

  /**
   * Picks up the runs a restart interrupted (`store` replaces the one closed by an earlier stop()): each carries on once its workflow is defined (now, for
   * those already defined). Finished runs older than the retention are forgotten.
   */
  start(store?: WorkflowRunStore): void {
    if (this.started) return;
    if (store) this.store = store;
    this.started = true;
    this.stopped = false;
    if (this.config.retentionDays > 0) this.store.prune(new Date(Date.now() - this.config.retentionDays * 86_400_000).toISOString());
    for (const run of this.store.unfinished()) {
      if (this.instances.has(run.id)) continue;
      if (run.workflowStatus === 'compensating') {
        // Undoing is not resumed: the run ends failed, saying so
        run.workflowStatus = 'failed';
        run.updatedAt = now();
        run.error = { code: 'INTERRUPTED', message: `${run.error?.message ?? 'The run failed'}; it was stopped while undoing its steps` };
        this.store.save(run);
        continue;
      }
      this.interrupted.set(run.id, run);
    }
    for (const definition of this.definitions.values()) this.resumeFor(definition);
  }

  /** Stops saving runs (the kernel is stopping): those still going carry on after the next start */
  stop(): void {
    this.stopped = true;
    this.started = false;
    this.interrupted.clear();
    this.store.close();
  }

  /**
   * Register a workflow definition
   */
  define(definition: WorkflowDefinition): void {
    this.definitions.set(definition.id, definition);

    this.emitEvent('workflow.defined', {
      workflowId: definition.id,
      name: definition.name,
      steps: definition.steps.length,
    });

    if (this.started) this.resumeFor(definition);
  }

  /** Carries on the interrupted runs of this workflow, in the background */
  private resumeFor(definition: WorkflowDefinition): void {
    for (const run of [...this.interrupted.values()]) {
      if (run.definitionId !== definition.id) continue;
      this.interrupted.delete(run.id);
      const from = typeof run.metadata?.nextStep === 'number' ? run.metadata.nextStep : 0;
      run.workflowStatus = 'running';
      run.updatedAt = now();
      this.instances.set(run.id, run);
      this.save(run);
      this.emitEvent('workflow.resumed', { workflowId: run.id, definitionId: definition.id, fromStep: from });
      void this.run(run, definition, from);
    }
  }

  /** Saves a run, unless the engine was stopped */
  private save(instance: WorkflowInstance): void {
    if (!this.stopped) this.store.save(instance);
  }

  /**
   * Start a workflow execution
   */
  async execute(
    definitionId: KernovaId,
    input: Record<string, unknown> = {},
    intentId?: KernovaId,
  ): Promise<WorkflowInstance> {
    const definition = this.definitions.get(definitionId);
    if (!definition) {
      throw new Error(`Workflow definition "${definitionId}" not found.`);
    }

    // Enforce max concurrent workflows
    const runningCount = Array.from(this.instances.values())
      .filter(i => i.workflowStatus === 'running').length;
    if (runningCount >= this.config.maxConcurrent) {
      throw new Error(
        `Maximum concurrent workflows (${this.config.maxConcurrent}) reached. Wait for running workflows to complete.`
      );
    }

    // Create instance
    const instance: WorkflowInstance = {
      id: generateId('wf'),
      type: 'workflow_instance',
      version: '1.0.0',
      owner: 'system',
      status: 'active',
      createdAt: now(),
      updatedAt: now(),
      metadata: {},
      definitionId,
      intentId: intentId || generateId('intent'),
      workflowStatus: 'running',
      input,
      currentStep: 0,
      stepResults: [],
      startedAt: now(),
    };

    this.instances.set(instance.id, instance);
    this.save(instance);

    this.emitEvent('workflow.started', {
      workflowId: instance.id,
      definitionId,
      name: definition.name,
    });

    return this.run(instance, definition, 0);
  }

  /** Runs a workflow's top-level steps from `from` to the end, then saves how it ended */
  private async run(instance: WorkflowInstance, definition: WorkflowDefinition, from: number): Promise<WorkflowInstance> {
    try {
      await this.executeSteps(instance, definition.steps, from, true);

      instance.workflowStatus = 'completed';
      instance.completedAt = now();
      instance.updatedAt = now();

      this.emitEvent('workflow.completed', {
        workflowId: instance.id,
        durationMs: Date.now() - new Date(instance.startedAt!).getTime(),
        stepsExecuted: instance.stepResults.length,
      });
    } catch (error) {
      instance.workflowStatus = 'failed';
      instance.updatedAt = now();
      instance.error = {
        code: 'EXECUTION_FAILED',
        message: (error as Error).message,
      };

      this.emitEvent('workflow.failed', {
        workflowId: instance.id,
        error: (error as Error).message,
      });

      // Run compensation for completed steps (reverse order), then the run ends failed
      instance.workflowStatus = 'compensating';
      this.save(instance);
      await this.compensate(instance, definition.steps);
      instance.workflowStatus = 'failed';
      instance.updatedAt = now();
    }

    this.save(instance);
    return instance;
  }

  /**
   * Set the approval handler for human-in-the-loop steps.
   * This is called when a workflow reaches an approval gate.
   */
  onApproval(handler: ApprovalHandler): void {
    this.approvalHandler = handler;
  }

  /**
   * Approve or reject a pending workflow step externally.
   * Use this when the approval comes from a UI, API, or external system.
   */
  resolveApproval(workflowId: KernovaId, stepId: string, approved: boolean, reason?: string): void {
    const key = `${workflowId}:${stepId}`;
    const resolver = this.pendingApprovals.get(key);
    if (resolver) {
      resolver({ approved, reason });
      this.pendingApprovals.delete(key);
    }
  }

  /**
   * Get all workflows waiting for approval
   */
  getPendingApprovals(): Array<{ workflowId: KernovaId; stepId: string; stepName: string }> {
    return Array.from(this.instances.values())
      .filter(i => i.workflowStatus === 'waiting_approval')
      .map(i => {
        const def = this.definitions.get(i.definitionId);
        const step = def?.steps[i.currentStep];
        return { workflowId: i.id, stepId: step?.id || '', stepName: step?.name || '' };
      });
  }

  /**
   * Get a workflow instance
   */
  getInstance(id: KernovaId): WorkflowInstance | undefined {
    return this.instances.get(id) ?? this.interrupted.get(id) ?? (this.stopped ? undefined : this.store.load(id));
  }

  /**
   * List all workflow definitions
   */
  listDefinitions(): WorkflowDefinition[] {
    return Array.from(this.definitions.values());
  }

  /**
   * List running instances
   */
  listRunning(): WorkflowInstance[] {
    return Array.from(this.instances.values()).filter(i => i.workflowStatus === 'running');
  }

  /**
   * Execute a sequence of steps
   */
  private async executeSteps(instance: WorkflowInstance, steps: WorkflowStep[], from = 0, top = false): Promise<void> {
    // A top-level step is saved as done before the next one starts: a restart carries on from there
    const done = (next: number) => {
      if (!top) return;
      instance.metadata = { ...instance.metadata, nextStep: next };
      instance.updatedAt = now();
      this.save(instance);
    };
    for (let i = from; i < steps.length; i++) {
      const step = steps[i];
      if (top) instance.currentStep = i;
      instance.updatedAt = now();

      // Check condition
      if (step.condition && !this.evaluateCondition(step.condition, instance)) {
        instance.stepResults.push({
          stepId: step.id,
          status: 'skipped',
          durationMs: 0,
        });
        done(i + 1);
        continue;
      }

      // Execute step
      const result = await this.executeStep(instance, step);
      instance.stepResults.push(result);

      // Handle failure
      if (result.status === 'failed') {
        switch (step.onFailure) {
          case 'stop':
            throw new Error(`Step "${step.name}" failed: ${result.error}`);
          case 'continue':
            done(i + 1);
            continue;
          case 'retry':
            // Simple retry (once)
            const retryResult = await this.executeStep(instance, step);
            instance.stepResults[instance.stepResults.length - 1] = retryResult;
            if (retryResult.status === 'failed') {
              throw new Error(`Step "${step.name}" failed after retry: ${retryResult.error}`);
            }
            break;
          case 'compensate':
            throw new Error(`Step "${step.name}" failed, triggering compensation: ${result.error}`);
        }
      }
      done(i + 1);
    }
  }

  /**
   * Execute a single step
   */
  private async executeStep(instance: WorkflowInstance, step: WorkflowStep): Promise<StepResult> {
    const startTime = Date.now();
    const timeoutMs = step.timeoutMs || this.config.defaultStepTimeoutMs;

    this.emitEvent('workflow.step.started', {
      workflowId: instance.id,
      stepId: step.id,
      stepName: step.name,
      stepType: step.type,
    });

    try {
      let output: unknown;

      // Wrap execution with timeout
      const executionPromise = (async () => {
        switch (step.type) {
          case 'agent':
            return await this.executeAgentStep(instance, step);
          case 'tool':
            return await this.executeToolStep(instance, step);
          case 'approval':
            return await this.executeApprovalStep(instance, step);
          case 'parallel':
            return await this.executeParallelStep(instance, step);
          case 'condition':
            return await this.executeConditionStep(instance, step);
          case 'wait':
            return await this.executeWaitStep(instance, step);
          case 'transform':
            return this.executeTransformStep(instance, step);
          default:
            throw new Error(`Unknown step type: ${step.type}`);
        }
      })();

      // Apply timeout (cleared when the step ends, so it doesn't hold the process open)
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Step "${step.name}" timed out after ${timeoutMs}ms`)), timeoutMs);
      });

      try {
        output = await Promise.race([executionPromise, timeoutPromise]);
      } finally {
        clearTimeout(timer);
      }

      const durationMs = Date.now() - startTime;

      this.emitEvent('workflow.step.completed', {
        workflowId: instance.id,
        stepId: step.id,
        durationMs,
      });

      return { stepId: step.id, status: 'completed', output, durationMs };
    } catch (error) {
      const durationMs = Date.now() - startTime;

      this.emitEvent('workflow.step.failed', {
        workflowId: instance.id,
        stepId: step.id,
        error: (error as Error).message,
      });

      return { stepId: step.id, status: 'failed', error: (error as Error).message, durationMs };
    }
  }

  private async executeAgentStep(instance: WorkflowInstance, step: WorkflowStep): Promise<unknown> {
    const agentId = step.config.agentId;
    if (!agentId) throw new Error('Agent step requires agentId in config');

    // Find the agent in the registry
    const agents = this.agents.list();
    const agent = agents.find(a => a.id === agentId || a.name === agentId);
    if (!agent) {
      throw new Error(`Agent "${agentId}" not found. Available: ${agents.map(a => a.name).join(', ')}`);
    }

    // Select an instance and execute via the registry
    const intent: Intent = {
      id: generateId('intent'),
      type: 'intent' as const,
      version: '1.0.0',
      owner: instance.owner,
      status: 'active' as const,
      createdAt: now(),
      updatedAt: now(),
      metadata: {},
      intentType: 'action' as const,
      goal: (step.config.input as Record<string, unknown>)?.goal as string || step.name,
      priority: 'medium' as const,
      intentStatus: 'pending' as const,
      confidence: 0,
      source: { actorId: instance.id, channel: 'workflow' as const },
      temporal: {},
      dependencies: [],
      childIds: [],
      constraints: [],
      approvals: [],
      risk: { level: 'low' as const, factors: [], reversible: true },
    };

    const context: ComputedContext = {
      intentId: intent.id,
      memories: [],
      user: { userId: instance.owner, role: 'system', preferences: {} },
      permissions: ['*'],
      policies: [],
      knowledge: [],
      estimatedTokens: 0,
      computedAt: now(),
    };

    const agentInstance = await this.agents.selectAgent(intent, context);
    if (!agentInstance) {
      throw new Error(`No available instance for agent "${agentId}"`);
    }

    const result = await this.agents.execute(agentInstance, intent, context);
    return result;
  }

  private async executeToolStep(instance: WorkflowInstance, step: WorkflowStep): Promise<unknown> {
    const toolId = step.config.toolId;
    if (!toolId) throw new Error('Tool step requires toolId in config');

    const params = step.config.input || {};
    return this.plugins.executeTool(toolId, params as Record<string, unknown>);
  }

  private async executeApprovalStep(instance: WorkflowInstance, step: WorkflowStep): Promise<unknown> {
    instance.workflowStatus = 'waiting_approval';
    instance.updatedAt = now();
    this.save(instance);

    this.emitEvent('workflow.approval.requested', {
      workflowId: instance.id,
      stepId: step.id,
      stepName: step.name,
    });

    let result: { approved: boolean; reason?: string };

    if (this.approvalHandler) {
      // Use programmatic handler
      result = await this.approvalHandler(instance.id, step.id, step.name);
    } else {
      // Wait for external resolution via resolveApproval()
      result = await new Promise<{ approved: boolean; reason?: string }>((resolve) => {
        const key = `${instance.id}:${step.id}`;
        this.pendingApprovals.set(key, resolve);
      });
    }

    instance.workflowStatus = 'running';
    instance.updatedAt = now();
    this.save(instance);

    if (!result.approved) {
      throw new Error(`Approval denied: ${result.reason || 'No reason given'}`);
    }

    return { approved: true, reason: result.reason };
  }

  private async executeParallelStep(instance: WorkflowInstance, step: WorkflowStep): Promise<unknown> {
    const parallelSteps = step.config.parallel || [];
    if (parallelSteps.length === 0) return [];

    const results = await Promise.all(
      parallelSteps.map(s => this.executeStep(instance, s))
    );

    // Check if any failed
    const failures = results.filter(r => r.status === 'failed');
    if (failures.length > 0) {
      throw new Error(`${failures.length} parallel steps failed: ${failures.map(f => f.error).join('; ')}`);
    }

    return results.map(r => r.output);
  }

  private async executeConditionStep(instance: WorkflowInstance, step: WorkflowStep): Promise<unknown> {
    const branches = step.config.branches || [];

    for (const branch of branches) {
      if (this.evaluateCondition(branch.condition, instance)) {
        await this.executeSteps(instance, branch.steps);
        return { branch: branch.condition, executed: true };
      }
    }

    return { branch: 'none', executed: false };
  }

  private async executeWaitStep(instance: WorkflowInstance, step: WorkflowStep): Promise<unknown> {
    const durationMs = step.config.waitFor?.durationMs || 0;
    if (durationMs > 0) {
      // The deadline is saved with the run: after a restart, only the time left is waited
      const deadlines = { ...((instance.metadata?.waitUntil as Record<string, number> | undefined) ?? {}) };
      deadlines[step.id] ??= Date.now() + durationMs;
      instance.metadata = { ...instance.metadata, waitUntil: deadlines };
      this.save(instance);
      const left = deadlines[step.id] - Date.now();
      if (left > 0) await new Promise(resolve => setTimeout(resolve, left));
    }
    return { waited: durationMs };
  }

  private executeTransformStep(instance: WorkflowInstance, step: WorkflowStep): unknown {
    // Simple data transformation — just passes input through
    return step.config.input || {};
  }

  /**
   * Run compensation steps for failed workflow (reverse order)
   */
  private async compensate(instance: WorkflowInstance, steps: WorkflowStep[]): Promise<void> {
    const completedSteps = instance.stepResults
      .filter(r => r.status === 'completed')
      .reverse();

    for (const result of completedSteps) {
      const step = steps.find(s => s.id === result.stepId);
      if (step?.compensation) {
        try {
          await this.executeStep(instance, {
            id: `${step.id}_compensate`,
            name: `Undo: ${step.name}`,
            type: step.compensation.toolId ? 'tool' : 'agent',
            config: step.compensation,
            onFailure: 'continue',
          });
        } catch {
          // Best-effort compensation
        }
      }
    }

    instance.updatedAt = now();
  }

  /**
   * Evaluate a condition expression (simple truthy check for now)
   */
  private evaluateCondition(condition: string, instance: WorkflowInstance): boolean {
    // Simple evaluation: check if last step output is truthy
    // In production, use a proper expression engine
    if (condition === 'true') return true;
    if (condition === 'false') return false;

    // Check step results
    const lastResult = instance.stepResults[instance.stepResults.length - 1];
    if (condition === 'lastStep.success') {
      return lastResult?.status === 'completed';
    }

    return true; // Default: execute
  }

  private emitEvent(eventType: string, data: Record<string, unknown>): void {
    this.eventBus.publish({
      id: generateId('evt'),
      eventType,
      category: 'workflow' as any,
      severity: 'info',
      timestamp: now(),
      subjectId: (data.workflowId as string) || 'workflow-engine',
      subjectType: 'workflow',
      actorId: 'workflow-engine',
      correlationId: (data.workflowId as string) || generateId('cor'),
      data,
      metadata: { schemaVersion: '1.0.0', source: 'workflow-engine', environment: 'development' },
    });
  }
}
