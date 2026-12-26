import { describe, expect, it } from 'vitest';
import { detectPackageManager, installCommand, pnpmWorkspaceYaml, runScript, runScriptIn } from './package-manager.js';

describe('the package manager that started create-kernova-app', () => {
  it('comes from npm_config_user_agent', () => {
    expect(detectPackageManager({ npm_config_user_agent: 'pnpm/12.31.0 npm/? node/? win32 x64' })).toBe('pnpm');
    expect(detectPackageManager({ npm_config_user_agent: 'yarn/4.9.1 npm/? node/v24.12.0 linux x64' })).toBe('yarn');
    expect(detectPackageManager({ npm_config_user_agent: 'bun/1.3.0 npm/? node/v24.3.0 darwin arm64' })).toBe('bun');
    expect(detectPackageManager({ npm_config_user_agent: 'npm/11.6.0 node/v24.12.0 win32 x64' })).toBe('npm');
    expect(detectPackageManager({})).toBe('npm');
  });

  it("names its own commands; pnpm deploy and bun build are the tools' own, so those get run", () => {
    expect(runScript('npm', 'dev')).toBe('npm run dev');
    expect(runScript('pnpm', 'dev')).toBe('pnpm dev');
    expect(runScript('pnpm', 'deploy')).toBe('pnpm run deploy');
    expect(runScript('bun', 'build')).toBe('bun run build');
    expect(runScriptIn('npm', 'mobile', 'start')).toBe('npm --prefix mobile start');
    expect(runScriptIn('pnpm', 'mobile', 'start')).toBe('cd mobile && pnpm start');
    expect(installCommand('yarn')).toBe('yarn');
    expect(installCommand('pnpm')).toBe('pnpm install');
  });

  it("approves the install scripts the project needs, for pnpm 10 and pnpm 11+", () => {
    const yaml = pnpmWorkspaceYaml();
    expect(yaml).toContain('allowBuilds:\n  better-sqlite3: true\n  esbuild: true');
    expect(yaml).toContain('onlyBuiltDependencies:\n  - better-sqlite3\n  - esbuild');
    expect(yaml).not.toContain('packages:');
  });
});
