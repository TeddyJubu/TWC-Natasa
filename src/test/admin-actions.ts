// Finds the admin actions in the code, for Eve's coverage test (src/features/eve/coverage.test.ts). It reads the source
// with TypeScript's own parser, as plain { path, text } files, so each rule is tested on small invented modules too.
import ts from "typescript";

/** A file by its path under src/. */
export type Source = { path: string; text: string };
export type AdminActions = {
  /** Exported functions that call requireAdmin, themselves or through any other function of the app. */
  required: string[];
  /** Exported functions a *.server.ts gives an admin more through, on an `isAdmin(` branch (its own private helpers included). */
  branches: string[];
  /** Routes and server functions that check the admin in their own handler rather than in a *.server.ts. */
  handlers: string[];
  /** Functions that make a CSV file, in the browser's code too. */
  downloads: string[];
};

type Fn = { path: string; exported: boolean; calls: Set<string>; imports: Map<string, string> };

/** `./x` or `../x` from a file, as a path under src/. */
function beside(path: string, spec: string): string {
  const parts = path.split("/").slice(0, -1);
  for (const part of spec.split("/")) if (part === "..") parts.pop(); else if (part !== ".") parts.push(part);
  return parts.join("/");
}

const isRoute = (path: string) => path.startsWith("routes/") || path === "server.ts" || path === "start.ts";
const isFns = (path: string) => /(^|\/)fns\.ts$/.test(path);
const isServer = (path: string) => path.endsWith(".server.ts") || path.startsWith("server/");
const exportedHere = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
/** `(…) => …` or `function (…) {…}`, with or without a cast, `satisfies` or brackets round it. */
function isFunction(node: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return isFunction(node.expression);
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

function functionsOf({ path, text }: Source): [string, Fn][] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, string>();
  const named = new Set<string>();
  const found: [string, Fn][] = [];
  const add = (name: string, node: ts.Node, exported: boolean) => {
    const calls = new Set<string>();
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) calls.add(n.expression.getText(file));
      ts.forEachChild(n, visit);
    };
    visit(node);
    found.push([`${path}#${name}`, { path, exported, calls, imports }]);
  };
  for (const s of file.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const spec = s.moduleSpecifier.text;
      const from = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? beside(path, spec) : null;
      const names = s.importClause?.namedBindings;
      if (!from || !names) continue;
      if (ts.isNamespaceImport(names)) imports.set(`${names.name.text}.*`, from);
      else for (const e of names.elements) imports.set(e.name.text, `${from}.ts#${(e.propertyName ?? e.name).text}`);
    } else if (ts.isFunctionDeclaration(s)) {
      add(s.name?.text ?? "default", s, exportedHere(s));
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        // A route or a server function is a call whose handlers are inside it; elsewhere only a function is an action.
        if (d.initializer && ts.isIdentifier(d.name) && (isFunction(d.initializer) || isRoute(path) || isFns(path))) add(d.name.text, d.initializer, exportedHere(s));
      }
    } else if (ts.isExportDeclaration(s) && !s.moduleSpecifier && s.exportClause && ts.isNamedExports(s.exportClause)) {
      for (const e of s.exportClause.elements) named.add((e.propertyName ?? e.name).text);
    }
  }
  for (const [key, fn] of found) if (named.has(key.split("#")[1]!)) fn.exported = true;
  return found;
}

export function findAdminActions(sources: readonly Source[]): AdminActions {
  const fns = new Map(sources.flatMap(functionsOf));
  const target = (fn: Fn, call: string): string | undefined => {
    if (fns.has(`${fn.path}#${call}`)) return `${fn.path}#${call}`;
    const dot = call.indexOf(".");
    const space = dot === -1 ? undefined : fn.imports.get(`${call.slice(0, dot)}.*`);
    return fn.imports.get(call) ?? (space && `${space}.ts#${call.slice(dot + 1)}`);
  };
  /** The exported functions that call `name`, directly or through a function `through` lets the search follow. */
  const calling = (name: string, through: (from: Fn, to: Fn) => boolean): string[] => {
    const hits = new Set([...fns].filter(([, fn]) => [...fn.calls].some((c) => c === name || c.endsWith(`.${name}`))).map(([key]) => key));
    for (let grew = true; grew;) {
      grew = false;
      for (const [key, fn] of fns) {
        if (hits.has(key)) continue;
        const reaches = [...fn.calls].some((c) => {
          const to = target(fn, c);
          return to !== undefined && hits.has(to) && through(fn, fns.get(to)!);
        });
        if (reaches) { hits.add(key); grew = true; }
      }
    }
    return [...hits].filter((key) => fns.get(key)!.exported).sort();
  };
  const pathOf = (key: string) => key.split("#")[0]!;
  const ownHelper = (from: Fn, to: Fn) => from.path === to.path && !to.exported;
  const required = calling("requireAdmin", () => true).filter((k) => isServer(pathOf(k)));
  const inline = [...calling("requireAdmin", ownHelper), ...calling("isAdmin", ownHelper)];
  return {
    required,
    // src/server's own modules hold the rules themselves (guard, reach, entitlements, media), not a feature's actions.
    branches: calling("isAdmin", ownHelper).filter((k) => pathOf(k).endsWith(".server.ts") && !required.includes(k)),
    handlers: [...new Set(inline)].filter((k) => isRoute(pathOf(k)) || isFns(pathOf(k))).sort(),
    downloads: calling("toCsv", ownHelper),
  };
}
