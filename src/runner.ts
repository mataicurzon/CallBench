import { randomUUID } from 'node:crypto';
import type { Report } from './report.js';

export type ArgumentValue = string | number | boolean;
export type Arguments = Readonly<Record<string, ArgumentValue>>;
export type ArgumentSpec = {
  type: 'string' | 'number' | 'boolean';
  default: ArgumentValue;
  editable: boolean;
  validate?: (value: ArgumentValue) => string | undefined;
};

export type RunContext = {
  runId: string;
  seed: string;
  sourceRunId?: string;
  signal: AbortSignal;
};

export type Registration = {
  checkId: string;
  revision: string;
  defaultSeed: string;
  seeds?: readonly string[];
  args: Readonly<Record<string, ArgumentSpec>>;
  timeoutMs?: number;
  execute: (args: Arguments, context: RunContext) => Promise<Pick<Report, 'claims' | 'checks' | 'artifacts'>>;
};

export type ReplayDescription = {
  checkId: string;
  revision: string;
  seed: string;
  effectiveArgs: Arguments;
  editableInputs: string[];
  fields: Record<string, Pick<ArgumentSpec, 'type' | 'default' | 'editable'>>;
};

type ReplayOptions = { stepId?: string; overrides?: Record<string, unknown> };

export function createRunner(registrations: readonly Registration[]) {
  const registry = new Map<string, Registration>();
  const key = (id: string, revision: string) => JSON.stringify([id, revision]);
  for (const registration of registrations) {
    const id = key(registration.checkId, registration.revision);
    if (registry.has(id)) throw new Error('Duplicate registered check revision: ' + id);
    registry.set(id, registration);
  }

  function resolve(checkId: string, revision: string): Registration {
    const registration = registry.get(key(checkId, revision));
    if (!registration) throw new Error('Unavailable local check revision: ' + checkId + '@' + revision);
    return registration;
  }

  function prepare(registration: Registration, seed: string, inputs?: Record<string, unknown>, overrides: Record<string, unknown> = {}): ReplayDescription {
    if (!(registration.seeds ?? [registration.defaultSeed]).includes(seed)) {
      throw new Error('Unavailable local seed: ' + seed);
    }
    for (const field of Object.keys(inputs ?? {})) {
      if (!Object.hasOwn(registration.args, field)) throw new Error('Unknown recorded argument: ' + field);
    }
    for (const field of Object.keys(overrides)) {
      if (!Object.hasOwn(registration.args, field)) throw new Error('Unknown argument: ' + field);
      if (!registration.args[field].editable) throw new Error('Argument is fixed: ' + field);
    }
    const effectiveArgs = Object.fromEntries(Object.entries(registration.args).map(([field, spec]) => {
      if (inputs && !Object.hasOwn(inputs, field)) throw new Error('Missing recorded argument: ' + field);
      const value = Object.hasOwn(overrides, field) ? overrides[field] : inputs ? inputs[field] : spec.default;
      if (typeof value !== spec.type || (typeof value === 'number' && !Number.isFinite(value))) {
        throw new Error('Argument ' + field + ' must be ' + (spec.type === 'number' ? 'a finite number' : 'a ' + spec.type));
      }
      if (!spec.editable && value !== spec.default) throw new Error('Recorded argument differs from the fixed local value: ' + field);
      const error = spec.validate?.(value as ArgumentValue);
      if (error) throw new Error('Argument ' + field + ': ' + error);
      return [field, value as ArgumentValue];
    }));
    return {
      checkId: registration.checkId,
      revision: registration.revision,
      seed,
      effectiveArgs,
      editableInputs: Object.keys(registration.args).filter(field => registration.args[field].editable),
      fields: Object.fromEntries(Object.entries(registration.args).map(([field, spec]) => [field, {
        type: spec.type, default: spec.default, editable: spec.editable,
      }])),
    };
  }

  function fromReport(report: Report, options: ReplayOptions): ReplayDescription {
    if (options.stepId !== undefined) {
      const recipe = report.checks.find(check => check.id === options.stepId)?.replay;
      if (!recipe) throw new Error('No registered replay recipe for check: ' + options.stepId);
      const registration = resolve(recipe.checkId, recipe.revision);
      return prepare(registration, registration.defaultSeed, recipe.inputs, options.overrides);
    }
    const scenario = report.scenario;
    if (!scenario) throw new Error('No registered scenario in this report');
    return prepare(resolve(scenario.checkId, scenario.revision), scenario.seed, scenario.effectiveArgs, options.overrides);
  }

  async function execute(description: ReplayDescription, sourceRunId?: string): Promise<Report> {
    const { checkId, revision, seed, effectiveArgs } = description;
    const registration = resolve(checkId, revision);
    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    const signal = AbortSignal.timeout(registration.timeoutMs ?? 10_000);
    let evidence: Pick<Report, 'claims' | 'checks' | 'artifacts'>;
    try {
      // Trusted registrations must observe the signal and await their cleanup before returning.
      evidence = await registration.execute(effectiveArgs, { runId, seed, sourceRunId, signal });
      signal.throwIfAborted();
    } catch (error) {
      evidence = {
        claims: [],
        checks: [{
          id: 'runner-error',
          operation: { kind: 'native', description: 'Execute registered check ' + checkId },
          expected: 'Registered check completes',
          status: 'error',
          reason: signal.aborted ? 'Registered check timed out' : error instanceof Error ? error.message : String(error),
        }],
        artifacts: [],
      };
    }
    return {
      schemaVersion: '0', runId, ...(sourceRunId ? { sourceRunId } : {}),
      startedAt, producer: 'CallBench local runner', origin: 'runner', environment: 'local',
      scenario: { checkId, revision, seed, effectiveArgs },
      ...evidence,
    };
  }

  return {
    run(checkId: string, revision: string, options: Pick<ReplayOptions, 'overrides'> & { seed?: string } = {}) {
      const registration = resolve(checkId, revision);
      return execute(prepare(registration, options.seed ?? registration.defaultSeed, undefined, options.overrides));
    },
    describeReplay(report: Report, stepId?: string, overrides?: Record<string, unknown>) {
      return fromReport(report, { stepId, overrides });
    },
    rerun(report: Report, options: ReplayOptions = {}) {
      return execute(fromReport(report, options), report.runId);
    },
  };
}

export type Runner = ReturnType<typeof createRunner>;
