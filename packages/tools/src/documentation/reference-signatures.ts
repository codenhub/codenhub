import { posix } from "node:path";

import ts from "typescript";

import type {
  ReferenceEntrypoint,
  ReferenceInternalType,
  ReferenceModel,
  ReferenceSymbol,
  UnresolvedTypeReference,
} from "./reference-model.ts";

/** Declaration text sliced from one emitted `.d.ts` for a single exported symbol. */
export interface SymbolSignature {
  /**
   * The declaration text. A function keeps its full signature (a `.d.ts` function
   * has no body); an interface keeps its whole declaration without its members'
   * comments; a class or enum keeps only its header — modifiers, name, type
   * parameters, and heritage; a type alias or variable keeps the whole declaration.
   */
  text: string;
  /** Extra overload declaration texts for a function, in source order; `text` is the first. */
  overloads?: string[];
  /**
   * Headers of further declarations merged under this name, such as a namespace next
   * to an interface, in source order; `text` is the first declaration's.
   */
  merged?: string[];
  /**
   * Member name to its declaration text, for a class, interface, or enum: one line per
   * member, and one line per overload of an overloaded method.
   */
  members?: Map<string, string>;
  /** Signatures of the symbols declared in a namespace merged under this name. */
  namespaceMembers?: SignatureIndex;
}

/** Every exported symbol's signature from one `.d.ts`, keyed by symbol name. */
export type SignatureIndex = Map<string, SymbolSignature>;

const DEFAULT_EXPORT_NAME = "default";

function hasModifier(node: ts.HasModifiers, kind: ts.SyntaxKind): boolean {
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false;
}

function declaredName(name: ts.Identifier | undefined, node: ts.HasModifiers): string | undefined {
  if (name !== undefined) {
    return name.text;
  }
  return hasModifier(node, ts.SyntaxKind.DefaultKeyword) ? DEFAULT_EXPORT_NAME : undefined;
}

function typeParametersText(
  parameters: ts.NodeArray<ts.TypeParameterDeclaration> | undefined,
  source: ts.SourceFile,
): string {
  if (parameters === undefined || parameters.length === 0) {
    return "";
  }
  return `<${parameters.map((parameter) => parameter.getText(source)).join(", ")}>`;
}

/** Rebuilds the `export declare class Foo<T> extends Bar` header without the `{ ... }` body. */
function headerText(
  node: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.FunctionDeclaration,
  source: ts.SourceFile,
): string {
  const modifiers = (ts.getModifiers(node) ?? []).map((modifier) => modifier.getText(source));
  const keyword = ts.isClassDeclaration(node) ? "class" : ts.isInterfaceDeclaration(node) ? "interface" : "function";
  const name = declaredName(node.name, node) ?? "";

  if (ts.isFunctionDeclaration(node)) {
    // A `.d.ts` function has no body, so its full text is already just the signature.
    return node.getText(source).replace(/;?\s*$/, ";");
  }

  const heritage = (node.heritageClauses ?? []).map((clause) => clause.getText(source));
  return [...modifiers, keyword, `${name}${typeParametersText(node.typeParameters, source)}`, ...heritage]
    .filter((part) => part !== "")
    .join(" ");
}

/**
 * A member's text with its continuation lines shifted left by the indentation
 * of the line it starts on, so a multiline member reads as if declared at the
 * top level. Lines that start inside a string or template literal keep their
 * whitespace, since it is part of the type.
 */
function dedentMember(member: ts.Node, source: ts.SourceFile, dropLines: ReadonlySet<number> = new Set()): string {
  const start = member.getStart(source);
  const text = member.getText(source);
  const firstLine = source.getLineAndCharacterOfPosition(start).line;
  const lineStart = source.getLineStarts()[firstLine] ?? start;
  const indent = /^[ \t]*/.exec(source.text.slice(lineStart, start))?.[0].length ?? 0;
  if ((indent === 0 && dropLines.size === 0) || !text.includes("\n")) {
    return text;
  }
  const literals: { start: number; end: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      literals.push({ start: node.getStart(source) - start, end: node.getEnd() - start });
    }
    ts.forEachChild(node, visit);
  };
  visit(member);
  let offset = 0;
  return text
    .split("\n")
    .flatMap((line, index) => {
      const lineOffset = offset;
      offset += line.length + 1;
      if (dropLines.has(firstLine + index)) {
        return [];
      }
      if (index === 0 || literals.some((literal) => lineOffset > literal.start && lineOffset < literal.end)) {
        return [line];
      }
      const leading = /^[ \t]*/.exec(line)?.[0].length ?? 0;
      return [line.slice(Math.min(leading, indent))];
    })
    .join("\n");
}

/**
 * An interface's full declaration with its members' comments left out, so the block
 * shows the type's shape at a glance; each member's prose has its own section.
 * Only lines that hold nothing but a comment are dropped.
 */
function interfaceText(node: ts.InterfaceDeclaration, source: ts.SourceFile): string {
  const dropLines = new Set<number>();
  for (const member of node.members) {
    for (const range of ts.getLeadingCommentRanges(source.text, member.pos) ?? []) {
      const first = source.getLineAndCharacterOfPosition(range.pos).line;
      const last = source.getLineAndCharacterOfPosition(range.end).line;
      const lineStarts = source.getLineStarts();
      const before = source.text.slice(lineStarts[first], range.pos);
      const after = source.text.slice(range.end, lineStarts[last + 1] ?? source.text.length);
      if (before.trim() === "" && after.trim() === "") {
        for (let line = first; line <= last; line += 1) {
          dropLines.add(line);
        }
      }
    }
  }
  return dedentMember(node, source, dropLines);
}

/**
 * A type alias's declaration. When a union member carries a comment, declaration
 * emit leaves it between the previous member and its `|`, so the comment reads as
 * part of the wrong member; this lays the union out one member per line instead,
 * each under its own comment.
 */
function typeAliasText(node: ts.TypeAliasDeclaration, source: ts.SourceFile): string {
  const union = node.type;
  if (!ts.isUnionTypeNode(union)) {
    return node.getText(source);
  }
  const comments = union.types.map((_member, index) =>
    (ts.getLeadingCommentRanges(source.text, index === 0 ? union.pos : union.types[index - 1]!.end) ?? []).map(
      (range) => source.text.slice(range.pos, range.end),
    ),
  );
  if (comments.every((list) => list.length === 0)) {
    return node.getText(source);
  }
  const lines = [source.text.slice(node.getStart(source), union.pos).trim()];
  union.types.forEach((member, index) => {
    lines.push(...comments[index]!.map((comment) => `    ${comment}`));
    lines.push(`    | ${indentContinuation(member, source)}`);
  });
  return lines.join("\n");
}

/** A node's text with continuation lines indented four spaces, except lines that start inside a literal. */
function indentContinuation(node: ts.Node, source: ts.SourceFile): string {
  const start = node.getStart(source);
  const literals: { start: number; end: number }[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isStringLiteralLike(child) || ts.isTemplateLiteralToken(child)) {
      literals.push({ start: child.getStart(source) - start, end: child.getEnd() - start });
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  let offset = 0;
  return node
    .getText(source)
    .split("\n")
    .map((line, index) => {
      const lineOffset = offset;
      offset += line.length + 1;
      const inLiteral = literals.some((literal) => lineOffset > literal.start && lineOffset < literal.end);
      return index === 0 || inLiteral ? line : `    ${line}`;
    })
    .join("\n");
}

function memberEntries(members: ts.NodeArray<ts.ClassElement | ts.TypeElement | ts.EnumMember>, source: ts.SourceFile) {
  const entries = new Map<string, string>();
  for (const member of members) {
    // A constructor has no name node; the reference model names it `constructor`.
    const name = ts.isConstructorDeclaration(member)
      ? "constructor"
      : ts.isIndexSignatureDeclaration(member)
        ? "__index"
        : member.name;
    if (name === undefined) {
      continue;
    }
    if (typeof name !== "string" && !(ts.isIdentifier(name) || ts.isStringLiteral(name))) {
      continue;
    }
    if (ts.canHaveModifiers(member) && hasModifier(member, ts.SyntaxKind.PrivateKeyword)) {
      continue;
    }
    const key = typeof name === "string" ? name : name.text;
    const text = dedentMember(member, source);
    const existing = entries.get(key);
    // A repeated member name is a method overload set: one line per overload.
    entries.set(key, existing === undefined ? text : `${existing}\n${text}`);
  }
  return entries;
}

function addSignature(index: SignatureIndex, name: string, signature: SymbolSignature): void {
  const existing = index.get(name);
  if (existing === undefined) {
    index.set(name, signature);
    return;
  }
  // A repeated name is a function overload set.
  existing.overloads = [...(existing.overloads ?? []), signature.text];
}

/**
 * Adds a declaration that merges with an existing one of the same name, such as a
 * namespace next to an interface, or a second declaration of the same interface.
 */
function mergeSignature(index: SignatureIndex, name: string, signature: SymbolSignature): void {
  const existing = index.get(name);
  if (existing === undefined) {
    index.set(name, signature);
    return;
  }
  if (signature.text !== existing.text && !(existing.merged ?? []).includes(signature.text)) {
    existing.merged = [...(existing.merged ?? []), signature.text];
  }
  if (signature.members !== undefined) {
    existing.members ??= new Map();
    for (const [name, text] of signature.members) {
      const previous = existing.members.get(name);
      existing.members.set(name, previous === undefined ? text : `${previous}\n${text}`);
    }
  }
  if (signature.namespaceMembers !== undefined) {
    existing.namespaceMembers = new Map([...(existing.namespaceMembers ?? []), ...signature.namespaceMembers]);
  }
}

/** `import("../types").ReadonlyErrorRegistry` → `ReadonlyErrorRegistry`; adds a terminating `;`. */
function tidy(text: string, terminate: boolean): string {
  const source = ts.createSourceFile("signature.d.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const prefixes: { start: number; end: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportTypeNode(node) && node.qualifier !== undefined) {
      const keyword = node.getChildren(source).find((child) => child.kind === ts.SyntaxKind.ImportKeyword);
      if (keyword !== undefined) {
        prefixes.push({ start: keyword.getStart(source), end: node.qualifier.getStart(source) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const { start, end } of prefixes.sort((left, right) => right.start - left.start)) {
    text = text.slice(0, start) + text.slice(end);
  }
  const stripped = text.trim();
  return terminate && !stripped.endsWith(";") ? `${stripped};` : stripped;
}

function modifiersText(node: ts.HasModifiers, source: ts.SourceFile): string {
  return (ts.getModifiers(node) ?? []).map((modifier) => modifier.getText(source)).join(" ");
}

function collectDeclarations(source: ts.SourceFile): SignatureIndex {
  return collectStatements(source.statements, source);
}

function collectStatements(statements: readonly ts.Statement[], source: ts.SourceFile): SignatureIndex {
  const index: SignatureIndex = new Map();

  for (const statement of statements) {
    if (ts.isFunctionDeclaration(statement)) {
      const name = declaredName(statement.name, statement);
      if (name !== undefined) {
        addSignature(index, name, { text: tidy(headerText(statement, source), true) });
      }
      continue;
    }

    if (ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
      const name = declaredName(statement.name, statement);
      if (name !== undefined) {
        mergeSignature(index, name, {
          members: memberEntries(statement.members, source),
          text: tidy(
            ts.isInterfaceDeclaration(statement) ? interfaceText(statement, source) : headerText(statement, source),
            false,
          ),
        });
      }
      continue;
    }

    if (ts.isTypeAliasDeclaration(statement)) {
      index.set(statement.name.text, {
        ...(ts.isTypeLiteralNode(statement.type) ? { members: memberEntries(statement.type.members, source) } : {}),
        text: tidy(typeAliasText(statement, source), true),
      });
      continue;
    }

    if (ts.isEnumDeclaration(statement)) {
      mergeSignature(index, statement.name.text, {
        members: memberEntries(statement.members, source),
        text: `${modifiersText(statement, source)} enum ${statement.name.text}`.trim(),
      });
      continue;
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          const keyword = statement.declarationList.flags & ts.NodeFlags.Const ? "const" : "let";
          const parts = [modifiersText(statement, source), keyword, declaration.getText(source)].filter(
            (part) => part !== "",
          );
          index.set(declaration.name.text, { text: tidy(parts.join(" "), true) });
        }
      }
      continue;
    }

    if (ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
      const body = statement.body !== undefined && ts.isModuleBlock(statement.body) ? statement.body : undefined;
      mergeSignature(index, statement.name.text, {
        namespaceMembers: collectStatements(body?.statements ?? [], source),
        text: `${modifiersText(statement, source)} namespace ${statement.name.text}`.trim(),
      });
    }
  }

  return index;
}

/**
 * Slices exported declaration text out of one emitted `.d.ts`.
 *
 * The file is parsed on its own — no type program — because declaration files are
 * already resolved and only their text is wanted. `export ... from` re-export
 * statements are ignored here; {@link buildSignatureResolver} follows those across
 * files.
 * @param dtsText Contents of a single `.d.ts` file.
 * @param fileName Name used in parser diagnostics only.
 * @returns Signatures for every declaration in the file, keyed by name.
 */
export function extractSignatures(dtsText: string, fileName = "module.d.ts"): SignatureIndex {
  return collectDeclarations(ts.createSourceFile(fileName, dtsText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
}

/**
 * The declarations inside each `declare module "./relative"` block, keyed by the path of
 * the file the block augments, so a member another entrypoint adds to an exported
 * interface gets its signature. Augmentations of packages, and of files outside `files`,
 * are ignored.
 */
function collectAugmentations(files: ReadonlyMap<string, string>): Map<string, SignatureIndex> {
  const augmentations = new Map<string, SignatureIndex>();
  for (const [path, text] of files) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const statement of source.statements) {
      if (
        !ts.isModuleDeclaration(statement) ||
        !ts.isStringLiteral(statement.name) ||
        !statement.name.text.startsWith(".") ||
        statement.body === undefined ||
        !ts.isModuleBlock(statement.body)
      ) {
        continue;
      }
      const target = resolveDtsCandidates(path, statement.name.text).find((candidate) => files.has(candidate));
      if (target === undefined) {
        continue;
      }
      const index = augmentations.get(target) ?? new Map<string, SymbolSignature>();
      for (const [name, signature] of collectStatements(statement.body.statements, source)) {
        mergeSignature(index, name, signature);
      }
      augmentations.set(target, index);
    }
  }
  return augmentations;
}

/** One `export ... from "./other"` edge out of a `.d.ts`. */
interface ReexportEdge {
  /** The `from` module specifier, such as `./result.js`. */
  module: string;
  /** `true` for `export * from`. */
  all: boolean;
  /** Exported name to the name it has in the target module, for `export { a, b as c } from`. */
  names: Map<string, string>;
  /** Namespace binding for `export * as ns from`. */
  namespace?: string;
}

/** An imported binding: `import { orig as local } from "./m"`. */
interface ImportBinding {
  module: string;
  original: string;
}

/** How one `.d.ts` connects an exported name to a declaration elsewhere. */
interface ModuleGraph {
  /** `export ... from` edges. */
  reexports: ReexportEdge[];
  /** `export { local as public }` with no `from`: public name to the local binding it points at. */
  localAliases: Map<string, string>;
  /** `import { orig as local } from "./m"`: local binding to where it came from. */
  imports: Map<string, ImportBinding>;
}

/**
 * Reads declaration-barrel edges for signature and documentation analysis.
 * @param source Parsed declaration file.
 * @returns Re-exports, local aliases, and imported bindings.
 */
export function collectModuleGraph(source: ts.SourceFile): ModuleGraph {
  const reexports: ReexportEdge[] = [];
  const localAliases = new Map<string, string>();
  const imports = new Map<string, ImportBinding>();

  for (const statement of source.statements) {
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined &&
      hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
    ) {
      localAliases.set(DEFAULT_EXPORT_NAME, statement.name.text);
    }
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (clause?.name !== undefined) {
        imports.set(clause.name.text, { module: statement.moduleSpecifier.text, original: DEFAULT_EXPORT_NAME });
      }
      const bindings = clause?.namedBindings;
      for (const element of bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : []) {
        imports.set(element.name.text, {
          module: statement.moduleSpecifier.text,
          original: (element.propertyName ?? element.name).text,
        });
      }
      continue;
    }

    if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression)) {
      localAliases.set(statement.isExportEquals ? "export=" : DEFAULT_EXPORT_NAME, statement.expression.text);
      continue;
    }

    if (!ts.isExportDeclaration(statement)) {
      continue;
    }
    if (statement.moduleSpecifier === undefined) {
      if (statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          localAliases.set(element.name.text, (element.propertyName ?? element.name).text);
        }
      }
      continue;
    }
    if (!ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const module = statement.moduleSpecifier.text;
    if (statement.exportClause === undefined) {
      reexports.push({ all: true, module, names: new Map() });
      continue;
    }
    if (!ts.isNamedExports(statement.exportClause)) {
      reexports.push({ all: false, module, names: new Map(), namespace: statement.exportClause.name.text });
      continue;
    }
    const names = new Map<string, string>();
    for (const element of statement.exportClause.elements) {
      names.set(element.name.text, (element.propertyName ?? element.name).text);
    }
    reexports.push({ all: false, module, names });
  }

  return { imports, localAliases, reexports };
}

/**
 * Lists declaration paths a relative module specifier could resolve to.
 * @param fromPath Importing declaration's POSIX path.
 * @param specifier Relative module specifier.
 * @returns Candidates in declaration resolution order.
 */
export function resolveDtsCandidates(fromPath: string, specifier: string): string[] {
  const base = posix.normalize(
    posix.join(posix.dirname(fromPath), specifier.replace(/\.d\.[cm]?ts$/, "").replace(/\.[cm]?[jt]s$/, "")),
  );
  if (/\.(?:cjs|cts|d\.cts)$/.test(specifier)) {
    return [`${base}.d.cts`];
  }
  return [
    `${base}.d.ts`,
    `${base}.d.mts`,
    `${base}.d.cts`,
    `${base}/index.d.ts`,
    `${base}/index.d.mts`,
    `${base}/index.d.cts`,
  ];
}

/** Resolves a symbol's signature to whichever `.d.ts` actually declares it, following re-exports. */
export interface SignatureResolver {
  /**
   * @param entryPath Key of the entrypoint `.d.ts` in the files given to {@link buildSignatureResolver}.
   * @param name Exported symbol name.
   * @returns Its signature, or `undefined` when no file in the set declares it.
   */
  lookup(entryPath: string, name: string): SymbolSignature | undefined;
}

/**
 * Builds a resolver over a package's emitted `.d.ts` files.
 *
 * A published entrypoint `.d.ts` is often a barrel that only re-exports from
 * sibling files, so a symbol's real declaration usually lives elsewhere. The
 * resolver walks `export { ... } from` and `export * from` edges to find it.
 * @param files Emitted `.d.ts` contents keyed by POSIX path (any consistent root).
 * @returns A resolver whose `lookup` keys are those same paths.
 */
export function buildSignatureResolver(files: ReadonlyMap<string, string>): SignatureResolver {
  const augmentations = collectAugmentations(files);
  const collect = (source: ts.SourceFile): SignatureIndex => {
    const index = collectDeclarations(source);
    for (const [name, signature] of augmentations.get(source.fileName) ?? []) {
      const existing = index.get(name);
      // An augmentation adds members to a declaration; its own header would only repeat the original's.
      if (existing !== undefined && signature.members !== undefined) {
        mergeSignature(index, name, { members: signature.members, text: existing.text });
      }
    }
    return index;
  };
  return buildModuleResolver(files, collect, renameSignature, (name, namespaceMembers) => ({
    namespaceMembers,
    text: `export namespace ${name}`,
  }));
}

/**
 * Gives a signature the name an export publishes it under, when a barrel renames it. Only the
 * declared name changes, plus type references in the same text that name the declaration itself.
 * @param signature Signature found under the declaration's own name.
 * @param from The declaration's name.
 * @param to The name the barrel publishes it under.
 * @returns A copy with the name changed in every line of the signature.
 */
function renameSignature(signature: SymbolSignature, from: string, to: string): SymbolSignature {
  const renamed: SymbolSignature = {
    ...signature,
    text: renameDeclaredName(signature.text, from, to, true),
  };
  if (signature.overloads !== undefined) {
    renamed.overloads = signature.overloads.map((text) => renameDeclaredName(text, from, to, true));
  }
  if (signature.merged !== undefined) {
    renamed.merged = signature.merged.map((text) => renameDeclaredName(text, from, to, true));
  }
  if (signature.members !== undefined) {
    renamed.members = new Map(
      [...signature.members].map(([name, text]) => [name, renameDeclaredName(text, from, to, false)]),
    );
  }
  return renamed;
}

function leadingIdentifier(name: ts.EntityName): ts.Identifier {
  return ts.isQualifiedName(name) ? leadingIdentifier(name.left) : name;
}

/**
 * Renames `from` to `to` where the text declares it, and in type references to it. A type
 * parameter or `infer` binding named `from` shadows the references inside its scope, so those stay.
 * @param text One declaration's text, or a class member's text when `declaration` is `false`.
 * @param declaration `true` when the text is a declaration whose own name is `from`.
 * @returns The text with the name changed.
 */
function renameDeclaredName(text: string, from: string, to: string, declaration: boolean): string {
  // A class member only parses inside a class body, so it is wrapped and unwrapped again.
  const prefix = declaration ? "" : "declare class __Member {\n";
  const suffix = declaration ? "" : "\n}";
  const wrapped = `${prefix}${text}${suffix}`;
  const source = ts.createSourceFile("signature.d.ts", wrapped, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const starts: number[] = [];

  if (declaration) {
    for (const statement of source.statements) {
      const names = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.map((declarator) => declarator.name)
        : [(statement as { name?: ts.Node }).name];
      for (const name of names) {
        if (name !== undefined && ts.isIdentifier(name) && name.text === from) {
          starts.push(name.getStart(source));
        }
      }
    }
  }

  const visit = (node: ts.Node, outer: ReadonlySet<string>): void => {
    const bound = boundNames(node);
    const scope = bound.length === 0 ? outer : new Set([...outer, ...bound]);
    if (ts.isTypeReferenceNode(node)) {
      const head = leadingIdentifier(node.typeName);
      if (head.text === from && !scope.has(from)) {
        starts.push(head.getStart(source));
      }
    }
    if (ts.isConditionalTypeNode(node)) {
      visit(node.checkType, scope);
      visit(node.extendsType, scope);
      visit(node.trueType, new Set([...scope, ...inferNames(node.extendsType)]));
      visit(node.falseType, scope);
      return;
    }
    ts.forEachChild(node, (child) => visit(child, scope));
  };
  visit(source, new Set());

  let renamed = wrapped;
  for (const start of [...new Set(starts)].sort((a, b) => b - a)) {
    renamed = renamed.slice(0, start) + to + renamed.slice(start + from.length);
  }
  return renamed.slice(prefix.length, renamed.length - suffix.length);
}

/** Original declaration nodes and exported names reachable through declaration barrels. */
export interface DeclarationResolver {
  /** Resolves an exported name to its original declarations, including overloads. */
  lookup(entryPath: string, name: string): readonly ts.Node[] | undefined;
  /** Lists only top-level public names, including aliases and star re-exports. */
  exports(entryPath: string): string[];
}

function collectDeclarationNodes(statements: readonly ts.Statement[]): Map<string, readonly ts.Node[]> {
  const nodes = new Map<string, readonly ts.Node[]>();
  const add = (name: string, node: ts.Node) => nodes.set(name, [...(nodes.get(name) ?? []), node]);
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          add(declaration.name.text, declaration);
        }
      }
    } else if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement) ||
      ts.isModuleDeclaration(statement)
    ) {
      const name = statement.name?.text ?? DEFAULT_EXPORT_NAME;
      add(name, statement);
      if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword) && name !== DEFAULT_EXPORT_NAME) {
        add(DEFAULT_EXPORT_NAME, statement);
      }
    } else if (ts.isExportAssignment(statement) && !ts.isIdentifier(statement.expression)) {
      add(DEFAULT_EXPORT_NAME, statement);
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      ts.isNamespaceExport(statement.exportClause)
    ) {
      // The namespace binding originates here; its members are not top-level exports.
      add(statement.exportClause.name.text, statement);
    }
  }
  return nodes;
}

/**
 * Resolves top-level exports to their original AST nodes without creating a type program.
 * @param files Declaration contents keyed by consistent POSIX paths.
 * @returns Declaration lookup and public export enumeration using the signature resolver's barrel graph.
 */
export function buildDeclarationResolver(files: ReadonlyMap<string, string>): DeclarationResolver {
  return buildModuleResolver(
    files,
    (source) => collectDeclarationNodes(source.statements),
    (declarations) => declarations,
  );
}

function collectExportNames(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (ts.canHaveModifiers(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
        names.add(DEFAULT_EXPORT_NAME);
      } else {
        for (const name of collectDeclarationNodes([statement]).keys()) {
          names.add(name);
        }
      }
    }
    if (ts.isExportAssignment(statement)) {
      names.add(statement.isExportEquals ? "export=" : DEFAULT_EXPORT_NAME);
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause !== undefined) {
      const clause = statement.exportClause;
      for (const name of ts.isNamedExports(clause)
        ? clause.elements.map((element) => element.name.text)
        : [clause.name.text]) {
        names.add(name);
      }
    }
  }
  return names;
}

function buildModuleResolver<T>(
  files: ReadonlyMap<string, string>,
  collect: (source: ts.SourceFile) => Map<string, T>,
  rename: (value: T, from: string, to: string) => T,
  namespace?: (name: string, members: Map<string, T>) => T,
) {
  const declarations = new Map<string, Map<string, T>>();
  const graphs = new Map<string, ModuleGraph>();
  const exportedNames = new Map<string, Set<string>>();
  for (const [path, text] of files) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    declarations.set(path, collect(source));
    graphs.set(path, collectModuleGraph(source));
    exportedNames.set(path, collectExportNames(source));
  }

  const resolveEdgeTarget = (fromPath: string, specifier: string): string | undefined =>
    resolveDtsCandidates(fromPath, specifier).find((candidate) => files.has(candidate));

  // A value found under another name keeps its declared name; show the public one. A `default` export is never renamed to.
  const asPublic = (found: T | undefined, declaredName: string, publicName: string): T | undefined =>
    found === undefined || declaredName === publicName || publicName === DEFAULT_EXPORT_NAME || publicName === "export="
      ? found
      : rename(found, declaredName, publicName);

  const lookup = (entryPath: string, name: string, seen: Set<string>): T | undefined => {
    // Key the guard on the pair: a renamed edge reaches the same file under a
    // different name, and that second visit must not be blocked by the first.
    const visitKey = JSON.stringify([entryPath, name]);
    if (seen.has(visitKey)) {
      return undefined;
    }
    seen.add(visitKey);

    const graph = graphs.get(entryPath);
    const isRemoteExport = graph?.reexports.some((edge) => edge.names.has(name)) ?? false;
    const direct = declarations.get(entryPath)?.get(name);
    if (direct !== undefined && !isRemoteExport) {
      return direct;
    }

    const localBinding = graph?.localAliases.get(name);
    if (localBinding !== undefined && localBinding !== name) {
      const found = lookup(entryPath, localBinding, seen);
      if (found !== undefined) {
        return asPublic(found, localBinding, name);
      }
    }

    const imported = graph?.imports.get(name);
    if (imported !== undefined) {
      const targetPath = resolveEdgeTarget(entryPath, imported.module);
      const found = targetPath === undefined ? undefined : lookup(targetPath, imported.original, seen);
      if (found !== undefined) {
        return asPublic(found, imported.original, name);
      }
    }

    // Explicit re-exports shadow star exports, irrespective of statement order.
    const edges = graph?.reexports ?? [];
    for (const edge of [
      ...edges.filter((candidate) => !candidate.all),
      ...edges.filter((candidate) => candidate.all),
    ]) {
      if (edge.all && name === DEFAULT_EXPORT_NAME) {
        continue;
      }
      const targetPath = resolveEdgeTarget(entryPath, edge.module);
      if (targetPath === undefined) {
        continue;
      }
      if (edge.namespace === name && namespace !== undefined) {
        const members = new Map<string, T>();
        for (const exported of listExports(targetPath, new Set())) {
          const found = lookup(targetPath, exported, new Set(seen));
          if (found !== undefined) {
            members.set(exported, found);
          }
        }
        return namespace(name, members);
      }
      if (edge.all && !listExports(targetPath, new Set()).has(name)) {
        continue;
      }
      const targetName = edge.all ? name : edge.names.get(name);
      if (targetName === undefined) {
        continue;
      }
      const found = lookup(targetPath, targetName, seen);
      if (found !== undefined) {
        return asPublic(found, targetName, name);
      }
    }
    return undefined;
  };

  const listExports = (entryPath: string, seen: Set<string>): Set<string> => {
    if (seen.has(entryPath)) {
      return new Set();
    }
    seen.add(entryPath);
    const names = new Set(exportedNames.get(entryPath));
    for (const edge of graphs.get(entryPath)?.reexports ?? []) {
      const target = resolveEdgeTarget(entryPath, edge.module);
      if (!edge.all || target === undefined) {
        continue;
      }
      for (const name of listExports(target, seen)) {
        if (name !== DEFAULT_EXPORT_NAME) {
          names.add(name);
        }
      }
    }
    return names;
  };

  return {
    exports: (entryPath: string) => [...listExports(entryPath, new Set())],
    lookup: (entryPath: string, name: string) => lookup(entryPath, name, new Set()),
  };
}

function withSignature(symbol: ReferenceSymbol, index: SignatureIndex | undefined): ReferenceSymbol {
  const found = index?.get(symbol.name);
  if (found === undefined) {
    return symbol;
  }
  const lines = [found.text, ...(found.overloads ?? [])];
  const name =
    symbol.name === DEFAULT_EXPORT_NAME || symbol.name === "export="
      ? (collectDeclarationNodes(
          ts.createSourceFile("signature.d.ts", found.text, ts.ScriptTarget.Latest, true).statements,
        )
          .keys()
          .next().value ?? symbol.name)
      : symbol.name;
  return {
    ...symbol,
    name,
    ...(name === symbol.name ? {} : { exportName: symbol.name }),
    // Overloads documented apart line up with the `.d.ts` overloads, both in source order.
    overloads:
      symbol.overloads.length === lines.length
        ? symbol.overloads.map((overload, index) => ({ ...overload, signature: lines[index] }))
        : symbol.overloads,
    namespaceMembers: symbol.namespaceMembers.map((member) => withSignature(member, found.namespaceMembers)),
    members: symbol.members.flatMap((member) => {
      const text = found.members?.get(member.name);
      if (member.kind === "constructor" && text === undefined) {
        return [];
      }
      return text === undefined ? member : { ...member, signature: text };
    }),
    // Overloads and merged declarations join the signature block as separate lines.
    signature: [found.text, ...(found.overloads ?? []), ...(found.merged ?? [])].join("\n"),
  };
}

/**
 * Fills the `signature` fields of a reference model from per-module signature indexes.
 * @param model Model produced by `buildReferenceModel`.
 * @param signaturesByModule Signature index for each entrypoint, keyed by its `module` name.
 * @returns A new model with symbol and member `signature` text attached where a match was found.
 */
export function attachSignatures(
  model: ReferenceModel,
  signaturesByModule: Map<string, SignatureIndex>,
): ReferenceModel {
  const entrypoints: ReferenceEntrypoint[] = model.entrypoints.map((entrypoint) => ({
    ...entrypoint,
    symbols: entrypoint.symbols.map((symbol) => withSignature(symbol, signaturesByModule.get(entrypoint.module))),
  }));
  return { ...model, entrypoints };
}

/** A type a declaration names: its leftmost identifier, and the module of an `import("…")` type. */
interface NamedType {
  name: string;
  module?: string;
  declarations?: readonly ts.Node[];
  isTypeQuery?: boolean;
}

function leftmostName(name: ts.EntityName | ts.Expression): string | undefined {
  let current: ts.Node = name;
  while (ts.isQualifiedName(current) || ts.isPropertyAccessExpression(current)) {
    current = ts.isQualifiedName(current) ? current.left : current.expression;
  }
  return ts.isIdentifier(current) ? current.text : undefined;
}

/** `infer` names a conditional type's `extends` clause binds, leaving out a nested conditional's own. */
function inferNames(extendsType: ts.TypeNode): string[] {
  const names: string[] = [];
  const visit = (current: ts.Node): void => {
    if (ts.isInferTypeNode(current)) {
      names.push(current.typeParameter.name.text);
    }
    if (ts.isConditionalTypeNode(current)) {
      [current.checkType, current.trueType, current.falseType].forEach(visit);
      return;
    }
    ts.forEachChild(current, visit);
  };
  visit(extendsType);
  return names;
}

/** Names a node binds for its children: type parameters, a mapped-type key, or a namespace's own members. */
function boundNames(node: ts.Node): string[] {
  if (ts.isMappedTypeNode(node)) {
    return [node.typeParameter.name.text];
  }
  if (ts.isModuleBlock(node)) {
    return [...collectDeclarationNodes(node.statements).keys()];
  }
  const { typeParameters } = node as { typeParameters?: readonly ts.TypeParameterDeclaration[] };
  return (typeParameters ?? []).map((parameter) => parameter.name.text);
}

/**
 * Types a declaration names as its `.d.ts` text prints them, leaving out a name where
 * something binds it for its own use: a type parameter, a mapped-type key, an `infer`
 * binding in its conditional's true branch. Namespace-local names carry their declarations.
 */
function namedTypes(node: ts.Node): NamedType[] {
  const named: NamedType[] = [];
  const add = (current: ts.Node, scope: ReadonlySet<string>, name: string | undefined, module?: string): void => {
    if (name !== undefined && (module !== undefined || !scope.has(name))) {
      const isTypeQuery = ts.isTypeQueryNode(current) || (ts.isImportTypeNode(current) && current.isTypeOf);
      if (module === undefined) {
        for (let parent = current.parent; parent !== undefined; parent = parent.parent) {
          const declarations = ts.isModuleBlock(parent)
            ? collectDeclarationNodes(parent.statements).get(name)
            : undefined;
          if (declarations !== undefined) {
            named.push({ declarations, isTypeQuery, name });
            return;
          }
        }
      }
      named.push(module === undefined ? { isTypeQuery, name } : { isTypeQuery, module, name });
    }
  };
  const visit = (current: ts.Node, outer: ReadonlySet<string>): void => {
    const bound = ts.isModuleBlock(current) ? [] : boundNames(current);
    const scope = bound.length === 0 ? outer : new Set([...outer, ...bound]);
    if (ts.isTypeReferenceNode(current)) {
      add(current, scope, leftmostName(current.typeName));
    } else if (ts.isExpressionWithTypeArguments(current)) {
      add(current, scope, leftmostName(current.expression));
    } else if (ts.isTypeQueryNode(current)) {
      add(current, scope, leftmostName(current.exprName));
    } else if (
      ts.isImportTypeNode(current) &&
      current.qualifier !== undefined &&
      ts.isLiteralTypeNode(current.argument) &&
      ts.isStringLiteral(current.argument.literal)
    ) {
      add(current, scope, leftmostName(current.qualifier), current.argument.literal.text);
    } else if (ts.isConditionalTypeNode(current)) {
      visit(current.checkType, scope);
      visit(current.extendsType, scope);
      visit(current.trueType, new Set([...scope, ...inferNames(current.extendsType)]));
      visit(current.falseType, scope);
      return;
    }
    ts.forEachChild(current, (child) => visit(child, scope));
  };
  visit(node, new Set());
  return named;
}

/** Global names that a package's hand-written declaration files declare, each with the first file declaring it. */
function ambientNames(ambient: ReadonlyMap<string, string>): Map<string, string> {
  const names = new Map<string, string>();
  for (const [path, text] of ambient) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const statements = ts.isExternalModule(source)
      ? source.statements.flatMap((statement) =>
          ts.isModuleDeclaration(statement) &&
          (statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0 &&
          statement.body !== undefined &&
          ts.isModuleBlock(statement.body)
            ? [...statement.body.statements]
            : [],
        )
      : source.statements;
    for (const name of collectDeclarationNodes(statements).keys()) {
      if (!names.has(name)) {
        names.set(name, path);
      }
    }
  }
  return names;
}

function isInternalDeclaration(
  node: ts.Node,
  isTypeQuery: boolean,
): node is
  | ts.TypeAliasDeclaration
  | ts.InterfaceDeclaration
  | ts.EnumDeclaration
  | ts.ClassDeclaration
  | ts.VariableDeclaration
  | ts.FunctionDeclaration
  | ts.ModuleDeclaration {
  return (
    ts.isTypeAliasDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    (isTypeQuery && (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isModuleDeclaration(node)))
  );
}

function jsDocSummary(node: ts.Node): string | undefined {
  const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc);
  const text = ts.getTextOfJSDocComment(docs.at(-1)?.comment)?.trim();
  return text === undefined || text === "" ? undefined : text;
}

/** `composition/object.d.ts` → `src/composition/object.ts`. */
/**
 * The package-relative source file an emitted declaration file was compiled from.
 * @param declarationPath The `.d.ts` path, as keyed in the emitted declarations.
 * @returns The source path, such as `src/composition/object.ts`.
 */
export function sourcePathOf(declarationPath: string): string {
  return `src/${declarationPath.replace(/\.d\.([cm]?)ts$/, ".$1ts")}`;
}

/** Where a named type leads: its declarations, a place no reader can find it, or nowhere to check. */
type Resolution = { declarations: readonly ts.Node[] } | { missing: true; declaredIn?: string } | undefined;

/**
 * Lists, under each entrypoint's `internalTypes`, the types its signatures name that no
 * entrypoint exports, following the types those name in turn, and reports in
 * `unresolved` a named type that cannot be listed.
 *
 * Names are read from the emitted `.d.ts`, the text the page prints, and not from
 * TypeDoc, which resolves some aliases, such as a conditional one, to what they stand
 * for. A name its file neither declares nor imports is a global; it is unresolved only
 * when one of the package's hand-written declaration files declares it, since that file
 * is never emitted for a reader to find.
 * @param model Model produced by `buildReferenceModel`.
 * @param files Emitted declaration contents keyed relative to `src/`, as `emitDeclarations` returns them.
 * @param entryDtsBySubpath Each entrypoint's declaration file, keyed like `files`, by `exports` subpath.
 * @param ambient The package's hand-written declaration files, keyed by package-relative path such as `src/env.d.ts`.
 * @returns A new model with `internalTypes` and `unresolved` filled.
 */
export function attachInternalTypes(
  model: ReferenceModel,
  files: ReadonlyMap<string, string>,
  entryDtsBySubpath: ReadonlyMap<string, string>,
  ambient: ReadonlyMap<string, string>,
): ReferenceModel {
  const handwritten = new Map([...ambient].map(([path, text]) => [path.replace(/^src\//, ""), text]));
  const allFiles = new Map([...handwritten, ...files]);
  const resolver = buildDeclarationResolver(allFiles);
  const globals = ambientNames(ambient);
  // `export * as name` stands for its module's exports, so the types its members name are walked too.
  const membersOf = (node: ts.Node, seen: Set<string>): readonly ts.Node[] => {
    if (
      !ts.isExportDeclaration(node) ||
      node.exportClause === undefined ||
      !ts.isNamespaceExport(node.exportClause) ||
      node.moduleSpecifier === undefined ||
      !ts.isStringLiteral(node.moduleSpecifier)
    ) {
      return [node];
    }
    const target = resolveDtsCandidates(node.getSourceFile().fileName, node.moduleSpecifier.text).find((candidate) =>
      allFiles.has(candidate),
    );
    if (target === undefined || seen.has(target)) {
      return [];
    }
    seen.add(target);
    return resolver
      .exports(target)
      .flatMap((name) => resolver.lookup(target, name) ?? [])
      .flatMap((member) => membersOf(member, seen));
  };
  const declarationsOf = (subpath: string, name: string): readonly ts.Node[] => {
    const entryDts = entryDtsBySubpath.get(subpath);
    const nodes = (entryDts === undefined ? undefined : resolver.lookup(entryDts, name)) ?? [];
    return nodes.flatMap((node) => membersOf(node, new Set()));
  };
  const documented = new Set<ts.Node>();
  const markDocumented = (symbol: ReferenceSymbol, nodes: readonly ts.Node[]): void => {
    nodes.forEach((node) => documented.add(node));
    const nested = nodes.flatMap((node) =>
      ts.isModuleDeclaration(node) && node.body !== undefined && ts.isModuleBlock(node.body)
        ? [...collectDeclarationNodes(node.body.statements).values()].flat()
        : [],
    );
    for (const member of symbol.namespaceMembers) {
      markDocumented(
        member,
        nested.filter((node) => (node as { name?: ts.Identifier }).name?.text === member.name),
      );
    }
  };
  for (const entrypoint of model.entrypoints) {
    for (const symbol of entrypoint.symbols) {
      const nodes = declarationsOf(entrypoint.subpath, symbol.exportName ?? symbol.name);
      markDocumented(symbol, nodes);
    }
  }

  const resolve = (path: string, type: NamedType): Resolution => {
    const resolved = (declarations: readonly ts.Node[] | undefined): Resolution => {
      const handwrittenNode = declarations?.find((node) => !files.has(node.getSourceFile().fileName));
      return handwrittenNode === undefined
        ? declarations === undefined
          ? undefined
          : { declarations }
        : { declaredIn: `src/${handwrittenNode.getSourceFile().fileName}`, missing: true };
    };
    if (type.declarations !== undefined) {
      return resolved(type.declarations);
    }
    if (type.module !== undefined) {
      if (!type.module.startsWith(".")) {
        return undefined;
      }
      const target = resolveDtsCandidates(path, type.module).find((candidate) => allFiles.has(candidate));
      const declarations = target === undefined ? undefined : resolver.lookup(target, type.name);
      return resolved(declarations);
    }
    // Follows the file's imports and re-exports too; a name it cannot place is a global.
    const declarations = resolver.lookup(path, type.name);
    if (declarations !== undefined) {
      return resolved(declarations);
    }
    const declaredIn = globals.get(type.name);
    return declaredIn === undefined ? undefined : { declaredIn, missing: true };
  };

  const unresolved: UnresolvedTypeReference[] = [];
  const entrypoints = model.entrypoints.map((entrypoint): ReferenceEntrypoint => {
    const { page, subpath } = entrypoint;
    const at = page === undefined ? { subpath } : { page, subpath };
    const internal: ReferenceInternalType[] = [];
    const listed = new Set<ts.Node>();
    // Symbols follow page order, so findings do too; each name is reported once per symbol.
    const queue = entrypoint.symbols.map((symbol) => ({
      nodes: declarationsOf(subpath, symbol.exportName ?? symbol.name),
      symbol: symbol.name,
    }));
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const { symbol } = next;
      const reported = new Set<string>();
      const report = (name: string, declaredIn: string | undefined): void => {
        if (!reported.has(name)) {
          reported.add(name);
          unresolved.push(declaredIn === undefined ? { ...at, name, symbol } : { ...at, declaredIn, name, symbol });
        }
      };
      for (const node of next.nodes) {
        const path = node.getSourceFile().fileName;
        for (const type of namedTypes(node)) {
          const found = resolve(path, type);
          if (found === undefined) {
            continue;
          }
          if ("missing" in found) {
            report(type.name, found.declaredIn);
            continue;
          }
          if (found.declarations.some((declaration) => documented.has(declaration))) {
            continue;
          }
          const types = found.declarations.filter((declaration) =>
            isInternalDeclaration(declaration, type.isTypeQuery === true),
          );
          const [first] = types;
          if (first === undefined) {
            report(type.name, sourcePathOf(found.declarations[0]?.getSourceFile().fileName ?? path));
            continue;
          }
          if (listed.has(first)) {
            continue;
          }
          listed.add(first);
          const name = first.name !== undefined && ts.isIdentifier(first.name) ? first.name.text : type.name;
          const declaredIn = sourcePathOf(first.getSourceFile().fileName);
          // The reader cannot import it either way, so a module's `export` is left off.
          const signature = types
            .map((declaration) => {
              const statement = ts.isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
              const text =
                ts.isVariableDeclaration(declaration) && ts.isVariableStatement(statement)
                  ? (collectStatements([statement], declaration.getSourceFile()).get(name)?.text ??
                    declaration.getText())
                  : declaration.getText();
              return tidy(text.replace(/^export (?:default )?/, ""), ts.isTypeAliasDeclaration(declaration));
            })
            .join("\n");
          // The same helper copied into two files is one entry that names both.
          const same = internal.find((entry) => entry.name === name && entry.signature === signature);
          if (same === undefined) {
            const doc = jsDocSummary(first);
            internal.push({ declaredIn: [declaredIn], name, signature, ...(doc === undefined ? {} : { doc }) });
          } else if (!same.declaredIn.includes(declaredIn)) {
            same.declaredIn.push(declaredIn);
          }
          queue.push({ nodes: types, symbol: name });
        }
      }
    }
    internal.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const type of internal) {
      type.declaredIn.sort();
    }
    return { ...entrypoint, internalTypes: internal };
  });
  return { ...model, entrypoints, unresolved };
}
