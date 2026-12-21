// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 구조 게이트가 보는 것을 typescript 파서로 한 번 훑어 모은다.
//
//   node test/architecture/scan.ts    지금 숫자와 목록을 찍는다
//
// import: import … from "…", export … from "…", import("…"), createRequire로 만든 require("…"), require.resolve("…"). 글자로 된 상대 경로만 따라간다.
// import type, export type은 실행 때 지워지므로 import가 아니다. 타입은 주인 모듈에서 어느 층이든 가져온다.
// 지연 import: 함수 안(ts.isFunctionLike)에 있는 프로젝트 모듈(상대 경로)의 require, import(). 맨 위의 if, try 안은 지연으로 치지 않는다.
// 불러오는 비용 때문에 쓸 때 import하는 바깥 패키지(gpt-tokenizer 등)는 세지 않는다. 숨은 순환, 방향 위반은 프로젝트 모듈에서만 생긴다.
// 글자가 아닌 경로(명령, 이벤트 불러오기)는 따로 목록으로 둔다.
// config 꺼내 두기: 루트 src/config/index.ts를 받은 이름에서 함수 밖에서 값을 읽는 곳. 클래스 필드의 초깃값은 만들 때 읽으므로 뺀다.
// 메서드 교체: 테스트가 프로젝트 모듈에서 온 이름의 속성에 함수를 넣거나(x.m = …, x[k] = …, x.prototype.m = 무엇이든) mock.method로 덮거나,
// 받은 객체의 속성을 교체하는 헬퍼(swap(obj, key, fn)처럼 obj[key] = … 를 하는 함수)에 넘기는 파일.
// 테스트 헬퍼(test/…)가 내준 이름의 필드에 바로 넣는 것(하네스의 가짜 설정)은 세지 않는다. 헬퍼를 거친 제품 값(h.X.m = …)은 센다.

import fs from "fs";
import path from "path";
import ts from "typescript";

const ROOT = path.join(import.meta.dirname, "..", "..");

// 왼쪽이 오른쪽을 import할 수 있다
const LAYERS = ["app", "진입점", "usecases", "ui", "player", "autoplay", "media", "sources", "store", "config", "rules", "infra"];

const posix = (p: string) => p.split(path.sep).join("/");

function walk(dir: string, out: string[] = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const rel = posix(path.join(dir, e.name));
    if (e.isDirectory()) walk(rel, out);
    else if (/\.(c?js|mjs|ts)$/.test(e.name)) out.push(rel);
  }
  return out;
}

// 기동 파일과 설정 모듈
const isRootIndex = (rel: string) => rel === "src/index.ts";
const isRootConfig = (rel: string) => rel === "src/config/index.ts";
// 진입 파일의 첫 줄(.env를 만들고 읽는다)
const ENV_BOOTSTRAP = "src/app/env-bootstrap.ts";
// .env를 읽지 않는 진입 파일의 첫 줄(로그 언어를 고른다)
const CHOOSE_AT_START = "src/infra/log/choose-at-start.ts";
const CHOOSE_LANGUAGE = "src/infra/log/choose-language.ts";

function layerOf(rel: string) {
  // 언어 폴더(locales/<언어>/)는 자신을 import하는 진입점의 층을 따른다
  const locale = /^locales\/[^/]+\/(bot|rules|log)\//.exec(rel);
  if (locale) return locale[1] === "bot" ? "ui" : locale[1] === "rules" ? "rules" : "infra";
  if (isRootIndex(rel)) return "app";
  if (isRootConfig(rel)) return "config";
  if (/^src\/(discord|dashboard)\//.test(rel)) return "진입점";
  const m = /^src\/([^/]+)\//.exec(rel);
  return m ? m[1] : null;
}

function resolveSpec(fromRel: string, spec: string) {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return null;
  const file = posix(path.join(path.dirname(fromRel), spec)); // ESM이라 가져오는 경로에 확장자까지 적는다
  return fs.existsSync(path.join(ROOT, file)) && fs.statSync(path.join(ROOT, file)).isFile() ? file : null;
}

const isRequire = (n: ts.Node): n is ts.CallExpression => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "require";
const isRequireResolve = (n: ts.Node): n is ts.CallExpression => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "require" && n.expression.name.text === "resolve";
const isDynamicImport = (n: ts.Node): n is ts.CallExpression => ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword;
const literalArg = (n: ts.CallExpression) => (n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) ? n.arguments[0].text : null);

// 타입만 가져오기, 내보내기(실행 때 지워진다)
const typeOnly = (n: ts.Node) => (ts.isImportDeclaration(n) && !!n.importClause?.isTypeOnly) || (ts.isExportDeclaration(n) && n.isTypeOnly);

// 속성 접근 사슬의 맨 앞 이름(a.b.c → a)
function rootName(n: ts.Expression) {
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = n.expression;
  return ts.isIdentifier(n) ? n.text : null;
}

function parse(rel: string) {
  const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, false, rel.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  return { sf, line };
}

// 봇 코드 한 파일: import, 지연 import, 글자가 아닌 import, config 꺼내 두기
function scanSource(rel: string) {
  const { sf, line } = parse(rel);
  const deps: { to: string; line: number; lazy: boolean }[] = [];
  const unseen: string[] = [];
  let lazy = 0;
  const configNames = new Set<string>();
  const captures: number[] = [];

  const addDep = (spec: string, n: ts.Node, inFn: boolean) => {
    const to = resolveSpec(rel, spec);
    if (to) deps.push({ to, line: line(n), lazy: inFn });
  };

  // src/config/index.ts를 받은 이름(맨 위의 import x from "…/config.ts", import * as x, const x = require("…/config.ts")). 이름으로 꺼낸 것은 그 자체가 꺼내 두기다
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && !typeOnly(s) && ts.isStringLiteral(s.moduleSpecifier) && isRootConfig(resolveSpec(rel, s.moduleSpecifier.text) ?? "")) {
      const clause = s.importClause;
      if (clause?.name) configNames.add(clause.name.text);
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) configNames.add(named.name.text);
      else if (named) captures.push(line(s));
      continue;
    }
    if (!ts.isVariableStatement(s)) continue;
    for (const d of s.declarationList.declarations) {
      if (d.initializer && isRequire(d.initializer) && isRootConfig(resolveSpec(rel, literalArg(d.initializer) ?? "") ?? "")) {
        if (ts.isIdentifier(d.name)) configNames.add(d.name.text);
        else captures.push(line(d));
      }
    }
  }

  const visit = (n: ts.Node, inFn: boolean) => {
    if (ts.isFunctionLike(n)) inFn = true;
    if (ts.isPropertyDeclaration(n) && !n.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) inFn = true;

    if (isRequire(n) || isDynamicImport(n)) {
      const spec = literalArg(n);
      if (spec !== null) {
        if (inFn && spec.startsWith(".")) lazy++;
        addDep(spec, n, inFn);
      } else unseen.push(`${rel}:${line(n)}`);
    } else if (isRequireResolve(n)) {
      const spec = literalArg(n);
      if (spec !== null) addDep(spec, n, inFn);
    } else if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && !typeOnly(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      addDep(n.moduleSpecifier.text, n, false);
    }

    if (!inFn && configNames.size) {
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && configNames.has(n.expression.text)) captures.push(line(n));
      // const { a } = config만 센다. const { a } = config.x는 위의 속성 접근으로 이미 센다
      if (ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer && ts.isIdentifier(n.initializer) && configNames.has(n.initializer.text)) captures.push(line(n));
    }
    ts.forEachChild(n, (c) => visit(c, inFn));
  };
  visit(sf, false);
  return { rel, layer: layerOf(rel), deps, unseen, lazy, captures };
}

// 테스트 한 파일: 메서드 교체, 첫 테스트 뒤 맨 위 await
function scanTest(rel: string) {
  const { sf, line } = parse(rel);
  const swaps: number[] = [];
  const project = new Set<string>(); // 프로젝트 모듈에서 온 이름
  const configs = new Set<string>(); // 그중 루트 config. 값을 바꾸는 창구(withConfig)는 교체가 아니다
  // 그중 테스트 헬퍼(test/…)가 내준 것. 헬퍼의 가짜 설정(behavior.stream = …)은 제품 모듈을 덮는 것이 아니다
  const fixtures = new Set<string>();

  const fromProject = (e: ts.Expression | undefined): boolean => {
    if (!e) return false;
    // (await import("./x")).default, await import("./x")
    while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
    if (isRequire(e) || isDynamicImport(e)) return (literalArg(e) ?? "").startsWith(".");
    const r = ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) ? e.expression : null;
    if (r && (isRequire(r) || ts.isPropertyAccessExpression(r) || ts.isParenthesizedExpression(r))) return fromProject(r);
    return project.has(rootName(e) ?? "");
  };
  const bind = (name: ts.BindingName, init: ts.Expression | undefined) => {
    if (!init || !fromProject(init)) return;
    let e = init;
    while (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e)) e = e.expression;
    const fixture = fixtures.has(rootName(e) ?? "");
    const add = (n: string) => {
      project.add(n);
      if (fixture) fixtures.add(n);
    };
    if (ts.isIdentifier(name)) add(name.text);
    else if (ts.isObjectBindingPattern(name)) for (const el of name.elements) if (ts.isIdentifier(el.name)) add(el.name.text);
  };

  // 이름부터 모은다(before() 안에서 받는 것, import로 받은 이름까지)
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || !st.moduleSpecifier.text.startsWith(".")) continue;
    const clause = st.importClause;
    const from = resolveSpec(rel, st.moduleSpecifier.text) ?? "";
    if (clause?.name && isRootConfig(from)) configs.add(clause.name.text);
    const add = (n: string) => {
      project.add(n);
      if (from.startsWith("test/")) fixtures.add(n);
    };
    if (clause?.name) add(clause.name.text);
    const named = clause?.namedBindings;
    if (named && ts.isNamespaceImport(named)) add(named.name.text);
    else if (named) for (const el of named.elements) add(el.name.text);
  }
  const collect = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n)) bind(n.name, n.initializer);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) bind(n.left, n.right);
    ts.forEachChild(n, collect);
  };
  collect(sf);

  // 첫 매개변수의 속성을 교체하는 헬퍼(function swap(obj, key, fn) { obj[key] = fn } 형식)
  const swappers = new Set<string>();
  const findSwappers = (n: ts.Node) => {
    const fn = ts.isFunctionDeclaration(n) ? n : ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) ? n.initializer : null;
    const name = ts.isFunctionDeclaration(n) ? n.name?.text : ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) ? n.name.text : null;
    const first = fn?.parameters[0]?.name;
    if (name && first && ts.isIdentifier(first)) {
      let assigns = false;
      const look = (m: ts.Node) => {
        if (ts.isBinaryExpression(m) && m.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isElementAccessExpression(m.left) && ts.isIdentifier(m.left.expression) && m.left.expression.text === first.text) assigns = true;
        ts.forEachChild(m, look);
      };
      if (fn.body) look(fn.body);
      if (assigns) swappers.add(name);
    }
    ts.forEachChild(n, findSwappers);
  };
  findSwappers(sf);

  const visit = (n: ts.Node) => {
    const isFn = (e: ts.Node | undefined) => !!e && (ts.isArrowFunction(e) || ts.isFunctionExpression(e));
    const fixtureSlot = (left: ts.PropertyAccessExpression | ts.ElementAccessExpression) => ts.isIdentifier(left.expression) && fixtures.has(left.expression.text); // 헬퍼가 내준 이름의 필드에 바로 넣기
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && (ts.isPropertyAccessExpression(n.left) || ts.isElementAccessExpression(n.left)) && isFn(n.right) && project.has(rootName(n.left) ?? "") && !fixtureSlot(n.left)) swaps.push(line(n));
    // prototype에 넣는 것은 무엇이든 센다(변수에 담아 둔 함수로 교체하는 것까지)
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && ts.isPropertyAccessExpression(n.left.expression) && n.left.expression.name.text === "prototype" && project.has(rootName(n.left) ?? "")) swaps.push(line(n));
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && swappers.has(n.expression.text) && n.arguments[0] && project.has(rootName(n.arguments[0]) ?? "") && !configs.has(rootName(n.arguments[0]) ?? "")) swaps.push(line(n));
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "method" && /(^|\.)mock$/.test(n.expression.expression.getText(sf)) && project.has(rootName(n.arguments[0] ?? n) ?? "")) swaps.push(line(n));
    ts.forEachChild(n, visit);
  };
  visit(sf);

  // 첫 테스트를 등록한 뒤 맨 위에서 기다리는 줄. 기다리는 동안 앞 테스트가 끝나면 맨 위 after()가 먼저 돌아
  // 뒤에 등록되는 테스트가 닫힌 서버, 저장소를 만난다(앞 테스트만 필터링해 돌리면 늘 그렇다)
  const lateAwaits: number[] = [];
  const awaits = (n: ts.Node): boolean => ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && !!n.awaitModifier) || (!ts.isFunctionLike(n) && !!ts.forEachChild(n, (c) => awaits(c) || undefined));
  // 줄 안 어디서든(for로 여럿 등록하는 것까지) test(…)를 호출하면 등록한 것이다. 함수 안은 그 함수가 호출될 때라 보지 않는다
  const registersTest = (n: ts.Node): boolean => (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "test") || (!ts.isFunctionLike(n) && !!ts.forEachChild(n, (c) => registersTest(c) || undefined));
  let registered = false;
  for (const st of sf.statements) {
    if (registered && awaits(st)) lateAwaits.push(line(st));
    if (registersTest(st)) registered = true;
  }
  return { rel, swaps, lateAwaits };
}

// 순환: 강한 연결 요소(Tarjan) 안의 선
function cycleEdges(graph: Map<string, Set<string>>) {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const comp = new Map<string, string>();
  // 매긴 번호. 들른 점만 조회한다
  const at = (m: Map<string, number>, k: string) => {
    const n = m.get(k);
    if (n === undefined) throw new Error(`번호 없는 점: ${k}`);
    return n;
  };
  const strong = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(at(low, v), at(low, w)));
      } else if (onStack.has(w)) low.set(v, Math.min(at(low, v), at(idx, w)));
    }
    if (at(low, v) === at(idx, v)) {
      for (let w = stack.pop(); w !== undefined; w = w === v ? undefined : stack.pop()) {
        onStack.delete(w);
        comp.set(w, v);
      }
    }
  };
  for (const v of graph.keys()) if (!idx.has(v)) strong(v);
  const edges: string[] = [];
  for (const [v, ws] of graph) for (const w of ws) if (comp.get(v) === comp.get(w)) edges.push(`${v} -> ${w}`);
  return edges.sort();
}

function scan() {
  const sources = [...walk("src"), ...walk("locales").filter((rel) => layerOf(rel) !== null)].map(scanSource);
  const tests = walk("test").map(scanTest);

  const direction: string[] = [];
  const graph = new Map<string, Set<string>>();
  for (const f of sources) {
    const targets = new Set<string>();
    for (const d of f.deps) {
      targets.add(d.to);
      // 루트 src/config/index.ts는 어느 층이든 읽는 환경이라 방향에서 뺀다. 순환에는 넣는다
      if (isRootConfig(d.to)) continue;
      const from = LAYERS.indexOf(f.layer ?? "");
      const to = LAYERS.indexOf(layerOf(d.to) ?? "");
      if (from >= 0 && to >= 0 && from > to) direction.push(`${f.rel} -> ${d.to}`);
    }
    graph.set(f.rel, targets);
  }

  // 진입 파일(기동, scripts) 중 루트 설정까지 닿는 것. 프로젝트 모듈 중 첫 import가 .env를 읽는 부트스트랩이어야 설정보다 먼저 돈다
  const scripts = walk("scripts")
    .filter((rel) => /^scripts\/[^/]+\.ts$/.test(rel))
    .map(scanSource);
  const reachesConfig = (start: string[]) => {
    const seen = new Set(start);
    const queue = [...start];
    while (queue.length) {
      const v = queue.shift() as string;
      if (isRootConfig(v)) return true;
      for (const w of graph.get(v) ?? []) {
        if (seen.has(w)) continue;
        seen.add(w);
        queue.push(w);
      }
    }
    return false;
  };
  const entries = [...sources.filter((f) => isRootIndex(f.rel)), ...scripts].filter((f) => reachesConfig(f.deps.map((d) => d.to)));
  const stripComments = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\/\/.*$/gm, "");
  // 실행을 시작하는 파일: 기동과, 다른 파일이 정적으로 import하지 않는 scripts. 로그 언어를 다른 무엇보다 먼저 고른다
  // 정적 import 만 센다(dev 는 맨 위에서 import("./launch.ts") 로 launch 를 실행한다)
  const staticTargets = (rel: string) => [...stripComments(rel).matchAll(/^\s*(?:import|export)\s[^;]*?["'](\.[^"']+)["']/gm)].map((m) => path.posix.join(path.posix.dirname(rel), m[1]));
  const imported = new Set([...sources, ...scripts].flatMap((f) => staticTargets(f.rel)));
  const startFiles = [...sources.filter((f) => isRootIndex(f.rel)), ...scripts.filter((f) => !f.rel.endsWith(".d.ts") && !imported.has(f.rel))];
  // 로그 언어 모듈이 직간접으로 import하는 것. 설정, 로거보다 먼저 돌므로 다른 프로젝트 모듈을 끌어오면 .env를 읽기 전에 설정이 돈다
  const reachOf = (start: string) => {
    const seen = new Set<string>();
    for (const queue = [start]; queue.length;) {
      const v = queue.shift() as string;
      if (seen.has(v)) continue;
      seen.add(v);
      queue.push(...(graph.get(v) ?? []));
    }
    return [...seen].sort();
  };
  // 그 파일들의 import 중 프로젝트 밖(Node 내장 모듈, 패키지)
  const bareImportsOf = (files: string[]) => files.flatMap((rel) => [...stripComments(rel).matchAll(/\bfrom\s+["']([^."'][^"']*)["']|\bimport\s+["']([^."'][^"']*)["']/g)].map((m) => m[1] ?? m[2]));

  const perFile = <T extends { rel: string }>(list: T[], pick: (f: T) => number) => Object.fromEntries(list.map((f): [string, number] => [f.rel, pick(f)]).filter(([, n]) => n > 0));
  return {
    files: sources.length,
    unknownLayer: sources.filter((f) => !f.layer || !LAYERS.includes(f.layer)).map((f) => f.rel),
    unseen: sources.flatMap((f) => f.unseen),
    direction: [...new Set(direction)].sort(),
    cycles: cycleEdges(graph),
    lazyImport: perFile(sources, (f) => f.lazy),
    configCapture: perFile(sources, (f) => f.captures.length),
    methodSwap: tests.filter((f) => f.swaps.length).map((f) => f.rel),
    lateAwait: tests.filter((f) => f.lateAwaits.length).map((f) => `${f.rel}:${f.lateAwaits.join(",")}`),
    configEntries: entries.map((f) => f.rel),
    withoutBootstrap: entries.filter((f) => f.deps[0]?.to !== ENV_BOOTSTRAP).map((f) => f.rel),
    startFiles: startFiles.map((f) => f.rel),
    withoutLogLanguage: startFiles.filter((f) => f.deps[0]?.to !== ENV_BOOTSTRAP && f.deps[0]?.to !== CHOOSE_AT_START).map((f) => f.rel),
    // 고르기(화면 번들까지 닿는다)와 .env를 읽지 않는 진입의 첫 줄(.env 한 줄을 읽는다)
    chooseReach: reachOf(CHOOSE_LANGUAGE),
    chooseBareImports: bareImportsOf(reachOf(CHOOSE_LANGUAGE)),
    atStartReach: reachOf(CHOOSE_AT_START),
    atStartBareImports: bareImportsOf(reachOf(CHOOSE_AT_START)),
    // 로그 문구 진입점(설정보다 먼저, node_modules 없이도 돈다)
    logTextReach: reachOf("src/infra/log/text.ts"),
    logTextBareImports: bareImportsOf(reachOf("src/infra/log/text.ts")),
    // 워커 진입 파일(parentPort를 쓴다)과 그중 로그 문구 진입점에 닿는 것. 워커는 로그 언어를 고르지 않아 문구를 변환하면 기준 언어가 된다
    workerFiles: sources.filter((f) => /\bparentPort\b/.test(stripComments(f.rel))).map((f) => f.rel),
    workerLogText: sources.filter((f) => /\bparentPort\b/.test(stripComments(f.rel)) && reachOf(f.rel).includes("src/infra/log/text.ts")).map((f) => f.rel),
    // .env를 process.env에 올리는 파일(주석은 뺀다)
    envFileLoad: [...sources, ...scripts].map((f) => f.rel).filter((rel) => /process\.loadEnvFile\b/.test(stripComments(rel))),
    // 실행 중 경로를 파일 위치에서 세는 파일(import.meta.dirname, 주석은 뺀다)
    dirnameUse: sources.map((f) => f.rel).filter((rel) => /import\.meta\.dirname/.test(fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\/\/.*$/gm, ""))),
    // 어느 줄인가(진단용. 기준선은 파일만 본다)
    methodSwapLines: Object.fromEntries(tests.filter((f) => f.swaps.length).map((f) => [f.rel, f.swaps])),
  };
}

export { scan, LAYERS, layerOf };

if (import.meta.main) {
  const r = scan();
  const total = (o: Record<string, number>) => Object.values(o).reduce((s, n) => s + n, 0);
  console.log(`파일 ${r.files} · 층 모름 ${r.unknownLayer.length} · 글자가 아닌 import ${r.unseen.length}`);
  console.log(`방향 위반 ${r.direction.length} · 순환 선 ${r.cycles.length}`);
  console.log(`지연 import ${total(r.lazyImport)}(${Object.keys(r.lazyImport).length}개 파일) · config 꺼내 두기 ${total(r.configCapture)}(${Object.keys(r.configCapture).length}개 파일)`);
  console.log(`메서드 교체 ${r.methodSwap.length}개 파일`);
  if (process.argv[2] === "--json") console.log(JSON.stringify(r, null, 2));
}
