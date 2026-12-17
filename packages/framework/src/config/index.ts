/**
 * defineConfig — Project configuration.
 *
 * Usage:
 *   // kernova.config.ts
 *   import { defineConfig } from '@kernova/framework/config';
 *
 *   export default defineConfig({
 *     name: 'my-support-app',
 *     model: {
 *       provider: 'openai',
 *       model: 'gpt-4o',
 *     },
 *     memory: {
 *       provider: 'local',
 *       embeddingModel: 'text-embedding-3-small',
 *     },
 *     gateway: {
 *       openaiCompat: true,
 *       cors: ['https://myapp.com'],
 *       rateLimit: { requests: 100, window: '1m' },
 *     },
 *     app: {
 *       framework: 'next',
 *       port: 3000,
 *     },
 *   });
 */

import type { KernovaFrameworkConfig } from '../types/config.js';

/**
 * Define the project configuration.
 * This is the root config file that ties everything together.
 */
export function defineConfig(config: KernovaFrameworkConfig): KernovaFrameworkConfig {
  if (!config.name) {
    throw new Error('defineConfig: "name" is required');
  }
  for (const line of unusedSettings(config)) console.warn(`[kernova] ${line}`);

  // No default `model`: without one, the kernel uses the first provider it finds an API key for
  return {
    version: '0.1.0',
    memory: {
      provider: 'local',
    },
    gateway: {
      openaiCompat: true,
      cors: ['*'],
    },
    app: {
      framework: 'next',
      port: 3000,
    },
    ...config,
  };
}

/**
 * Settings that are accepted for older configs but do nothing, each with what to do instead.
 * Nothing reads them: Kernova Cloud picks the server and scales apps itself.
 */
export function unusedSettings(config: KernovaFrameworkConfig): string[] {
  const lines: string[] = [];
  const deploy = config.deploy;
  if (deploy?.region !== undefined) {
    lines.push('deploy.region is not used: Kernova Cloud chooses the server. Remove it from kernova.config.ts.');
  }
  if (deploy?.scale !== undefined) {
    lines.push(`deploy.scale is not used: set the most copies in the project's Settings > Scaling, or kernova.json "scale": { "max": N }.`);
  }
  if (deploy?.domain !== undefined) {
    lines.push(`deploy.domain is not used: add domains in the project's Domains tab in the dashboard.`);
  }
  if (deploy?.env !== undefined) {
    lines.push(`deploy.env is not used: set variables in the project's Environment tab in the dashboard, or with "kernova env".`);
  }
  if (config.memory?.provider === 'cloud') {
    lines.push('memory.provider "cloud" does not exist: the local SQLite memory is used. Remove it, or choose another provider.');
  }
  return lines;
}
