// Loader for the Node test runner and the eval. No dependency is added:
// .ts files use Node's built in type stripping, and .tsx files are compiled
// with the TypeScript package that is already a dev dependency.
// It resolves imports the way the Next build does: no file extension, and "@/" for the repo root.
import { registerHooks } from 'node:module';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TRY = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx'];
let ts = null;

function findFile(base) {
  for (const ext of TRY) {
    const p = base + ext;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    let base = null;
    if (specifier.startsWith('@/')) base = join(ROOT, specifier.slice(2));
    else if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
      base = resolvePath(dirname(fileURLToPath(context.parentURL)), specifier);
    }
    if (base) {
      const file = findFile(base);
      if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.tsx')) {
      if (!ts) ts = process.getBuiltinModule('node:module').createRequire(import.meta.url)('typescript');
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const out = ts.transpileModule(source, {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: fileURLToPath(url),
      });
      return { format: 'module', source: out.outputText, shortCircuit: true };
    }
    if (url.endsWith('.ts') && !url.includes('/node_modules/')) return nextLoad(url, { ...context, format: 'module-typescript' });
    return nextLoad(url, context);
  },
});
