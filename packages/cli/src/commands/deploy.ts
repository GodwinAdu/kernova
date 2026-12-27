/**
 * kernova deploy
 *
 * Deploys the project to Kernova Cloud (or generates deploy artifacts). Any project deploys to
 * Kernova Cloud, not only Kernova ones: Next.js, Vite, Express, Python, Go, Rust, Ruby, PHP,
 * Bun, Deno, static sites, or anything with a Dockerfile. Settings go in kernova.json.
 *
 * Usage:
 *   kernova deploy              # Deploy everything to Kernova Cloud
 *   kernova deploy --env-file .env.local   # …and send these environment variables (stored encrypted)
 *   kernova deploy --agents-only   # Deploy only agents
 *   kernova deploy --app-only      # Deploy only frontend
 *   kernova deploy docker       # Generate Docker artifacts (self-host)
 *   kernova deploy node         # Generate Node.js production entry
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { createReadStream, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { printBanner, success, info, error, warn } from '../ui.js';
import { parseEnv } from '../env-file.js';

interface DeployOptions {
  target: 'cloud' | 'docker' | 'node';
  agentsOnly: boolean;
  appOnly: boolean;
  /** Environment variables to send with a cloud deploy (`--env-file .env.local`) */
  envFile?: string;
}

function parseDeployArgs(args: string[]): DeployOptions {
  const options: DeployOptions = {
    target: 'cloud',
    agentsOnly: args.includes('--agents-only'),
    appOnly: args.includes('--app-only'),
  };

  // Check for explicit target
  if (args.includes('docker')) options.target = 'docker';
  else if (args.includes('node')) options.target = 'node';

  const envIdx = args.indexOf('--env-file');
  if (envIdx !== -1 && args[envIdx + 1]) options.envFile = args[envIdx + 1];

  if (args.includes('--region')) {
    warn('--region is not used: Kernova Cloud chooses the server. The deploy goes ahead without it.');
  }

  return options;
}

export async function handleDeploy(args: string[]): Promise<void> {
  const projectRoot = resolve(process.cwd());
  const options = parseDeployArgs(args);

  printBanner();

  // Detect project type
  const hasConfigTs = existsSync(join(projectRoot, 'kernova.config.ts'));
  const hasConfigJson = existsSync(join(projectRoot, 'kernova.config.json'));
  const hasAgents = existsSync(join(projectRoot, 'agents'));
  const hasApp = existsSync(join(projectRoot, 'app'));

  const isKernova = hasConfigTs || hasConfigJson;

  // Kernova Cloud runs any project (it detects the stack); the Docker and Node.js artifacts
  // below are written for Kernova projects
  if (!isKernova && options.target !== 'cloud') {
    error(`"kernova deploy ${options.target}" writes deploy files for Kernova projects (kernova.config.ts).`);
    info('To deploy any other app, run "kernova deploy": Kernova Cloud works out how to build and run it.');
    process.exit(1);
  }

  const projectName = projectNameOf(projectRoot, hasConfigJson);

  switch (options.target) {
    case 'cloud':
      await deployToCloud(projectRoot, projectName, isKernova && hasApp, isKernova && hasAgents, options);
      break;
    case 'docker':
      deployDocker(projectRoot, projectName, hasApp, hasAgents, options);
      break;
    case 'node':
      deployNode(projectRoot, projectName);
      break;
  }
}

async function deployToCloud(
  projectRoot: string,
  name: string,
  hasApp: boolean,
  hasAgents: boolean,
  options: DeployOptions
): Promise<void> {
  info(`Deploying "${name}" to Kernova Cloud...`);
  console.log('');

  const deployParts: string[] = [];
  if (hasApp && !options.agentsOnly) deployParts.push('frontend');
  if (hasAgents && !options.appOnly) deployParts.push('agents');
  console.log(`  Deploying: ${deployParts.length ? deployParts.join(' + ') : 'the project (Kernova Cloud detects how to build and run it)'}`);
  console.log('');

  // The saved login, or $KERNOVA_CLOUD_TOKEN in CI
  const { cloudSession } = await import('../cloud.js');
  const credentials = cloudSession();
  if (!credentials) {
    error('Not logged in. Run "kernova login" first, or set KERNOVA_CLOUD_TOKEN to an API key.');
    process.exit(1);
  }

  // Secrets go only when asked for, with --env-file (they're saved, encrypted, for later deploys)
  let env: Record<string, string> | undefined;
  if (options.envFile) {
    const envPath = resolve(projectRoot, options.envFile);
    if (!existsSync(envPath)) {
      error(`--env-file: ${options.envFile} not found`);
      process.exit(1);
    }
    env = parseEnv(readFileSync(envPath, 'utf-8'));
    info(`Sending ${Object.keys(env).length} environment variables from ${options.envFile} (stored encrypted)`);
  }

  const manifest = {
    name,
    version: '0.1.0',
    timestamp: new Date().toISOString(),
    parts: { app: hasApp && !options.agentsOnly, agents: hasAgents && !options.appOnly },
  };

  let data: any;
  try {
    const response = await fetch(`${credentials.cloudUrl}/api/deploy`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${credentials.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectName: name, manifest, commitMsg: gitCommitMessage(projectRoot), commitHash: gitCommit(projectRoot), ...(env && { env }) }),
    });
    data = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    if (!response.ok) {
      error(`Deploy failed: ${data.error || response.statusText}`);
      process.exit(1);
    }
  } catch (err: any) {
    error(err.cause?.code === 'ENOTFOUND' || err.cause?.code === 'ECONNREFUSED'
      ? 'Cannot reach Kernova Cloud. Check your internet connection.'
      : `Deploy failed: ${err.message}`);
    process.exit(1);
  }

  const deployment = data.deployment ?? {};
  if (!data.upload) {
    // A Kernova Cloud without its own host (older setups) deploys from your Git repository
    info(data.message ?? `Deployment ${deployment.id ?? ''} queued.`);
    return;
  }

  // Package the project (no dependencies, build output, secrets, or local data) and upload it
  info('Packaging...');
  const archive = join(tmpdir(), `kernova-${deployment.id}.tar.gz`);
  await packProject(projectRoot, archive);
  const size = statSync(archive).size;
  success(`Packaged (${(size / 1024 / 1024).toFixed(1)} MB)`);

  info('Uploading...');
  try {
    const uploaded = await fetch(data.upload.uploadUrl, {
      method: 'PUT',
      headers: { 'Authorization': `Bearer ${data.upload.uploadToken}`, 'Content-Type': 'application/gzip', 'Content-Length': String(size) },
      body: Readable.toWeb(createReadStream(archive)) as unknown as RequestInit['body'],
      // Node needs this to send a stream as a request body
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    if (!uploaded.ok) {
      const body = await uploaded.json().catch(() => ({}));
      error(`Upload failed: ${(body as any).error ?? `HTTP ${uploaded.status}`}`);
      process.exit(1);
    }
  } finally {
    rmSync(archive, { force: true });
  }
  success('Uploaded. Building on Kernova Cloud:');
  console.log('');

  // Follow the build, printing its log as it grows
  let printed = 0;
  const started = Date.now();
  for (;;) {
    await new Promise(r => setTimeout(r, 2000));
    let status: any;
    try {
      const res = await fetch(`${credentials.cloudUrl}/api/deploy/${deployment.id}`, { headers: { 'Authorization': `Bearer ${credentials.apiKey}` } });
      status = await res.json();
    } catch {
      continue; // a blip: try again
    }
    const log: string = status.log ?? '';
    if (log.length > printed) {
      for (const line of log.slice(printed).split('\n').filter(Boolean)) console.log(`    ${line}`);
      printed = log.length;
    }
    if (status.status === 'SUCCESS') {
      console.log('');
      console.log('  ┌──────────────────────────────────────────────────┐');
      console.log('  │  ✅ Deployed                                      │');
      console.log('  ├──────────────────────────────────────────────────┤');
      // A worker runs in the background, with no web address
      console.log(status.type === 'worker' || !status.url ? '  │  Running as a background worker (no web address)' : `  │  URL:  ${status.url}`);
      console.log(`  │  ID:   ${deployment.id}`);
      console.log('  └──────────────────────────────────────────────────┘');
      console.log('');
      return;
    }
    if (status.status === 'FAILED') {
      console.log('');
      error(`Deploy failed${status.error ? `: ${status.error.split('\n')[0]}` : ''}`);
      process.exit(1);
    }
    if (Date.now() - started > 20 * 60_000) {
      warn(`Still ${String(status.status).toLowerCase()} after 20 minutes. Check the dashboard for deployment ${deployment.id}.`);
      return;
    }
  }
}

/** Files never uploaded: dependencies, build output and caches, secrets, local data */
export const UPLOAD_EXCLUDES = [
  'node_modules', '.next', '.nuxt', '.output', '.svelte-kit', '.turbo', '.vercel', '.git', '.env', '.env.*',
  'kernova-data', '.kernova-deploy', '.kernova-build', '.expo', '*.db', '*.db-wal', '*.db-shm', '*.log',
  '.venv', 'venv', '__pycache__', '*.pyc', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.DS_Store',
];

/** What to leave out of this project's upload: the list above, Rust's target/, and .kernovaignore */
export function uploadExcludes(projectRoot: string): string[] {
  const excludes = [...UPLOAD_EXCLUDES];
  if (existsSync(join(projectRoot, 'Cargo.toml'))) excludes.push('target');
  const ignoreFile = join(projectRoot, '.kernovaignore');
  if (existsSync(ignoreFile)) {
    for (const line of readFileSync(ignoreFile, 'utf-8').split(/\r?\n/)) {
      const pattern = line.trim().replace(/^\/+/, '').replace(/\/+$/, '');
      if (pattern && !pattern.startsWith('#') && !pattern.startsWith('!')) excludes.push(pattern);
    }
  }
  return excludes;
}

/** The project's name: kernova.config.json's or kernova.json's "name", package.json's, or the folder's */
export function projectNameOf(projectRoot: string, hasConfigJson = existsSync(join(projectRoot, 'kernova.config.json'))): string {
  const read = (file: string): { name?: unknown } | undefined => {
    try { return JSON.parse(readFileSync(join(projectRoot, file), 'utf-8')); } catch { return undefined; }
  };
  const named = [hasConfigJson ? read('kernova.config.json') : undefined, read('kernova.json'), read('package.json')]
    .map(file => (typeof file?.name === 'string' ? file.name.trim() : ''))
    .find(Boolean);
  // npm scopes ("@me/app") aren't part of a web address
  return (named ?? basename(projectRoot)).replace(/^@[^/]+\//, '') || 'kernova-app';
}

/**
 * The system's tar. On Windows, its own by full path: in Git Bash, "tar" is Git's GNU tar,
 * which takes the C: of an archive path for the name of another computer
 */
export function tarCommand(env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform !== 'win32') return 'tar';
  const own = join(env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows', 'System32', 'tar.exe');
  return existsSync(own) ? own : 'tar';
}

/** Packs the project with the system's tar (on Windows 10+, macOS, and Linux alike) */
function packProject(projectRoot: string, archive: string): Promise<void> {
  return new Promise((resolvePack, reject) => {
    const args = ['-czf', archive, ...uploadExcludes(projectRoot).map(p => `--exclude=${p}`), '-C', projectRoot, '.'];
    const child = spawn(tarCommand(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', err => reject(new Error(`tar isn't available: ${err.message}`)));
    child.on('close', code => (code === 0 ? resolvePack() : reject(new Error(`Packaging failed: ${stderr.trim()}`))));
  });
}

function gitCommit(projectRoot: string): string | undefined {
  try { return execSync('git rev-parse --short HEAD', { cwd: projectRoot, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined; } catch { return undefined; }
}

function gitCommitMessage(projectRoot: string): string {
  try { return execSync('git log -1 --format=%s', { cwd: projectRoot, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'Deployed via kernova deploy'; } catch { return 'Deployed via kernova deploy'; }
}

function deployDocker(
  projectRoot: string,
  name: string,
  hasApp: boolean,
  hasAgents: boolean,
  options: DeployOptions
): void {
  info(`Generating Docker deployment for "${name}"...`);
  console.log('');

  // Framework projects (kernova.config.ts) run with `kernova start`; others use their own scripts
  const isFramework = existsSync(join(projectRoot, 'kernova.config.ts'));
  const withApp = isFramework && hasApp && !options.agentsOnly;
  const port = withApp ? 3000 : 4555;

  // The whole project is copied (minus .dockerignore) so agents, tools, middleware, skills,
  // triggers, and memory folders are all included. Node 24 runs the .ts agent files directly.
  const dockerfile = !isFramework
    ? `# Core project: built with its own scripts, started with \`npm start\`
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build --if-present && npm prune --omit=dev

ENV NODE_ENV=production
CMD ["npm", "start"]
`
    : withApp
    ? `# Multi-stage: build frontend + run agents
FROM node:24-alpine AS frontend-build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npx next build

FROM node:24-alpine AS production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
COPY --from=frontend-build /app/.next ./.next
# What "kernova start" runs (also what "kernova build" would record)
RUN mkdir -p .kernova-build && echo '{"hasApp":true,"hasAgents":true}' > .kernova-build/manifest.json

ENV NODE_ENV=production
ENV PORT=${port}
EXPOSE ${port}

CMD ["node", "node_modules/.bin/kernova", "start"]
`
    : `# Agents-only container
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# What "kernova start" runs (also what "kernova build" would record)
RUN mkdir -p .kernova-build && echo '{"hasApp":false,"hasAgents":true}' > .kernova-build/manifest.json

ENV NODE_ENV=production
ENV KERNOVA_HOST=0.0.0.0
EXPOSE ${port}

CMD ["node", "node_modules/.bin/kernova", "start", "--agents-only"]
`;

  writeFileSync(join(projectRoot, 'Dockerfile'), dockerfile);
  success('Generated Dockerfile');

  writeFileSync(join(projectRoot, '.dockerignore'), `node_modules
.next
.git
.env.local
.env
kernova-data
`);
  success('Generated .dockerignore');

  console.log('');
  info('Build and run:');
  console.log(`    docker build -t ${name} .`);
  console.log(isFramework
    ? `    docker run -p ${port}:${port} --env-file .env.local ${name}`
    : `    docker run --env-file .env ${name}`);
  if (!isFramework && hasAgents) {
    console.log('');
    info('Your start script decides what runs. To serve agent config files, add @kernova/cli and use:');
    console.log('    "start": "kernova serve --config ./agents --port 3000 --host 0.0.0.0"');
  }
  console.log('');
}

function deployNode(projectRoot: string, name: string): void {
  info(`Generating Node.js production entry for "${name}"...`);

  writeFileSync(join(projectRoot, 'start.ts'), `/**
 * Production entry point — runs both frontend and agent backend.
 * Generated by: kernova deploy node
 */
import { createServer } from '@kernova/framework/server';

const port = parseInt(process.env.PORT || '4555');

async function main() {
  await createServer({
    projectRoot: import.meta.dirname,
    port,
  });

  console.log(\`[kernova] Production server running on port \${port}\`);
}

main().catch((err) => {
  console.error('[kernova] Fatal:', err.message);
  process.exit(1);
});
`);

  success('Generated start.ts');
  console.log('');
  info('Run in production:');
  console.log('    npx next build');
  console.log('    NODE_ENV=production npx tsx start.ts');
  console.log('');
}
