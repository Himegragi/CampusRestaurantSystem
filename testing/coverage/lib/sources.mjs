// 從 TypeScript 原始碼列出要計算的項目：敘述、分支、函式、行。
//
// 三套測試共用同一份清單（分母相同），覆蓋率才能直接比較；各套件只決定「哪些項目被執行過」。
// 每個項目記下一段「探測範圍」span = { start, end }（原始碼的字元位置）：在這段範圍內第一個
// 對得到的位置，執行次數就是這個項目的執行次數（見 evaluate.mjs）。
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { ROOT } from './env.mjs'

/** 受測程式以外的檔案：開發時寫的測試與測試工具、型別宣告 */
const EXCLUDE = [/\.test\.tsx?$/, /\.d\.ts$/, /^web\/src\/test-setup\.ts$/, /^web\/src\/test-utils\.ts$/, /^web\/src\/student\/testing\.tsx$/]

export function listProductFiles() {
  const out = []
  for (const area of ['server', 'web']) {
    const base = path.join(ROOT, area, 'src')
    for (const ent of readdirSync(base, { recursive: true, withFileTypes: true })) {
      if (!ent.isFile() || !/\.tsx?$/.test(ent.name)) continue
      const abs = path.join(ent.parentPath, ent.name)
      const rel = path.relative(ROOT, abs).split(path.sep).join('/')
      if (EXCLUDE.some((re) => re.test(rel))) continue
      out.push({ rel, abs, area, module: path.posix.dirname(rel) })
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel))
}

const LOGICAL = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken])
const isLogical = (n) => ts.isBinaryExpression(n) && LOGICAL.has(n.operatorToken.kind)
const hasModifier = (n, kind) => !!ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === kind)
const isIteration = (n) => ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)

const STATEMENT_KINDS = new Set([
  ts.SyntaxKind.VariableStatement,
  ts.SyntaxKind.ExpressionStatement,
  ts.SyntaxKind.ReturnStatement,
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.ThrowStatement,
  ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.BreakStatement,
  ts.SyntaxKind.ContinueStatement,
  ts.SyntaxKind.LabeledStatement,
  ts.SyntaxKind.DebuggerStatement,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.EnumDeclaration,
  ts.SyntaxKind.ExportAssignment,
])

/** 編譯後不存在的程式（只有型別），整段略過 */
function isTypeOnly(n) {
  if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isModuleDeclaration(n)) return true
  if (ts.isImportDeclaration(n) || ts.isImportEqualsDeclaration(n) || ts.isExportDeclaration(n)) return true
  if (ts.isTypeNode(n) || ts.isIndexSignatureDeclaration(n)) return true
  if (hasModifier(n, ts.SyntaxKind.DeclareKeyword) || hasModifier(n, ts.SyntaxKind.AbstractKeyword)) return true
  if (ts.isHeritageClause(n) && n.token === ts.SyntaxKind.ImplementsKeyword) return true
  if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n)) && !n.body) return true
  return false
}

const FUNCTION_KINDS = (n) =>
  (ts.isFunctionDeclaration(n) ||
    ts.isFunctionExpression(n) ||
    ts.isArrowFunction(n) ||
    ts.isMethodDeclaration(n) ||
    ts.isConstructorDeclaration(n) ||
    ts.isGetAccessorDeclaration(n) ||
    ts.isSetAccessorDeclaration(n)) &&
  !!n.body

export function analyzeFile(file) {
  const text = readFileSync(file.abs, 'utf8')
  const sf = ts.createSourceFile(file.abs, text, ts.ScriptTarget.ES2022, true, file.abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1

  /** V8 會替這個節點另外計數（函式、區塊、分支的各條路徑），探測範圍到這裡為止 */
  function isRangeCreator(n, parent) {
    if (FUNCTION_KINDS(n) || ts.isBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n) || ts.isCatchClause(n)) return true
    if (ts.isPropertyDeclaration(n) && n.initializer) return true
    if (!parent) return false
    if (ts.isIfStatement(parent) && (n === parent.thenStatement || n === parent.elseStatement)) return true
    if (ts.isConditionalExpression(parent) && (n === parent.whenTrue || n === parent.whenFalse)) return true
    if (isLogical(parent) && n === parent.right) return true
    if (isIteration(parent) && n === parent.statement) return true
    return false
  }

  function headEnd(node, start) {
    let end = node.end
    const walk = (n, parent) => {
      if (n.pos >= end) return
      if (isRangeCreator(n, parent)) {
        const s = n.getStart(sf)
        if (s > start && s < end) end = s
        return
      }
      ts.forEachChild(n, (c) => walk(c, n))
    }
    ts.forEachChild(node, (c) => walk(c, node))
    return end
  }

  const span = (node, from = node.getStart(sf)) => ({ start: from, end: headEnd(node, from) })

  const statements = []
  const functions = []
  const branches = []
  const classNames = []

  function functionName(fn) {
    const owner = classNames.at(-1)
    if (ts.isConstructorDeclaration(fn)) return `${owner ?? '(class)'}.constructor`
    if (fn.name && (ts.isMethodDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn))) {
      return owner ? `${owner}.${fn.name.getText(sf)}` : fn.name.getText(sf)
    }
    if (fn.name) return fn.name.getText(sf)
    const p = fn.parent
    if (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) return p.name.getText(sf)
    if (ts.isCallExpression(p)) {
      const callee = p.expression.getText(sf).replace(/\s+/g, '')
      return `(${callee.length > 30 ? `${callee.slice(0, 30)}…` : callee} 的回呼)`
    }
    if (ts.isJsxExpression(p)) {
      const attr = p.parent
      if (ts.isJsxAttribute(attr)) return `(${attr.name.getText(sf)} 處理函式)`
    }
    return '(匿名函式)'
  }

  function visit(node, parent) {
    if (isTypeOnly(node)) return
    if (STATEMENT_KINDS.has(node.kind)) {
      const s = span(node)
      statements.push({ ...s, line: lineOf(s.start) })
    }
    if (ts.isPropertyDeclaration(node) && node.initializer) {
      // 欄位初始值在建立物件時執行；V8 的計數範圍從欄位名稱開始
      const s = { start: node.name.getStart(sf), end: headEnd(node, node.name.getStart(sf)) }
      statements.push({ ...s, line: lineOf(s.start) })
    }
    if (FUNCTION_KINDS(node)) {
      const body = node.body
      const s = span(body)
      const alt = { start: node.parameters.pos, end: body.end }
      functions.push({ name: functionName(node), line: lineOf(node.getStart(sf)), span: s, alt })
    }
    if (ts.isIfStatement(node)) {
      const thenSpan = span(node.thenStatement)
      const elseArm = node.elseStatement ? { span: span(node.elseStatement) } : { implicitElse: true, ifSpan: span(node), thenSpan }
      branches.push({ type: 'if', line: lineOf(node.getStart(sf)), arms: [{ span: thenSpan }, elseArm] })
    }
    if (ts.isConditionalExpression(node)) {
      branches.push({ type: 'cond', line: lineOf(node.getStart(sf)), arms: [{ span: span(node.whenTrue) }, { span: span(node.whenFalse) }] })
    }
    if (isLogical(node) && !(parent && isLogical(parent) && parent.operatorToken.kind === node.operatorToken.kind && parent.left === node)) {
      const op = node.operatorToken.kind
      const leaves = []
      const collect = (n) => {
        if (isLogical(n) && n.operatorToken.kind === op) {
          collect(n.left)
          leaves.push(n.right)
        } else leaves.push(n)
      }
      collect(node)
      branches.push({ type: 'logical', line: lineOf(node.getStart(sf)), arms: leaves.map((l) => ({ span: span(l) })) })
    }
    if (ts.isSwitchStatement(node)) {
      branches.push({
        type: 'switch',
        line: lineOf(node.getStart(sf)),
        arms: node.caseBlock.clauses.map((c) => ({ span: span(c) })),
      })
    }

    const isClass = ts.isClassDeclaration(node) || ts.isClassExpression(node)
    if (isClass) classNames.push(node.name?.getText(sf) ?? '(class)')
    ts.forEachChild(node, (c) => visit(c, node))
    if (isClass) classNames.pop()
  }
  ts.forEachChild(sf, (c) => visit(c, undefined))

  const lines = [...new Set(statements.map((s) => s.line))].sort((a, b) => a - b)
  return { ...file, text, lineStarts: sf.getLineStarts(), statements, functions, branches, lines }
}
