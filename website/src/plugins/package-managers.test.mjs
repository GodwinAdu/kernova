// Run with: node --test src/plugins/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packageManagerVariants, remarkPackageManagers } from './package-managers.mjs';

const v = code => packageManagerVariants(code);

test('installs packages', () => {
  assert.deepEqual(v('npm install @kernova/sdk @kernova/types'), {
    npm: 'npm install @kernova/sdk @kernova/types',
    pnpm: 'pnpm add @kernova/sdk @kernova/types',
    yarn: 'yarn add @kernova/sdk @kernova/types',
    bun: 'bun add @kernova/sdk @kernova/types',
  });
  assert.equal(v('npm i -D typescript').bun, 'bun add -D typescript');
  assert.equal(v('npm install --save-dev vitest').pnpm, 'pnpm add -D vitest');
  assert.equal(v('npm install -g @kernova/cli').yarn, 'yarn global add @kernova/cli');
  assert.equal(v('npm install -g @kernova/cli').pnpm, 'pnpm add -g @kernova/cli');
  assert.equal(v('npm install').yarn, 'yarn install');
  assert.equal(v('npm ci').pnpm, 'pnpm install --frozen-lockfile');
  assert.equal(v('npm uninstall left-pad').bun, 'bun remove left-pad');
});

test('runs scripts', () => {
  assert.equal(v('npm run dev').pnpm, 'pnpm run dev');
  assert.equal(v('npm run dev -- --port 4000').yarn, 'yarn run dev --port 4000');
  assert.equal(v('npm test').bun, 'bun run test', "bun test is Bun's own runner");
  assert.equal(v('npm test').pnpm, 'pnpm test');
  assert.equal(v('npm start').yarn, 'yarn start');
});

test('creates projects', () => {
  const create = v('npx create-kernova-app my-app --template multi-agent');
  assert.equal(create.pnpm, 'pnpm create kernova-app my-app --template multi-agent');
  assert.equal(create.yarn, 'yarn create kernova-app my-app --template multi-agent');
  assert.equal(create.bun, 'bun create kernova-app my-app --template multi-agent');
  assert.equal(v('npx create-kernova-app@latest my-app').pnpm, 'pnpm create kernova-app@latest my-app');
  assert.equal(v('npm create kernova-app@latest my-app -- --yes').bun, 'bun create kernova-app@latest my-app --yes');
  assert.equal(v('npm init -y').pnpm, 'pnpm init');
  assert.equal(v('npm init -y').yarn, 'yarn init -y');
});

test('runs bins: installed ones from the project, others fetched', () => {
  assert.equal(v('npx tsc --noEmit').pnpm, 'pnpm exec tsc --noEmit');
  assert.equal(v('npx tsc --noEmit').yarn, 'yarn tsc --noEmit');
  assert.equal(v('npx tsc --noEmit').bun, 'bunx tsc --noEmit');
  assert.equal(v('npx tsx test.ts').pnpm, 'pnpm dlx tsx test.ts');
  assert.equal(v('npx tsx test.ts').yarn, 'yarn dlx tsx test.ts');
  assert.equal(v('npx -y http-echo-server 9000').bun, 'bunx http-echo-server 9000');
});

test('keeps the rest of the block', () => {
  const block = ['# Create the app', 'npx create-kernova-app my-app', 'cd my-app && npm run dev  # starts on :3000'].join('\n');
  assert.equal(
    v(block).pnpm,
    ['# Create the app', 'pnpm create kernova-app my-app', 'cd my-app && pnpm run dev  # starts on :3000'].join('\n'),
  );
  assert.equal(v('export OPENAI_API_KEY=sk-...\nnpx tsx examples/hello.ts').bun, 'export OPENAI_API_KEY=sk-...\nbunx tsx examples/hello.ts');
});

test('leaves blocks it cannot translate whole', () => {
  assert.equal(v('kernova dev'), undefined, 'no npm command');
  assert.equal(v('npm publish --access public'), undefined);
  assert.equal(v('npm install\nnpm config set registry x'), undefined);
  assert.equal(v('npm install --legacy-peer-deps'), undefined);
  assert.equal(v('npm run build --workspace=@kernova/core'), undefined, "npm's own flag");
  assert.equal(v('npm install x\npnpm add x'), undefined, 'already covers pnpm');
  assert.equal(v('# npm install is the old way\nkernova dev'), undefined, 'npm only in a comment');
});

test('the plugin groups variants and honours npm-only', () => {
  const tree = {
    type: 'root',
    children: [
      { type: 'code', lang: 'bash', meta: null, value: 'npm install @kernova/sdk' },
      { type: 'code', lang: 'bash', meta: 'npm-only', value: 'npm install @kernova/sdk' },
      { type: 'code', lang: 'ts', meta: null, value: '// npm install' },
    ],
  };
  remarkPackageManagers()(tree);
  const [group, plain, ts] = tree.children;
  assert.equal(group.data.hProperties.className[0], 'pm-group');
  const variants = group.children.slice(1);
  assert.deepEqual(variants.map(n => n.data.hProperties.dataPm), ['npm', 'pnpm', 'yarn', 'bun']);
  assert.equal(variants[2].children[0].value, 'yarn add @kernova/sdk');
  assert.equal('dataPagefindIgnore' in variants[0].data.hProperties, false);
  assert.equal(plain.type, 'code');
  assert.equal(plain.meta, null);
  assert.equal(ts.type, 'code');
});
