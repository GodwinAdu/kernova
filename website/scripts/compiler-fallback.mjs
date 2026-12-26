// Astro 7 compiles .astro files with a native program. Some Windows machines block unsigned
// native programs (Device Guard / App Control), and npm never installs Astro's WebAssembly build
// on its own. When the native one can't load, this installs the WebAssembly build, which Astro
// then uses. Runs before `dev` and `build`; does nothing where the native program loads.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const loads = (name) => {
  try {
    require(name);
    return true;
  } catch {
    return false;
  }
};

const nativeName = `@astrojs/compiler-binding-${process.platform}-${process.arch}${process.platform === 'win32' ? '-msvc' : ''}`;
const wasmName = '@astrojs/compiler-binding-wasm32-wasi';

if (process.platform !== 'win32' || loads(nativeName) || loads(wasmName)) process.exit(0);

// Same version as the binding package Astro installed
const { version } = require('@astrojs/compiler-binding/package.json');
console.log(`Astro's native compiler can't load here; installing ${wasmName}@${version} instead.`);
const res = spawnSync(`npm install --no-save --force --no-audit --no-fund ${wasmName}@${version}`, {
  stdio: 'inherit',
  shell: true,
});
process.exit(res.status ?? 1);
