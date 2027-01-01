/// <reference lib="webworker" />
import ts from 'typescript';
import { validateCompileRequest, type CompileDiagnostic, type CompileResult } from './protocol';

const libModules = import.meta.glob('../node_modules/typescript/lib/lib*.d.ts', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

const libs = new Map<string, string>();
for (const [path, text] of Object.entries(libModules)) {
  libs.set(path.slice(path.lastIndexOf('/') + 1), text);
}

function loc(source: string, pos: number | undefined): { line: number | null; column: number | null } {
  if (pos === undefined) return { line: null, column: null };
  const before = source.slice(0, pos);
  const line = before.split('\n').length;
  const column = before.length - before.lastIndexOf('\n');
  return { line, column };
}

function diagnosticOf(source: string, diagnostic: ts.Diagnostic): CompileDiagnostic {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  const position = loc(source, diagnostic.start);
  return {
    severity: diagnostic.category === ts.DiagnosticCategory.Error ? 'error' : 'warning',
    code: diagnostic.code,
    message,
    line: position.line,
    column: position.column,
  };
}

function createHost(source: string): ts.CompilerHost {
  const fileName = 'script.ts';
  return {
    getSourceFile(name) {
      if (name === fileName) {
        return ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
      }
      const base = name.slice(name.lastIndexOf('/') + 1);
      const lib = libs.get(base);
      if (lib !== undefined) {
        return ts.createSourceFile(name, lib, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
      }
      return undefined;
    },
    getDefaultLibFileName: () => 'lib.es2022.d.ts',
    writeFile() {},
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists(name) {
      if (name === fileName) return true;
      const base = name.slice(name.lastIndexOf('/') + 1);
      return libs.has(base);
    },
    readFile(name) {
      if (name === fileName) return source;
      const base = name.slice(name.lastIndexOf('/') + 1);
      return libs.get(base);
    },
    directoryExists: () => true,
    getDirectories: () => [],
  };
}

self.onmessage = (event: MessageEvent<unknown>) => {
  const started = performance.now();
  const checked = validateCompileRequest(event.data);
  const compilerVersion = ts.version;
  if (!checked.ok) {
    const result: CompileResult = {
      type: 'compiled',
      jobId: 'invalid',
      generation: 0,
      ok: false,
      kind: 'invalid-request',
      message: checked.message,
      diagnostics: [],
      compilerVersion,
      durationMs: performance.now() - started,
    };
    self.postMessage(result);
    return;
  }
  const { jobId, generation, source } = checked.request;
  try {
    if (/\bimport\s|\bexport\s|\bfrom\s+['"]/.test(source) && /^\s*(import|export)\b/m.test(source)) {
      const result: CompileResult = {
        type: 'compiled',
        jobId,
        generation,
        ok: false,
        kind: 'compile-error',
        message: 'imports and exports are not available in the R0 guest',
        diagnostics: [],
        compilerVersion,
        durationMs: performance.now() - started,
      };
      self.postMessage(result);
      return;
    }

    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      strict: true,
      noEmitOnError: false,
      lib: ['lib.es2022.d.ts'],
      types: [],
      skipLibCheck: true,
      sourceMap: true,
      inlineSourceMap: false,
    };
    const program = ts.createProgram(['script.ts'], options, createHost(source));
    const syntactic = program.getSyntacticDiagnostics();
    const semantic = program.getSemanticDiagnostics();
    const diagnostics = [...syntactic, ...semantic].map((item) => diagnosticOf(source, item));
    const errors = diagnostics.filter((item) => item.severity === 'error');
    if (errors.length > 0) {
      const first = errors[0]!;
      const result: CompileResult = {
        type: 'compiled',
        jobId,
        generation,
        ok: false,
        kind: syntactic.length > 0 ? 'syntax-error' : 'compile-error',
        message: first.message,
        diagnostics,
        compilerVersion,
        durationMs: performance.now() - started,
      };
      self.postMessage(result);
      return;
    }

    const transpiled = ts.transpileModule(source, {
      fileName: 'script.ts',
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        sourceMap: true,
        strict: true,
      },
      reportDiagnostics: true,
    });
    const result: CompileResult = {
      type: 'compiled',
      jobId,
      generation,
      ok: true,
      js: transpiled.outputText,
      sourceMap: transpiled.sourceMapText ?? null,
      diagnostics,
      compilerVersion,
      target: 'ES2022',
      durationMs: performance.now() - started,
    };
    self.postMessage(result);
  } catch (error) {
    const result: CompileResult = {
      type: 'compiled',
      jobId,
      generation,
      ok: false,
      kind: 'internal-trap',
      message: error instanceof Error ? error.message : String(error),
      diagnostics: [],
      compilerVersion,
      durationMs: performance.now() - started,
    };
    self.postMessage(result);
  }
};
