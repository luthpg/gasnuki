import * as path from 'node:path';
import {
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type Symbol as MorphSymbol,
  Node,
  SyntaxKind,
  type Type,
  TypeFlags,
  ts,
} from 'ts-morph';

export type DiagnosticSeverity = 'off' | 'warn' | 'error';

export type DiagnosticRuleId =
  | 'gas-native-object'
  | 'unserialized-type'
  | 'lossy-json-type'
  | 'unsupported-async-function'
  | 'invalid-form-parameter'
  | 'implicit-any-boundary';

export type DiagnosticSerializerKind = 'plain' | 'tagged' | 'custom';

export interface DiagnosticsConfig {
  level?: DiagnosticSeverity;
  serializer?: DiagnosticSerializerKind;
  rules?: Partial<Record<DiagnosticRuleId, DiagnosticSeverity>>;
}

export type DiagnosticsOption =
  boolean | DiagnosticSeverity | DiagnosticsConfig;

export interface RpcDiagnostic {
  ruleId: DiagnosticRuleId;
  severity: 'warn' | 'error';
  functionName: string;
  filePath: string;
  line: number;
  column: number;
  target: 'parameter' | 'return';
  valuePath: string;
  typeName: string;
  message: string;
}

export type ValidationErrorKind = 'check' | 'diagnostics' | 'both';

export class GasnukiValidationError extends Error {
  readonly kind: ValidationErrorKind;

  constructor(message: string, kind: ValidationErrorKind) {
    super(message);
    this.name = 'GasnukiValidationError';
    this.kind = kind;
  }
}

export interface PublicFunctionInfo {
  name: string;
  node: FunctionDeclaration | ArrowFunction | FunctionExpression;
  declarationNode: Node;
}

export interface ResolvedDiagnosticsConfig {
  serializer: DiagnosticSerializerKind;
  rules: Record<DiagnosticRuleId, DiagnosticSeverity>;
}

const ALL_RULE_IDS: readonly DiagnosticRuleId[] = [
  'gas-native-object',
  'unserialized-type',
  'lossy-json-type',
  'unsupported-async-function',
  'invalid-form-parameter',
  'implicit-any-boundary',
];

const MAX_TRAVERSAL_DEPTH = 24;

const GAS_PRIMITIVE_ALIASES = new Set([
  'GoogleAppsScript.Integer',
  'GoogleAppsScript.Byte',
  'GoogleAppsScript.Char',
]);

const BUILTIN_TYPED_ARRAY_NAMES = new Set([
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'DataView',
]);

const NON_FORM_DOM_TYPE_NAMES = new Set([
  'Node',
  'Element',
  'HTMLElement',
  'Document',
  'Window',
  'Event',
  'File',
  'Blob',
  'FileList',
  'FormData',
]);

const PLAIN_JSON_LOSSY_TYPES = new Set([
  'Map',
  'ReadonlyMap',
  'Set',
  'ReadonlySet',
  'WeakMap',
  'WeakSet',
  'RegExp',
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'URIError',
  'EvalError',
  'Promise',
  'PromiseLike',
]);

const TAGGED_JSON_UNSUPPORTED_TYPES = new Set([
  'WeakMap',
  'WeakSet',
  'Promise',
  'PromiseLike',
]);

export const resolveDiagnosticsConfig = (
  diagnostics?: DiagnosticsOption,
  strict = false,
): ResolvedDiagnosticsConfig => {
  let baseLevel: DiagnosticSeverity = 'warn';
  let serializer: DiagnosticSerializerKind = 'plain';
  let ruleOverrides: Partial<Record<DiagnosticRuleId, DiagnosticSeverity>> = {};

  if (diagnostics === false || diagnostics === 'off') {
    baseLevel = 'off';
  } else if (diagnostics === 'warn' || diagnostics === 'error') {
    baseLevel = diagnostics;
  } else if (typeof diagnostics === 'object' && diagnostics !== null) {
    baseLevel = diagnostics.level ?? 'warn';
    serializer = diagnostics.serializer ?? 'plain';
    ruleOverrides = diagnostics.rules ?? {};
  }

  const elevate = (severity: DiagnosticSeverity): DiagnosticSeverity => {
    if (strict && severity === 'warn') {
      return 'error';
    }
    return severity;
  };

  const rules = {} as Record<DiagnosticRuleId, DiagnosticSeverity>;
  for (const ruleId of ALL_RULE_IDS) {
    const defaultForRule: DiagnosticSeverity =
      ruleId === 'implicit-any-boundary' ? 'off' : baseLevel;
    const configured =
      ruleOverrides[ruleId] !== undefined
        ? ruleOverrides[ruleId]
        : defaultForRule;
    rules[ruleId] =
      ruleId === 'unsupported-async-function'
        ? configured
        : elevate(configured);
  }

  return { serializer, rules };
};

const isGasBaseDateQualifiedName = (node: ts.QualifiedName): boolean => {
  if (
    !ts.isIdentifier(node.right) ||
    node.right.text !== 'Date' ||
    !ts.isQualifiedName(node.left)
  ) {
    return false;
  }
  return (
    ts.isIdentifier(node.left.left) &&
    node.left.left.text === 'GoogleAppsScript' &&
    ts.isIdentifier(node.left.right) &&
    node.left.right.text === 'Base'
  );
};

const isGasBaseDatePropertyAccess = (
  node: ts.PropertyAccessExpression,
): boolean => {
  if (
    !ts.isIdentifier(node.name) ||
    node.name.text !== 'Date' ||
    !ts.isPropertyAccessExpression(node.expression)
  ) {
    return false;
  }
  return (
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'GoogleAppsScript' &&
    ts.isIdentifier(node.expression.name) &&
    node.expression.name.text === 'Base'
  );
};

const DECLARATION_START_TOKENS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.ExportKeyword,
  ts.SyntaxKind.DeclareKeyword,
  ts.SyntaxKind.InterfaceKeyword,
  ts.SyntaxKind.TypeKeyword,
  ts.SyntaxKind.ClassKeyword,
  ts.SyntaxKind.EnumKeyword,
  ts.SyntaxKind.ConstKeyword,
  ts.SyntaxKind.LetKeyword,
  ts.SyntaxKind.VarKeyword,
  ts.SyntaxKind.FunctionKeyword,
  ts.SyntaxKind.NamespaceKeyword,
  ts.SyntaxKind.ModuleKeyword,
  ts.SyntaxKind.AbstractKeyword,
]);

const startsWithDeclarationKeyword = (text: string): boolean => {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    text,
  );
  return DECLARATION_START_TOKENS.has(scanner.scan());
};

export const normalizeGasDateTypeText = (text: string): string => {
  if (!text.includes('GoogleAppsScript')) {
    return text;
  }

  const looksLikeDeclaration = startsWithDeclarationKeyword(text);
  const prefix = looksLikeDeclaration ? '' : 'type __GasnukiNorm__ = ';
  const suffix = looksLikeDeclaration ? '' : ';';
  const sourceText = `${prefix}${text}${suffix}`;
  const sf = ts.createSourceFile(
    '__gasnuki_norm.ts',
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  const replacements: Array<{ start: number; end: number }> = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isQualifiedName(node) &&
      !ts.isQualifiedName(node.parent) &&
      !ts.isImportTypeNode(node.parent) &&
      isGasBaseDateQualifiedName(node)
    ) {
      replacements.push({
        start: node.getStart(sf) - prefix.length,
        end: node.getEnd() - prefix.length,
      });
      return;
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isExpressionWithTypeArguments(node.parent) &&
      isGasBaseDatePropertyAccess(node)
    ) {
      replacements.push({
        start: node.getStart(sf) - prefix.length,
        end: node.getEnd() - prefix.length,
      });
      return;
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);

  if (replacements.length === 0) {
    return text;
  }

  replacements.sort((a, b) => a.start - b.start);
  let result = '';
  let lastIndex = 0;
  for (const rep of replacements) {
    if (rep.start < lastIndex || rep.start < 0 || rep.end > text.length) {
      continue;
    }
    result += `${text.slice(lastIndex, rep.start)}Date`;
    lastIndex = rep.end;
  }
  result += text.slice(lastIndex);
  return result;
};

const getQualifiedNamespaceChain = (symbol: MorphSymbol): string => {
  const fqn = symbol.getFullyQualifiedName();
  if (fqn && fqn !== '__type') {
    return fqn;
  }
  const decl = symbol.getDeclarations()[0];
  if (!decl) {
    return symbol.getName();
  }
  const parts: string[] = [symbol.getName()];
  let current: Node | undefined = decl.getParent();
  while (current) {
    if (Node.isModuleDeclaration(current)) {
      parts.unshift(current.getName());
    }
    current = current.getParent();
  }
  return parts.join('.');
};

const isGoogleAppsScriptQualifiedName = (fqn: string): boolean =>
  fqn === 'GoogleAppsScript' || fqn.startsWith('GoogleAppsScript.');

const isBuiltinGlobalSymbol = (
  symbol: MorphSymbol,
  compilerProgram?: ts.Program,
): boolean => {
  const name = symbol.getName();
  if (!name || symbol.getFullyQualifiedName() !== name) {
    return false;
  }
  const decls = symbol.getDeclarations();
  if (decls.length === 0) {
    return false;
  }
  return decls.some((decl) => {
    const sf = decl.getSourceFile();
    if (!sf.isDeclarationFile()) {
      return false;
    }
    const fp = sf.getFilePath().replace(/\\/g, '/');
    return (
      Boolean(compilerProgram?.isSourceFileDefaultLibrary(sf.compilerNode)) ||
      sf.isFromExternalLibrary() ||
      /\/typescript\/lib\/lib\.[^/]+\.d\.ts$/i.test(fp) ||
      /\/@types\/(?:node|web)\//i.test(fp)
    );
  });
};

const isGasDateType = (type: Type, symbol?: MorphSymbol): boolean => {
  const targetSymbol = symbol ?? type.getSymbol();
  if (!targetSymbol) {
    return false;
  }
  const fqn = getQualifiedNamespaceChain(targetSymbol);
  return fqn === 'GoogleAppsScript.Base.Date';
};

const isStandardDateType = (
  type: Type,
  compilerProgram?: ts.Program,
): boolean => {
  const sym = type.getSymbol();
  if (!sym) {
    return false;
  }
  if (sym.getName() !== 'Date') {
    return false;
  }
  return isBuiltinGlobalSymbol(sym, compilerProgram);
};

const isGasSchemaDto = (
  fqn: string,
  type: Type,
  symbol: MorphSymbol,
): boolean => {
  if (!fqn.includes('.Schema.')) {
    return false;
  }
  const isEnum = symbol
    .getDeclarations()
    .some((d) => d.getKind() === SyntaxKind.EnumDeclaration);
  if (isEnum) {
    return false;
  }
  return !hasCallableMethodProperty(type);
};

const hasCallableMethodProperty = (type: Type): boolean => {
  for (const prop of type.getProperties()) {
    const decls = prop.getDeclarations();
    if (
      decls.some(
        (d) =>
          d.getKind() === SyntaxKind.MethodSignature ||
          d.getKind() === SyntaxKind.MethodDeclaration,
      )
    ) {
      return true;
    }
    const propType = decls[0]?.getType();
    if (propType && propType.getCallSignatures().length > 0) {
      return true;
    }
  }
  return false;
};

const isPrimitiveType = (type: Type): boolean => {
  const flags = type.getFlags();
  return Boolean(
    flags &
      (TypeFlags.StringLike |
        TypeFlags.NumberLike |
        TypeFlags.BooleanLike |
        TypeFlags.Null |
        TypeFlags.Undefined |
        TypeFlags.Void |
        TypeFlags.Never),
  );
};

const isBrandedPrimitiveIntersection = (type: Type): boolean => {
  if (!type.isIntersection()) {
    return false;
  }
  const members = type.getIntersectionTypes();
  return members.some((m) => {
    const flags = m.getFlags();
    return Boolean(
      flags &
        (TypeFlags.StringLike | TypeFlags.NumberLike | TypeFlags.BooleanLike),
    );
  });
};

const getJsonStringInnerType = (type: Type): Type | undefined => {
  const aliasSymbol = type.getAliasSymbol();
  if (aliasSymbol?.getName() === 'JsonString') {
    return type.getAliasTypeArguments()[0];
  }
  if (aliasSymbol) {
    const aliasArgs = type.getAliasTypeArguments();
    if (aliasArgs.length === 0) {
      const aliasDecl = aliasSymbol
        .getDeclarations()
        .find((d) => Node.isTypeAliasDeclaration(d));
      if (aliasDecl && Node.isTypeAliasDeclaration(aliasDecl)) {
        const typeNode = aliasDecl.getTypeNode();
        if (
          typeNode &&
          Node.isTypeReference(typeNode) &&
          typeNode.getTypeName().getText() === 'JsonString'
        ) {
          const typeArgNodes = typeNode.getTypeArguments();
          if (typeArgNodes.length > 0) {
            return typeArgNodes[0].getType();
          }
        }
      }
    }
  }
  // Handle expanded intersection form: string & { [__brand]: T }
  // Only when symbol name explicitly indicates JsonString (never for UserId/DateString brands).
  if (type.getText().startsWith('JsonString<') && type.isIntersection()) {
    for (const member of type.getIntersectionTypes()) {
      if (!member.isObject()) {
        continue;
      }
      for (const prop of member.getProperties()) {
        const propName = prop.getName();
        if (propName.includes('__brand')) {
          const decl = prop.getDeclarations()[0];
          if (decl) {
            return decl.getType();
          }
        }
      }
    }
  }
  return undefined;
};

const getPromiseInnerSymbolName = (
  type: Type,
  compilerProgram?: ts.Program,
): boolean => {
  const sym = type.getSymbol();
  if (!sym) {
    return false;
  }
  const name = sym.getName();
  return (
    (name === 'Promise' || name === 'PromiseLike') &&
    isBuiltinGlobalSymbol(sym, compilerProgram)
  );
};

const unwrapPromiseReturnType = (
  type: Type,
  compilerProgram?: ts.Program,
): Type | undefined => {
  let current = type;
  let unwrapped = false;
  const seen = new Set<ts.Type>();
  while (getPromiseInnerSymbolName(current, compilerProgram)) {
    if (seen.has(current.compilerType)) {
      return undefined;
    }
    seen.add(current.compilerType);
    const typeArgs = current.getTypeArguments();
    if (typeArgs.length === 0) {
      return undefined;
    }
    current = typeArgs[0];
    unwrapped = true;
  }
  return unwrapped ? current : undefined;
};

const isHtmlFormElementType = (
  type: Type,
  compilerProgram?: ts.Program,
): boolean => {
  const sym = type.getSymbol();
  if (!sym) {
    return false;
  }
  return (
    sym.getName() === 'HTMLFormElement' &&
    isBuiltinGlobalSymbol(sym, compilerProgram)
  );
};

const isSymbolOrInternalProperty = (prop: MorphSymbol): boolean => {
  const name = prop.getName();
  if (name.startsWith('__@')) {
    return true;
  }
  const decls = prop.getDeclarations();
  if (decls.length === 0) {
    return name.startsWith('__');
  }
  return decls.every((decl) => {
    if (
      Node.isPropertySignature(decl) ||
      Node.isPropertyDeclaration(decl) ||
      Node.isPropertyAssignment(decl) ||
      Node.isMethodSignature(decl) ||
      Node.isMethodDeclaration(decl)
    ) {
      const nameNode = decl.getNameNode();
      if (Node.isComputedPropertyName(nameNode)) {
        const expr = nameNode.getExpression();
        return Boolean(expr.getType().getFlags() & TypeFlags.ESSymbolLike);
      }
    }
    return false;
  });
};

const getToJsonReturnType = (
  type: Type,
  contextNode: Node,
): Type | undefined => {
  const toJsonProp = type.getProperty('toJSON');
  if (!toJsonProp) {
    return undefined;
  }
  let toJsonType: Type | undefined;
  try {
    toJsonType = toJsonProp.getTypeAtLocation(contextNode);
  } catch {
    toJsonType = toJsonProp.getDeclarations()[0]?.getType();
  }
  const sig = toJsonType?.getCallSignatures()[0];
  return sig?.getReturnType();
};

const getNodeLocation = (
  node: Node,
): { filePath: string; line: number; column: number } => {
  const sf = node.getSourceFile();
  const { line, column } = sf.getLineAndColumnAtPos(node.getStart());
  return {
    filePath: sf.getFilePath(),
    line,
    column,
  };
};

const getRelativeDisplayPath = (
  filePath: string,
  projectPath: string,
): string => {
  const normalizedFile = filePath.replace(/\\/g, '/');
  const normalizedProject = projectPath.replace(/\\/g, '/');
  const rel = path.posix
    .relative(normalizedProject, normalizedFile)
    .replace(/\\/g, '/');
  if (rel && !rel.startsWith('..')) {
    return rel;
  }
  return normalizedFile;
};

export const formatRpcDiagnostic = (
  diagnostic: RpcDiagnostic,
  projectPath: string,
): string => {
  const displayPath = getRelativeDisplayPath(diagnostic.filePath, projectPath);
  const pathPart = diagnostic.valuePath ? ` at '${diagnostic.valuePath}'` : '';
  return `[gasnuki] ${displayPath}:${diagnostic.line}:${diagnostic.column} [${diagnostic.ruleId}] ${diagnostic.functionName} (${diagnostic.target}${pathPart}): ${diagnostic.message}`;
};

export const analyzeRpcBoundaries = (
  functions: readonly PublicFunctionInfo[],
  options: {
    projectPath: string;
    diagnostics?: DiagnosticsOption;
    strict?: boolean;
  },
): RpcDiagnostic[] => {
  const config = resolveDiagnosticsConfig(options.diagnostics, options.strict);
  const hasAnyEnabledRule = ALL_RULE_IDS.some(
    (id) => config.rules[id] !== 'off',
  );
  if (!hasAnyEnabledRule || functions.length === 0) {
    return [];
  }

  const compilerProgram = functions[0].node
    .getProject()
    .getProgram().compilerObject;
  const results: RpcDiagnostic[] = [];
  const emittedKeys = new Set<string>();

  const pushDiagnostic = (
    ruleId: DiagnosticRuleId,
    fnInfo: PublicFunctionInfo,
    target: 'parameter' | 'return',
    valuePath: string,
    typeName: string,
    message: string,
    locationNode?: Node,
  ): void => {
    const severity = config.rules[ruleId];
    if (severity === 'off') {
      return;
    }
    const loc = getNodeLocation(locationNode ?? fnInfo.declarationNode);
    const dedupeKey = `${ruleId}\0${fnInfo.name}\0${target}\0${valuePath}\0${typeName}`;
    if (emittedKeys.has(dedupeKey)) {
      return;
    }
    emittedKeys.add(dedupeKey);
    results.push({
      ruleId,
      severity,
      functionName: fnInfo.name,
      filePath: loc.filePath,
      line: loc.line,
      column: loc.column,
      target,
      valuePath,
      typeName,
      message,
    });
  };

  const inspectType = (
    rawType: Type,
    fnInfo: PublicFunctionInfo,
    target: 'parameter' | 'return',
    valuePath: string,
    contextNode: Node,
    insideJsonString: boolean,
    isTopLevelSoleParam: boolean,
    activeStacks: Map<boolean, Set<ts.Type>>,
    depth: number,
  ): void => {
    if (depth > MAX_TRAVERSAL_DEPTH) {
      return;
    }

    const flags = rawType.getFlags();

    if (flags & TypeFlags.Any) {
      pushDiagnostic(
        'implicit-any-boundary',
        fnInfo,
        target,
        valuePath,
        'any',
        "Type contains 'any'. Add explicit types to prevent unserialized Date or host object leaks (e.g. from Range.getValues()).",
        contextNode,
      );
      return;
    }

    const checkGasEnum = (candidate: Type): string | null => {
      const candidateSymbol = candidate.getSymbol();
      if (candidateSymbol) {
        const decls = candidateSymbol.getDeclarations();
        if (decls.some((d) => d.getKind() === SyntaxKind.EnumDeclaration)) {
          const enumFqn = getQualifiedNamespaceChain(candidateSymbol);
          if (isGoogleAppsScriptQualifiedName(enumFqn)) {
            return enumFqn;
          }
        }
        for (const decl of decls) {
          if (decl.getKind() === SyntaxKind.EnumMember) {
            const parentSymbol = decl.getParent()?.getSymbol();
            if (parentSymbol) {
              const enumFqn = getQualifiedNamespaceChain(parentSymbol);
              if (isGoogleAppsScriptQualifiedName(enumFqn)) {
                return enumFqn;
              }
            }
          }
        }
      }
      if (candidate.isUnion()) {
        for (const member of candidate.getUnionTypes()) {
          const memberEnumFqn = checkGasEnum(member);
          if (memberEnumFqn) {
            return memberEnumFqn;
          }
        }
      }
      return null;
    };

    const gasEnumFqn = checkGasEnum(rawType);
    if (gasEnumFqn) {
      pushDiagnostic(
        'gas-native-object',
        fnInfo,
        target,
        valuePath,
        gasEnumFqn,
        `Apps Script host object '${gasEnumFqn}' cannot be transferred over google.script.run (even via JSON.stringify). Extract plain data (e.g. getValues(), getName()) before returning or serializing.`,
        contextNode,
      );
      return;
    }

    if (isPrimitiveType(rawType)) {
      return;
    }

    if (flags & TypeFlags.BigIntLike) {
      if (!insideJsonString) {
        pushDiagnostic(
          'unserialized-type',
          fnInfo,
          target,
          valuePath,
          'bigint',
          "Raw 'bigint' is not supported by google.script.run. Wrap the value with taggedSerializer.serialize() from '@ciderjs/gasnuki/json' or convert it to string.",
          contextNode,
        );
      } else if (config.serializer === 'plain') {
        pushDiagnostic(
          'lossy-json-type',
          fnInfo,
          target,
          valuePath,
          'bigint',
          "Plain JSON.stringify() throws on 'bigint'. Use taggedSerializer or createSerializer() (and set diagnostics: { serializer: 'tagged' | 'custom' }).",
          contextNode,
        );
      }
      return;
    }

    if (flags & TypeFlags.ESSymbolLike) {
      if (!insideJsonString) {
        pushDiagnostic(
          'unserialized-type',
          fnInfo,
          target,
          valuePath,
          'symbol',
          "Raw 'symbol' cannot be transferred over google.script.run.",
          contextNode,
        );
      } else if (config.serializer !== 'custom') {
        pushDiagnostic(
          'lossy-json-type',
          fnInfo,
          target,
          valuePath,
          'symbol',
          "'symbol' is omitted during JSON serialization.",
          contextNode,
        );
      }
      return;
    }

    // Check JsonString<T> wrapper before intersection/primitive checks
    const jsonInnerType = getJsonStringInnerType(rawType);
    if (jsonInnerType) {
      inspectType(
        jsonInnerType,
        fnInfo,
        target,
        valuePath,
        contextNode,
        true,
        false,
        activeStacks,
        depth + 1,
      );
      return;
    }

    // Non-JsonString branded primitives (e.g. UserId, DateString, Zod .brand())
    if (isBrandedPrimitiveIntersection(rawType)) {
      return;
    }

    const compilerType = rawType.compilerType;
    let modeStack = activeStacks.get(insideJsonString);
    if (!modeStack) {
      modeStack = new Set<ts.Type>();
      activeStacks.set(insideJsonString, modeStack);
    }
    if (modeStack.has(compilerType)) {
      return;
    }
    modeStack.add(compilerType);

    try {
      // Type parameters: inspect constraint when present (cycle-guarded by modeStack)
      if (rawType.isTypeParameter()) {
        const constraint = rawType.getConstraint();
        if (constraint) {
          inspectType(
            constraint,
            fnInfo,
            target,
            valuePath,
            contextNode,
            insideJsonString,
            isTopLevelSoleParam,
            activeStacks,
            depth + 1,
          );
        }
        return;
      }

      // Unions and intersections
      if (rawType.isUnion()) {
        for (const member of rawType.getUnionTypes()) {
          inspectType(
            member,
            fnInfo,
            target,
            valuePath,
            contextNode,
            insideJsonString,
            isTopLevelSoleParam,
            activeStacks,
            depth + 1,
          );
        }
        return;
      }

      if (rawType.isIntersection()) {
        for (const member of rawType.getIntersectionTypes()) {
          inspectType(
            member,
            fnInfo,
            target,
            valuePath,
            contextNode,
            insideJsonString,
            false,
            activeStacks,
            depth + 1,
          );
        }
        return;
      }

      // Check HTMLFormElement rules
      if (isHtmlFormElementType(rawType, compilerProgram)) {
        if (target === 'return') {
          pushDiagnostic(
            'invalid-form-parameter',
            fnInfo,
            target,
            valuePath,
            'HTMLFormElement',
            "'HTMLFormElement' cannot be returned from a server function.",
            contextNode,
          );
        } else if (!isTopLevelSoleParam) {
          pushDiagnostic(
            'invalid-form-parameter',
            fnInfo,
            target,
            valuePath,
            'HTMLFormElement',
            "'HTMLFormElement' must be passed as the sole top-level parameter of a server function.",
            contextNode,
          );
        }
        return;
      }

      // Arrays & Tuples
      if (rawType.isArray()) {
        const elemType = rawType.getArrayElementType();
        if (elemType) {
          inspectType(
            elemType,
            fnInfo,
            target,
            `${valuePath}[]`,
            contextNode,
            insideJsonString,
            false,
            activeStacks,
            depth + 1,
          );
        }
        return;
      }

      if (rawType.isTuple()) {
        const elements = rawType.getTupleElements();
        for (let i = 0; i < elements.length; i++) {
          inspectType(
            elements[i],
            fnInfo,
            target,
            `${valuePath}[${i}]`,
            contextNode,
            insideJsonString,
            false,
            activeStacks,
            depth + 1,
          );
        }
        return;
      }

      // Functions / callable types
      if (rawType.getCallSignatures().length > 0) {
        if (!insideJsonString) {
          pushDiagnostic(
            'unserialized-type',
            fnInfo,
            target,
            valuePath,
            'Function',
            'Functions cannot be transferred over google.script.run.',
            contextNode,
          );
        } else if (config.serializer !== 'custom') {
          pushDiagnostic(
            'lossy-json-type',
            fnInfo,
            target,
            valuePath,
            'Function',
            'Functions are omitted (or converted to null in arrays) during serialization.',
            contextNode,
          );
        }
        return;
      }

      const symbol = rawType.getSymbol();
      const symbolName = symbol?.getName() ?? '';
      const fqn = symbol ? getQualifiedNamespaceChain(symbol) : '';

      // Handle GoogleAppsScript.* types (including non-standard GoogleAppsScript.Base.Date)
      if (symbol && isGoogleAppsScriptQualifiedName(fqn)) {
        if (GAS_PRIMITIVE_ALIASES.has(fqn)) {
          return;
        }
        if (isGasDateType(rawType, symbol)) {
          if (!insideJsonString) {
            pushDiagnostic(
              'unserialized-type',
              fnInfo,
              target,
              valuePath,
              'GoogleAppsScript.Base.Date',
              "Raw 'Date' (GoogleAppsScript.Base.Date) causes google.script.run to fail or return null. Wrap it with serialize() / taggedSerializer.serialize() from '@ciderjs/gasnuki/json'.",
              contextNode,
            );
          }
          return;
        }
        if (!isGasSchemaDto(fqn, rawType, symbol)) {
          pushDiagnostic(
            'gas-native-object',
            fnInfo,
            target,
            valuePath,
            fqn,
            `Apps Script host object '${fqn}' cannot be transferred over google.script.run (even via JSON.stringify). Extract plain data (e.g. getValues(), getName()) before returning or serializing.`,
            contextNode,
          );
          return;
        }
      }

      // Standard Date
      if (isStandardDateType(rawType, compilerProgram)) {
        if (!insideJsonString) {
          pushDiagnostic(
            'unserialized-type',
            fnInfo,
            target,
            valuePath,
            'Date',
            "Raw 'Date' causes google.script.run to fail or return null. Wrap it with serialize() / taggedSerializer.serialize() from '@ciderjs/gasnuki/json'.",
            contextNode,
          );
        }
        return;
      }

      // Promise / PromiseLike nested in return/param (top-level return Promise is handled separately)
      if (getPromiseInnerSymbolName(rawType, compilerProgram)) {
        if (insideJsonString) {
          if (config.serializer !== 'custom') {
            pushDiagnostic(
              'lossy-json-type',
              fnInfo,
              target,
              valuePath,
              symbolName,
              `'${symbolName}' serializes as '{}' and cannot be restored from JSON.`,
              contextNode,
            );
          }
        } else {
          pushDiagnostic(
            'unserialized-type',
            fnInfo,
            target,
            valuePath,
            symbolName,
            `Raw '${symbolName}' cannot be transferred over google.script.run.`,
            contextNode,
          );
        }
        return;
      }

      // Built-in non-plain objects (Map, Set, RegExp, Error, TypedArray, URL, DOM nodes)
      if (
        symbol &&
        isBuiltinGlobalSymbol(symbol, compilerProgram) &&
        (PLAIN_JSON_LOSSY_TYPES.has(symbolName) ||
          BUILTIN_TYPED_ARRAY_NAMES.has(symbolName) ||
          symbolName === 'URL' ||
          NON_FORM_DOM_TYPE_NAMES.has(symbolName))
      ) {
        if (!insideJsonString) {
          const hint =
            symbolName === 'Map' ||
            symbolName === 'ReadonlyMap' ||
            symbolName === 'Set' ||
            symbolName === 'ReadonlySet' ||
            symbolName === 'RegExp' ||
            symbolName === 'Error'
              ? " Wrap it with taggedSerializer.serialize() from '@ciderjs/gasnuki/json' or convert to plain data."
              : ' Convert it to plain JSON-compatible data.';
          pushDiagnostic(
            'unserialized-type',
            fnInfo,
            target,
            valuePath,
            symbolName,
            `Raw '${symbolName}' is not allowed by google.script.run.${hint}`,
            contextNode,
          );
          return;
        }
        if (config.serializer === 'plain') {
          pushDiagnostic(
            'lossy-json-type',
            fnInfo,
            target,
            valuePath,
            symbolName,
            `Plain JSON.stringify() loses type/data for '${symbolName}'. Use taggedSerializer or createSerializer() (and set diagnostics: { serializer: 'tagged' | 'custom' }).`,
            contextNode,
          );
          return;
        }
        if (
          config.serializer === 'tagged' &&
          (TAGGED_JSON_UNSUPPORTED_TYPES.has(symbolName) ||
            BUILTIN_TYPED_ARRAY_NAMES.has(symbolName) ||
            symbolName === 'URL' ||
            NON_FORM_DOM_TYPE_NAMES.has(symbolName))
        ) {
          pushDiagnostic(
            'lossy-json-type',
            fnInfo,
            target,
            valuePath,
            symbolName,
            `taggedSerializer does not preserve '${symbolName}'. Convert it to plain data or use a custom serializer.`,
            contextNode,
          );
          return;
        }
        // Supported containers (Map/ReadonlyMap/Set/ReadonlySet): inspect element types recursively
        if (symbolName === 'Map' || symbolName === 'ReadonlyMap') {
          const typeArgs = rawType.getTypeArguments();
          if (typeArgs.length >= 1) {
            inspectType(
              typeArgs[0],
              fnInfo,
              target,
              `${valuePath}<key>`,
              contextNode,
              true,
              false,
              activeStacks,
              depth + 1,
            );
          }
          if (typeArgs.length >= 2) {
            inspectType(
              typeArgs[1],
              fnInfo,
              target,
              `${valuePath}<value>`,
              contextNode,
              true,
              false,
              activeStacks,
              depth + 1,
            );
          }
        } else if (symbolName === 'Set' || symbolName === 'ReadonlySet') {
          const typeArgs = rawType.getTypeArguments();
          if (typeArgs.length >= 1) {
            inspectType(
              typeArgs[0],
              fnInfo,
              target,
              `${valuePath}<item>`,
              contextNode,
              true,
              false,
              activeStacks,
              depth + 1,
            );
          }
        }
        return;
      }

      // Skip user-defined TS enums (string/number at runtime)
      if (
        symbol
          ?.getDeclarations()
          .some((d) => d.getKind() === SyntaxKind.EnumDeclaration)
      ) {
        return;
      }

      // Skip Record / object without properties
      if (!rawType.isObject()) {
        return;
      }

      // Honor custom toJSON(): R only when inside JsonString<T>
      if (insideJsonString) {
        const toJsonReturn = getToJsonReturnType(rawType, contextNode);
        if (toJsonReturn) {
          inspectType(
            toJsonReturn,
            fnInfo,
            target,
            `${valuePath}.toJSON()`,
            contextNode,
            true,
            false,
            activeStacks,
            depth + 1,
          );
          return;
        }
      }

      // Objects/classes with methods lose methods / fail RPC transfer
      if (hasCallableMethodProperty(rawType)) {
        const displayName =
          symbolName && symbolName !== '__type' ? symbolName : 'Object';
        if (!insideJsonString) {
          pushDiagnostic(
            'unserialized-type',
            fnInfo,
            target,
            valuePath,
            displayName,
            `Object/class '${displayName}' contains methods and cannot be faithfully transferred over google.script.run. Convert it to a plain data object or serialize it.`,
            contextNode,
          );
        } else if (config.serializer !== 'custom') {
          pushDiagnostic(
            'lossy-json-type',
            fnInfo,
            target,
            valuePath,
            displayName,
            `Object/class '${displayName}' contains methods that are lost during JSON serialization.`,
            contextNode,
          );
        }
        return;
      }

      // Inspect index signatures (e.g. Record<string, Date>)
      const stringIndexType = rawType.getStringIndexType();
      if (stringIndexType) {
        inspectType(
          stringIndexType,
          fnInfo,
          target,
          `${valuePath}[string]`,
          contextNode,
          insideJsonString,
          false,
          activeStacks,
          depth + 1,
        );
      }
      const numberIndexType = rawType.getNumberIndexType();
      if (numberIndexType) {
        inspectType(
          numberIndexType,
          fnInfo,
          target,
          `${valuePath}[number]`,
          contextNode,
          insideJsonString,
          false,
          activeStacks,
          depth + 1,
        );
      }

      // Inspect explicit properties
      for (const prop of rawType.getProperties()) {
        if (isSymbolOrInternalProperty(prop)) {
          continue;
        }
        const propName = prop.getName();
        let propType: Type | undefined;
        try {
          propType = prop.getTypeAtLocation(contextNode);
        } catch {
          propType = prop.getDeclarations()[0]?.getType();
        }
        if (!propType) {
          continue;
        }
        const nextPath = valuePath ? `${valuePath}.${propName}` : propName;
        inspectType(
          propType,
          fnInfo,
          target,
          nextPath,
          contextNode,
          insideJsonString,
          false,
          activeStacks,
          depth + 1,
        );
      }
    } finally {
      modeStack.delete(compilerType);
    }
  };

  for (const fnInfo of functions) {
    const fnNode = fnInfo.node;
    const params = fnNode.getParameters();
    const activeStacks = new Map<boolean, Set<ts.Type>>();

    // 1. Check parameters
    for (const param of params) {
      const paramName = param.getName();
      const paramType = param.getType();
      const isSoleParam = params.length === 1;
      inspectType(
        paramType,
        fnInfo,
        'parameter',
        paramName,
        param,
        false,
        isSoleParam,
        activeStacks,
        0,
      );
    }

    // 2. Check async / Promise return type
    const returnType = fnNode.getReturnType();
    const isAsync =
      'isAsync' in fnNode && typeof fnNode.isAsync === 'function'
        ? fnNode.isAsync()
        : false;
    const isPromiseReturn = getPromiseInnerSymbolName(
      returnType,
      compilerProgram,
    );
    let returnTypeToInspect: Type | undefined = returnType;
    if (isAsync || isPromiseReturn) {
      pushDiagnostic(
        'unsupported-async-function',
        fnInfo,
        'return',
        '',
        isAsync ? 'async function' : 'Promise',
        'Google Apps Script APIs are synchronous, so making a public server entry function async is usually unnecessary (GAS V8 resolves top-level Promises before invoking withSuccessHandler, so this stays a warning even in --strict mode).',
        fnInfo.declarationNode,
      );
      returnTypeToInspect = isPromiseReturn
        ? unwrapPromiseReturnType(returnType, compilerProgram)
        : undefined;
    }

    // 3. Check return type (including the resolved inner type of top-level async/Promise)
    if (returnTypeToInspect && !returnTypeToInspect.isVoid()) {
      inspectType(
        returnTypeToInspect,
        fnInfo,
        'return',
        '',
        fnInfo.declarationNode,
        false,
        false,
        activeStacks,
        0,
      );
    }
  }

  return results;
};
