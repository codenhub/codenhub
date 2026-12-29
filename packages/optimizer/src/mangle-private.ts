import { parseAst } from "rolldown/parseAst";

import type { DeclaredPrivate } from "./declared-private.ts";

type Statements = ReturnType<typeof parseAst>["body"];
type AnyNode = { type: string; start: number; end: number; [key: string]: unknown };

const RESERVED_MEMBERS = new Set([
  "constructor",
  "prototype",
  "length",
  "name",
  "message",
  "stack",
  "cause",
  "code",
  "toString",
  "valueOf",
  "toJSON",
  "then",
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
  "handleEvent",
]);

function walkAll(node: AnyNode, visit: (current: AnyNode, parent?: AnyNode, parentKey?: string) => void): void {
  function run(current: AnyNode, parent?: AnyNode, parentKey?: string): void {
    visit(current, parent, parentKey);
    for (const [key, value] of Object.entries(current)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          run(item as AnyNode, current, key);
        }
      }
    }
  }
  run(node);
}

// Convert internal-only fields and methods on unexported, unsubclassed classes to ES `#private`
// so downstream minifiers can shorten them to single-character private names. TypeScript already keeps
// other code away from a member it declares private, so those convert on any class.
export function manglePrivate(
  code: string,
  parsed?: Statements,
  declaredPrivate: DeclaredPrivate = new Map(),
): { code: string; names: string[]; records: number } | undefined {
  const statements = parsed ?? parseAst(code).body;
  const exported = new Set<string>();
  const extended = new Set<string>();
  const subclassesOf = new Map<string, Set<string>>();
  const classExternalProps = new Map<string, Set<string>>();
  const stringProps = new Set<string>();
  // Names reached without a dot, as in `this["name"]` or `"name" in this`, which no `#private` member answers to.
  const quotedProps = new Set<string>();
  const classes: { name: string; node: AnyNode }[] = [];

  function addClassExternal(className: string, propName: string): void {
    let set = classExternalProps.get(className);
    if (!set) {
      set = new Set();
      classExternalProps.set(className, set);
    }
    set.add(propName);
  }

  for (const statement of statements) {
    if (statement.type === "ExportNamedDeclaration") {
      for (const spec of statement.specifiers) {
        if (spec.local.type === "Identifier") {
          exported.add(spec.local.name);
        }
      }
      if (statement.declaration) {
        const inner = statement.declaration;
        if ((inner.type === "ClassDeclaration" || inner.type === "FunctionDeclaration") && inner.id) {
          exported.add(inner.id.name);
          if (inner.type === "ClassDeclaration" && declaredPrivate.has(inner.id.name)) {
            classes.push({ name: inner.id.name, node: inner as unknown as AnyNode });
          }
        } else if (inner.type === "VariableDeclaration") {
          for (const decl of inner.declarations) {
            if (decl.id.type === "Identifier") {
              exported.add(decl.id.name);
            }
          }
        }
      }
      continue;
    }
    if (statement.type === "ExportDefaultDeclaration") {
      const decl = statement.declaration;
      if (decl.type === "Identifier") {
        exported.add(decl.name);
      } else if (decl.type === "ClassDeclaration" && decl.id) {
        exported.add(decl.id.name);
        if (declaredPrivate.has(decl.id.name)) {
          classes.push({ name: decl.id.name, node: decl as unknown as AnyNode });
        }
      }
      continue;
    }
    if (statement.type === "ClassDeclaration" && statement.id) {
      classes.push({ name: statement.id.name, node: statement as unknown as AnyNode });
    } else if (statement.type === "VariableDeclaration") {
      for (const decl of statement.declarations) {
        if (decl.id.type === "Identifier" && decl.init?.type === "ClassExpression") {
          classes.push({ name: decl.id.name, node: decl.init as unknown as AnyNode });
        }
      }
    }
  }

  if (!classes.length) {
    return undefined;
  }

  const localClassNames = new Set(classes.map((item) => item.name));
  const classByName = new Map(classes.map((item) => [item.name, item.node]));
  const escapedClasses = new Set<string>();
  const instanceVars = new Map<string, string>();
  const instanceGetters = new Map<string, string>();

  function bindInstanceVar(varName: string, className: string): void {
    if (exported.has(varName)) {
      escapedClasses.add(className);
      return;
    }
    const prev = instanceVars.get(varName);
    if (prev && prev !== className) {
      escapedClasses.add(prev);
      escapedClasses.add(className);
    } else {
      instanceVars.set(varName, className);
    }
  }

  function isNullOrUndef(node: AnyNode): boolean {
    return (
      (node.type === "Literal" && node.value === null) || (node.type === "Identifier" && node.name === "undefined")
    );
  }

  // Scan the entire module for subclass bases, escaping class/instance references, and string keys.
  for (const statement of statements) {
    walkAll(statement as unknown as AnyNode, (node, parent, parentKey) => {
      if ((node.type === "ClassDeclaration" || node.type === "ClassExpression") && node.superClass) {
        const sup = node.superClass as AnyNode;
        if (sup.type === "Identifier") {
          const baseName = sup.name as string;
          extended.add(baseName);
          const childName =
            node.id && typeof (node.id as AnyNode).name === "string"
              ? ((node.id as AnyNode).name as string)
              : parent?.type === "VariableDeclarator" &&
                  parentKey === "init" &&
                  (parent.id as AnyNode).type === "Identifier"
                ? ((parent.id as AnyNode).name as string)
                : undefined;
          if (childName && localClassNames.has(childName) && !exported.has(childName)) {
            let subs = subclassesOf.get(baseName);
            if (!subs) {
              subs = new Set();
              subclassesOf.set(baseName, subs);
            }
            subs.add(childName);
          } else {
            escapedClasses.add(baseName);
          }
        }
      }
      if (node.type === "Identifier" && localClassNames.has(node.name as string)) {
        const isDeclId =
          ((parent?.type === "ClassDeclaration" || parent?.type === "ClassExpression") && parentKey === "id") ||
          (parent?.type === "VariableDeclarator" &&
            parentKey === "id" &&
            (parent.init as AnyNode | null)?.type === "ClassExpression");
        const isPropName =
          (parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed) ||
          (parent?.type === "Property" && parentKey === "key" && !parent.computed && !parent.shorthand) ||
          ((parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition") &&
            parentKey === "key" &&
            !parent.computed);
        const isLocalSuper =
          (parent?.type === "ClassDeclaration" || parent?.type === "ClassExpression") && parentKey === "superClass";
        const isAllowedUse =
          isDeclId ||
          isPropName ||
          isLocalSuper ||
          (parent?.type === "NewExpression" && parentKey === "callee") ||
          (parent?.type === "BinaryExpression" && parent.operator === "instanceof" && parentKey === "right");
        if (!isAllowedUse) {
          escapedClasses.add(node.name as string);
        }
      }
      if (
        node.type === "NewExpression" &&
        (node.callee as AnyNode).type === "Identifier" &&
        localClassNames.has((node.callee as AnyNode).name as string)
      ) {
        const className = (node.callee as AnyNode).name as string;
        if (
          parent?.type === "VariableDeclarator" &&
          parentKey === "init" &&
          (parent.id as AnyNode).type === "Identifier"
        ) {
          bindInstanceVar((parent.id as AnyNode).name as string, className);
        } else if (
          parent?.type === "AssignmentExpression" &&
          parentKey === "right" &&
          (parent.operator === "=" || parent.operator === "??=") &&
          (parent.left as AnyNode).type === "Identifier"
        ) {
          bindInstanceVar((parent.left as AnyNode).name as string, className);
        } else if (
          parent?.type === "MemberExpression" &&
          parentKey === "object" &&
          !parent.computed &&
          (parent.property as AnyNode).type === "Identifier"
        ) {
          addClassExternal(className, (parent.property as AnyNode).name as string);
        } else {
          escapedClasses.add(className);
        }
      }
      if (
        node.type === "MemberExpression" &&
        node.computed &&
        (node.property as AnyNode).type === "Literal" &&
        typeof (node.property as AnyNode).value === "string"
      ) {
        stringProps.add((node.property as AnyNode).value as string);
        quotedProps.add((node.property as AnyNode).value as string);
      }
      if (node.type === "BinaryExpression" && node.operator === "in" && (node.left as AnyNode).type === "Literal") {
        quotedProps.add(String((node.left as AnyNode).value));
      }
      if (
        node.type === "Literal" &&
        typeof node.value === "string" &&
        parent?.type === "CallExpression" &&
        parentKey === "arguments"
      ) {
        stringProps.add(node.value);
      }
    });
  }

  // Track local getter functions that return a confined instance variable (`const getCtrl = () => { ...; return ctrl; }`).
  function walkWithFn(node: AnyNode, fnName: string | undefined, parent?: AnyNode, parentKey?: string): void {
    let nextFn = fnName;
    if (node.type === "FunctionDeclaration" && node.id && typeof (node.id as AnyNode).name === "string") {
      nextFn = (node.id as AnyNode).name as string;
    } else if (
      (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") &&
      parent?.type === "VariableDeclarator" &&
      parentKey === "init" &&
      (parent.id as AnyNode).type === "Identifier"
    ) {
      nextFn = (parent.id as AnyNode).name as string;
    } else if (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression") {
      nextFn = undefined;
    }
    if (node.type === "Identifier" && instanceVars.has(node.name as string)) {
      const varName = node.name as string;
      const className = instanceVars.get(varName)!;
      const isDeclId = parent?.type === "VariableDeclarator" && parentKey === "id";
      const isPropName =
        (parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed) ||
        (parent?.type === "Property" && parentKey === "key" && !parent.computed && !parent.shorthand) ||
        ((parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition") &&
          parentKey === "key" &&
          !parent.computed);
      if (parent?.type === "MemberExpression" && parentKey === "object" && !parent.computed) {
        if ((parent.property as AnyNode).type === "Identifier") {
          addClassExternal(className, (parent.property as AnyNode).name as string);
        }
      } else if (
        parent?.type === "AssignmentExpression" &&
        parentKey === "left" &&
        (parent.operator === "=" || parent.operator === "??=") &&
        (isNullOrUndef(parent.right as AnyNode) ||
          ((parent.right as AnyNode).type === "NewExpression" &&
            ((parent.right as AnyNode).callee as AnyNode).type === "Identifier" &&
            ((parent.right as AnyNode).callee as AnyNode).name === className))
      ) {
        // Confined reset or lazy initialization of the instance variable.
      } else if (parent?.type === "ReturnStatement" && parentKey === "argument" && nextFn && !exported.has(nextFn)) {
        const prev = instanceGetters.get(nextFn);
        if (prev && prev !== className) {
          escapedClasses.add(prev);
          escapedClasses.add(className);
        } else {
          instanceGetters.set(nextFn, className);
        }
      } else {
        const isConfinedUse =
          isDeclId ||
          isPropName ||
          (parent?.type === "UnaryExpression" && (parent.operator === "!" || parent.operator === "typeof")) ||
          (parent?.type === "BinaryExpression" &&
            (parent.operator === "===" ||
              parent.operator === "!==" ||
              parent.operator === "==" ||
              parent.operator === "!=" ||
              parent.operator === "instanceof")) ||
          ((parent?.type === "IfStatement" || parent?.type === "ConditionalExpression") && parentKey === "test");
        if (!isConfinedUse) {
          escapedClasses.add(className);
        }
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "type" || key === "start" || key === "end") {
        continue;
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
          walkWithFn(item as AnyNode, nextFn, node, key);
        }
      }
    }
  }

  if (instanceVars.size > 0) {
    for (const statement of statements) {
      walkWithFn(statement as unknown as AnyNode, undefined);
    }
  }

  if (instanceGetters.size > 0) {
    for (const statement of statements) {
      walkAll(statement as unknown as AnyNode, (node, parent, parentKey) => {
        if (node.type === "Identifier" && instanceGetters.has(node.name as string)) {
          const className = instanceGetters.get(node.name as string)!;
          const isDeclId =
            (parent?.type === "VariableDeclarator" && parentKey === "id") ||
            (parent?.type === "FunctionDeclaration" && parentKey === "id");
          const isPropName =
            (parent?.type === "MemberExpression" && parentKey === "property" && !parent.computed) ||
            (parent?.type === "Property" && parentKey === "key" && !parent.computed && !parent.shorthand);
          if (!isDeclId && !isPropName && !(parent?.type === "CallExpression" && parentKey === "callee")) {
            escapedClasses.add(className);
          }
        } else if (
          node.type === "CallExpression" &&
          (node.callee as AnyNode).type === "Identifier" &&
          instanceGetters.has((node.callee as AnyNode).name as string)
        ) {
          const className = instanceGetters.get((node.callee as AnyNode).name as string)!;
          if (
            parent?.type === "MemberExpression" &&
            parentKey === "object" &&
            !parent.computed &&
            (parent.property as AnyNode).type === "Identifier"
          ) {
            addClassExternal(className, (parent.property as AnyNode).name as string);
          } else {
            escapedClasses.add(className);
          }
        }
      });
    }
  }

  // Propagate subclass escapes and subclass-touched members back to unexported local base classes.
  for (const [baseName, subs] of subclassesOf) {
    for (const subName of subs) {
      if (escapedClasses.has(subName) || exported.has(subName)) {
        escapedClasses.add(baseName);
        continue;
      }
      for (const prop of classExternalProps.get(subName) ?? []) {
        addClassExternal(baseName, prop);
      }
      const subNode = classByName.get(subName);
      if (subNode) {
        walkAll(subNode.body as AnyNode, (n) => {
          if (
            (n.type === "MethodDefinition" || n.type === "PropertyDefinition") &&
            !n.computed &&
            (n.key as AnyNode)?.type === "Identifier"
          ) {
            addClassExternal(baseName, (n.key as AnyNode).name as string);
          } else if (
            n.type === "MemberExpression" &&
            !n.computed &&
            ((n.object as AnyNode).type === "ThisExpression" || (n.object as AnyNode).type === "Super") &&
            (n.property as AnyNode).type === "Identifier"
          ) {
            addClassExternal(baseName, (n.property as AnyNode).name as string);
          }
        });
      }
    }
  }

  const edits: { start: number; end: number; replacement: string }[] = [];
  const mangledClasses: string[] = [];
  let totalMembers = 0;

  for (const { name, node } of classes) {
    const declared = declaredPrivate.get(name);
    let isConfined =
      !exported.has(name) &&
      !escapedClasses.has(name) &&
      !node.superClass &&
      (!extended.has(name) || subclassesOf.has(name));
    if (!isConfined && !declared) {
      continue;
    }
    const externalProps = classExternalProps.get(name) ?? new Set<string>();
    const body = node.body as AnyNode;
    const members = body.body as AnyNode[];
    const declaredMethods = new Map<string, AnyNode[]>();
    const declaredFields = new Map<string, AnyNode>();
    const assignedFields = new Set<string>();
    const existingPrivate = new Set<string>();
    const thisRefs = new Map<string, AnyNode[]>();
    const reboundProps = new Set<string>();
    const foreignProps = new Set<string>();
    let unsafe = false;

    for (const member of members) {
      const key = member.key as AnyNode | undefined;
      if (key?.type === "PrivateIdentifier") {
        existingPrivate.add(key.name as string);
        continue;
      }
      if (member.static || member.computed || !key || key.type !== "Identifier") {
        continue;
      }
      const propName = key.name as string;
      if (member.type === "MethodDefinition" && propName !== "constructor") {
        const list = declaredMethods.get(propName) ?? [];
        list.push(key);
        declaredMethods.set(propName, list);
      } else if (member.type === "PropertyDefinition") {
        declaredFields.set(propName, key);
      }
    }

    // Walk inside class members tracking whether `this` is rebound by a nested regular function, class, or static block.
    function scanClassBody(current: AnyNode, rebound: boolean, parent?: AnyNode, parentKey?: string): void {
      if (current.type === "Identifier" && current.name === "eval") {
        unsafe = true;
        return;
      }
      if (current.type === "WithStatement") {
        unsafe = true;
        return;
      }
      if (current.type === "PrivateIdentifier") {
        existingPrivate.add(current.name as string);
      }
      if (
        !rebound &&
        current.type === "ThisExpression" &&
        !(parent?.type === "MemberExpression" && parentKey === "object" && !parent.computed)
      ) {
        if (
          parent?.type === "VariableDeclarator" &&
          parentKey === "init" &&
          (parent.id as AnyNode).type === "ObjectPattern" &&
          ((parent.id as AnyNode).properties as AnyNode[]).every(
            (p) => p.type === "Property" && !p.computed && (p.key as AnyNode).type === "Identifier",
          )
        ) {
          for (const p of (parent.id as AnyNode).properties as AnyNode[]) {
            reboundProps.add((p.key as AnyNode).name as string);
          }
        } else {
          // `keyof` leaves out what TypeScript declares private, so a computed key names no such member either.
          isConfined = false;
        }
      }
      if (current.type === "ObjectPattern") {
        for (const p of current.properties as AnyNode[]) {
          if (p.type === "Property" && (p.key as AnyNode).type === "Identifier") {
            foreignProps.add((p.key as AnyNode).name as string);
          }
        }
      }
      if (
        current.type === "MemberExpression" &&
        !current.computed &&
        (current.object as AnyNode).type !== "ThisExpression" &&
        (current.property as AnyNode).type === "Identifier"
      ) {
        foreignProps.add((current.property as AnyNode).name as string);
      }
      if (
        current.type === "MemberExpression" &&
        !current.computed &&
        (current.object as AnyNode).type === "ThisExpression" &&
        (current.property as AnyNode).type === "Identifier"
      ) {
        const prop = current.property as AnyNode;
        const propName = prop.name as string;
        if (rebound || (parent?.type === "UnaryExpression" && parent.operator === "delete")) {
          reboundProps.add(propName);
        } else {
          const list = thisRefs.get(propName) ?? [];
          list.push(prop);
          thisRefs.set(propName, list);
          if (parent?.type === "AssignmentExpression" && parentKey === "left") {
            assignedFields.add(propName);
          }
        }
      }
      const nextRebound =
        rebound ||
        current.type === "FunctionDeclaration" ||
        current.type === "ClassDeclaration" ||
        current.type === "ClassExpression" ||
        (current.type === "FunctionExpression" && parent?.type !== "MethodDefinition");
      for (const [key, value] of Object.entries(current)) {
        if (key === "type" || key === "start" || key === "end") {
          continue;
        }
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item && typeof item === "object" && typeof (item as AnyNode).type === "string") {
            scanClassBody(item as AnyNode, nextRebound, current, key);
          }
        }
      }
    }

    for (const member of members) {
      scanClassBody(member, Boolean(member.static || member.type === "StaticBlock"));
    }
    if (unsafe) {
      continue;
    }

    const candidates = new Set<string>([...declaredMethods.keys(), ...declaredFields.keys(), ...assignedFields]);
    const privateNames: string[] = [];
    for (const propName of candidates) {
      if (propName.length <= 2 || existingPrivate.has(propName) || reboundProps.has(propName)) {
        continue;
      }
      const isDeclaredPrivate = declared?.has(propName) && !foreignProps.has(propName) && !quotedProps.has(propName);
      const isInternal =
        isConfined && !RESERVED_MEMBERS.has(propName) && !externalProps.has(propName) && !stringProps.has(propName);
      if (isDeclaredPrivate || isInternal) {
        privateNames.push(propName);
      }
    }

    if (privateNames.length < 2) {
      continue;
    }

    const undeclaredFields: string[] = [];
    for (const propName of privateNames) {
      const methodKeys = declaredMethods.get(propName);
      if (methodKeys) {
        for (const key of methodKeys) {
          edits.push({ start: key.start, end: key.end, replacement: `#${propName}` });
        }
      }
      const fieldKey = declaredFields.get(propName);
      if (fieldKey) {
        edits.push({ start: fieldKey.start, end: fieldKey.end, replacement: `#${propName}` });
      } else if (!methodKeys) {
        undeclaredFields.push(`#${propName};`);
      }
      for (const ref of thisRefs.get(propName) ?? []) {
        edits.push({ start: ref.start, end: ref.end, replacement: `#${propName}` });
      }
    }

    if (undeclaredFields.length) {
      edits.push({ start: body.start + 1, end: body.start + 1, replacement: `\n${undeclaredFields.join("")}\n` });
    }
    mangledClasses.push(name);
    totalMembers += privateNames.length;
  }

  if (!edits.length) {
    return undefined;
  }

  edits.sort((a, b) => a.start - b.start);
  let output = "";
  let offset = 0;
  for (const { start, end, replacement } of edits) {
    output += code.slice(offset, start) + replacement;
    offset = end;
  }
  output += code.slice(offset);
  return { code: output, names: mangledClasses, records: totalMembers };
}
