import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const bindings = JSON.parse(readFileSync(new URL("./contract-bindings.json", import.meta.url), "utf8"));
function matchesRoute(path, registered) {
  const parts = path.split("/"), route = registered.split("/");
  return parts.length === route.length && route.every((segment, index) => segment === parts[index] || /^\{[^}]+\}$/.test(segment));
}

export function checkBindings(calls, routes, records = bindings) {
  const problems = [];
  for (const { file, expression, method, paths, fields } of records) {
    const matches = calls.filter(call => call.file === file && call.expression === expression && call.methods.includes(method));
    if (!matches.length) problems.push(`Missing caller: ${file} ${method} ${expression}`);
    for (const path of paths) {
      if (!routes.some(route => route.Method === method && route.Path === path)) problems.push(`Missing route: ${method} ${path}`);
    }
    if (fields && !matches.some(call => fields.every(field => call.requestFields.includes(field)))) problems.push(`Request fields changed: ${file} ${expression}`);
    for (const match of matches) match.paths = [...new Set([...match.paths, ...paths])];
  }
  return problems;
}

function serverRoutes(backend) {
  // Compile the exact Go AST extractor from the selected backend checkout in isolation.
  const temp = mkdtempSync(join(tmpdir(), "mcmods-route-inventory-"));
  try {
    const source = readFileSync(join(backend, "tools/audit/internal/routeinventory/routes.go"), "utf8");
    writeFileSync(join(temp, "routes.go"), source.replace(/^package routeinventory$/m, "package main"));
    writeFileSync(join(temp, "main.go"), readFileSync(new URL("./contract-handlers.go", import.meta.url)));
    return JSON.parse(execFileSync("go", ["run", "main.go", "routes.go", join(backend, "internal/httpapi")], {
      cwd: temp, env: { ...process.env, GO111MODULE: "off", GOWORK: "off" }, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
    }));
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

export function inventory(backend) {
  const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const program = ts.createProgram(parsed.fileNames.filter(path => /[/\\](app|components|lib)[/\\]/.test(path) && !path.includes(".test.")), parsed.options);
  const checker = program.getTypeChecker();
  const routes = serverRoutes(backend);
  const calls = [];
  function symbol(node) {
    const sym = checker.getSymbolAtLocation(node);
    return sym && (sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym);
  }
  function optionsFor(node, seen = new Set()) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    if (ts.isObjectLiteralExpression(node)) return node;
    const decl = symbol(node)?.valueDeclaration;
    if (decl && ts.isVariableDeclaration(decl)) return optionsFor(decl.initializer, seen);
  }
  function strings(node, depth = 0) {
    if (!node || depth > 10) return ["{}"];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isConditionalExpression(node)) return [...strings(node.whenTrue, depth + 1), ...strings(node.whenFalse, depth + 1)];
    if (ts.isTemplateExpression(node)) {
      let values = [node.head.text];
      for (const span of node.templateSpans) {
        const fragments = strings(span.expression, depth + 1);
        values = values.flatMap(value => fragments.map(part => value + part + span.literal.text)).slice(0, 64);
      }
      return values;
    }
    if (ts.isIdentifier(node)) {
      if (node.text === "API_BASE_URL") return [""];
      const decl = symbol(node)?.valueDeclaration;
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) return strings(decl.initializer, depth + 1);
    }
    const type = checker.getTypeAtLocation(node);
    if (type.isUnion() && type.types.every(item => item.isStringLiteral())) return type.types.map(item => item.value);
    return ["{}"];
  }
  for (const source of program.getSourceFiles()) {
    const file = relative(root, source.fileName).replaceAll("\\", "/");
    if (source.isDeclarationFile || !/^(app|components|lib)\//.test(file) || file.includes(".test.")) continue;
    function visit(node) {
      if (ts.isCallExpression(node) && node.arguments[0]) {
        const callee = symbol(node.expression);
        const transport = callee?.name;
        const origin = callee?.valueDeclaration?.getSourceFile().fileName.replaceAll("\\", "/") ?? "";
        if ((["apiRequest", "backendFetch"].includes(transport) && origin.endsWith("/app/_lib/api.ts")) || (transport === "fetch" && origin.endsWith("lib.dom.d.ts"))) {
          const options = optionsFor(node.arguments[1]);
          const property = name => options?.properties.find(item => item.name?.getText() === name)?.initializer;
          const method = property("method"), body = property("body");
          const payload = body && ts.isCallExpression(body) && body.expression.getText() === "JSON.stringify" ? body.arguments[0] : undefined;
          const arg = node.arguments[0], paths = strings(arg).filter(path => path.startsWith("/api/v1/")).map(path => path.split("?")[0]);
          calls.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, transport,
            expression: arg.getText(), methods: method ? strings(method) : ["GET"], paths: [...new Set(paths)],
            requestFields: payload ? checker.getPropertiesOfType(checker.getTypeAtLocation(payload)).map(field => field.name).sort() : [],
            requestExpression: body?.getText(), responseType: checker.typeToString(checker.getTypeAtLocation(node)) });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  const problems = checkBindings(calls, routes);
  for (const call of calls) {
    call.matches = routes.filter(route => call.methods.includes(route.Method) && call.paths.some(path => matchesRoute(path, route.Path))).map(route => route.Method + " " + route.Path);
    if (call.paths.length && !call.matches.length && call.paths.every(path => !path.includes("{}"))) problems.push(`Unregistered caller: ${call.file}:${call.line} ${call.paths.join(", ")}`);
  }
  const revision = dir => execFileSync("git", ["-c", "safe.directory=" + resolve(dir).replaceAll("\\", "/"), "rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  return { frontend: revision(root), backend: revision(backend), typescript: ts.version, routes, calls, unresolved: calls.filter(call => !call.matches.length).map(({ file, line, expression }) => ({ file, line, expression })), problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [backend, output] = process.argv.slice(2);
  if (!backend || !output) throw new Error("Usage: node scripts/audit-contracts.mjs BACKEND OUTPUT.json");
  const report = inventory(resolve(backend));
  mkdirSync(dirname(resolve(output)), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
  console.log(basename(output), report.calls.length, "calls,", report.routes.length, "routes,", report.unresolved.length, "unresolved");
  for (const problem of report.problems) console.error(problem);
  if (report.problems.length) process.exitCode = 1;
}
