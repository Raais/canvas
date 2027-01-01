/// <reference lib="webworker" />
import ts from 'typescript';
import { ES2022_LIB_FILES } from './compiler-libs';
import { GUEST_AMBIENT } from './guest-ambient';
import { LIMITS } from './limits';
import {
  utf8Bytes,
  validateCompileRequest,
  type CompileDiagnostic,
  type CompileResult,
} from './protocol';

const libs = new Map<string, string>(Object.entries(ES2022_LIB_FILES));
libs.set('guest-ambient.d.ts', GUEST_AMBIENT);

function loc(source: string, pos: number | undefined): { line: number | null; column: number | null } {
  if (pos === undefined) return { line: null, column: null };
  const before = source.slice(0, pos);
  const line = before.split('\n').length;
  const column = before.length - before.lastIndexOf('\n');
  return { line, column };
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function diagnosticOf(source: string, diagnostic: ts.Diagnostic): CompileDiagnostic {
  const message = clip(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'), LIMITS.diagnosticChars);
  const position = loc(source, diagnostic.start);
  return {
    severity: diagnostic.category === ts.DiagnosticCategory.Error ? 'error' : 'warning',
    code: diagnostic.code,
    message,
    line: position.line,
    column: position.column,
  };
}

function hasForbiddenModuleSyntax(source: string): boolean {
  const file = ts.createSourceFile('script.ts', source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (
      ts.isImportDeclaration(node)
      || ts.isImportEqualsDeclaration(node)
      || ts.isExportDeclaration(node)
      || ts.isExportAssignment(node)
      || ts.isExportSpecifier(node)
      || (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
    ) {
      found = true;
      return;
    }
    if (
      (ts.isFunctionDeclaration(node)
        || ts.isClassDeclaration(node)
        || ts.isVariableStatement(node)
        || ts.isInterfaceDeclaration(node)
        || ts.isTypeAliasDeclaration(node)
        || ts.isEnumDeclaration(node)
        || ts.isModuleDeclaration(node))
      && node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword || modifier.kind === ts.SyntaxKind.DefaultKeyword)
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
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
      if (name === fileName || name === 'guest-ambient.d.ts') return true;
      const base = name.slice(name.lastIndexOf('/') + 1);
      return libs.has(base);
    },
    readFile(name) {
      if (name === fileName) return source;
      if (name === 'guest-ambient.d.ts') return GUEST_AMBIENT;
      const base = name.slice(name.lastIndexOf('/') + 1);
      return libs.get(base);
    },
    directoryExists: () => true,
    getDirectories: () => [],
  };
}

function post(result: CompileResult): void {
  self.postMessage(result);
}

self.onmessage = (event: MessageEvent<unknown>) => {
  const started = performance.now();
  const checked = validateCompileRequest(event.data);
  const compilerVersion = ts.version;
  if (!checked.ok) {
    post({
      type: 'compiled',
      jobId: 'invalid',
      generation: 0,
      ok: false,
      kind: 'invalid-request',
      message: checked.message,
      diagnostics: [],
      compilerVersion,
      durationMs: performance.now() - started,
    });
    return;
  }
  const { jobId, generation, source } = checked.request;
  try {
    if (hasForbiddenModuleSyntax(source)) {
      post({
        type: 'compiled',
        jobId,
        generation,
        ok: false,
        kind: 'compile-error',
        message: 'imports and exports are not available in the guest',
        diagnostics: [],
        compilerVersion,
        durationMs: performance.now() - started,
      });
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
    const program = ts.createProgram(['script.ts', 'guest-ambient.d.ts'], options, createHost(source));
    const syntactic = program.getSyntacticDiagnostics();
    const semantic = program.getSemanticDiagnostics().filter((item) => item.file?.fileName === 'script.ts' || item.file === undefined);
    const diagnostics = [...syntactic, ...semantic]
      .slice(0, LIMITS.diagnosticCount)
      .map((item) => diagnosticOf(source, item));
    const errors = diagnostics.filter((item) => item.severity === 'error');
    if (errors.length > 0) {
      const first = errors[0]!;
      post({
        type: 'compiled',
        jobId,
        generation,
        ok: false,
        kind: syntactic.length > 0 ? 'syntax-error' : 'compile-error',
        message: first.message,
        diagnostics,
        compilerVersion,
        durationMs: performance.now() - started,
      });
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
    if (utf8Bytes(transpiled.outputText) > LIMITS.emittedBytes) {
      post({
        type: 'compiled',
        jobId,
        generation,
        ok: false,
        kind: 'compile-error',
        message: 'emitted JavaScript exceeds the emitted-code limit',
        diagnostics,
        compilerVersion,
        durationMs: performance.now() - started,
      });
      return;
    }
    const sourceMap = transpiled.sourceMapText ?? null;
    if (sourceMap && utf8Bytes(sourceMap) > LIMITS.emittedBytes) {
      post({
        type: 'compiled',
        jobId,
        generation,
        ok: false,
        kind: 'compile-error',
        message: 'source map exceeds the emitted-code limit',
        diagnostics,
        compilerVersion,
        durationMs: performance.now() - started,
      });
      return;
    }
    post({
      type: 'compiled',
      jobId,
      generation,
      ok: true,
      js: transpiled.outputText,
      sourceMap,
      diagnostics,
      compilerVersion,
      target: 'ES2022',
      durationMs: performance.now() - started,
    });
  } catch (error) {
    post({
      type: 'compiled',
      jobId,
      generation,
      ok: false,
      kind: 'internal-trap',
      message: clip(error instanceof Error ? error.message : 'compiler failed', LIMITS.errorChars),
      diagnostics: [],
      compilerVersion,
      durationMs: performance.now() - started,
    });
  }
};
