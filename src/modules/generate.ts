import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { consola } from 'consola';
import {
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type InterfaceDeclaration,
  type Symbol as MorphSymbol,
  Node,
  Project,
  type SourceFile,
  SymbolFlags,
  SyntaxKind,
  type Type,
  type TypeAliasDeclaration,
  type TypeParameterDeclaration,
  ts,
  type VariableDeclaration,
} from 'ts-morph';
import type { GenerateOptions } from '..';
import * as clientsideTypes from './clientside.json';
import {
  analyzeRpcBoundaries,
  type DiagnosticsOption,
  formatRpcDiagnostic,
  GasnukiValidationError,
  normalizeGasDateTypeText,
  type PublicFunctionInfo,
  type RpcDiagnostic,
  resolveDiagnosticsConfig,
} from './diagnostics';

// Module-level cache to store hashes, dependency files, and last diagnostics
const generationCache = new Map<
  string,
  {
    hash: string;
    diagnosticsKey: string;
    strictRunTypes: boolean;
    diagnostics: RpcDiagnostic[];
    dependencyFiles: string[];
    tsConfigFiles: string[];
  }
>();

const emitDiagnostics = (
  diagnostics: readonly RpcDiagnostic[],
  projectPath: string,
): number => {
  let errorCount = 0;
  for (const diag of diagnostics) {
    const formatted = formatRpcDiagnostic(diag, projectPath);
    if (diag.severity === 'error') {
      errorCount++;
      consola.error(formatted);
    } else {
      consola.warn?.(formatted);
    }
  }
  return errorCount;
};

const isExistingFile = (filePath: string): boolean => {
  try {
    return (
      fs.existsSync(filePath) &&
      (typeof fs.statSync !== 'function' || fs.statSync(filePath).isFile())
    );
  } catch {
    return false;
  }
};

const resolveTsConfigExtends = (
  current: string,
  ext: string,
): string | undefined => {
  if (ext.startsWith('.') || path.isAbsolute(ext)) {
    const resolved = path.isAbsolute(ext)
      ? path.resolve(ext)
      : path.resolve(path.dirname(current), ext);
    const candidates = resolved.endsWith('.json')
      ? [resolved]
      : [`${resolved}.json`, resolved, path.join(resolved, 'tsconfig.json')];
    return candidates.find(isExistingFile);
  }

  // Package specifier (e.g. "@tsconfig/node22/tsconfig.json" or "my-config")
  try {
    const req = createRequire(current);
    const specifiers = ext.endsWith('.json')
      ? [ext]
      : [ext, `${ext}.json`, `${ext}/tsconfig.json`];
    for (const spec of specifiers) {
      try {
        const resolved = req.resolve(spec);
        if (isExistingFile(resolved)) {
          return resolved;
        }
      } catch {
        // Try next candidate specifier
      }
    }
  } catch {
    // Ignore unresolvable package specifiers
  }

  return undefined;
};

/**
 * Collects existing tsconfig files (and any `extends` chain including relative, absolute, and package specifiers)
 * along with their read contents to track for cache invalidation.
 */
const collectTsConfigChain = (
  tsConfigPath: string,
): { files: string[]; contents: Map<string, string> } => {
  const visited = new Set<string>();
  const contents = new Map<string, string>();
  const queue = [path.resolve(tsConfigPath)];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) {
      continue;
    }
    if (!isExistingFile(current)) {
      continue;
    }
    visited.add(current);

    try {
      const content = fs.readFileSync(current, 'utf-8');
      contents.set(current, content);
      const parsed = ts.parseConfigFileTextToJson(current, content);
      const extendsVal = parsed.config?.extends;
      const extendsList = Array.isArray(extendsVal)
        ? extendsVal
        : typeof extendsVal === 'string'
          ? [extendsVal]
          : [];
      for (const ext of extendsList) {
        if (typeof ext !== 'string' || ext.length === 0) {
          continue;
        }
        const resolvedExt = resolveTsConfigExtends(current, ext);
        if (resolvedExt) {
          queue.push(resolvedExt);
        }
      }
    } catch {
      // Ignore parse/read errors for tsconfig extends traversal
    }
  }

  return {
    files: [...visited].sort((a, b) => a.localeCompare(b)),
    contents,
  };
};

/**
 * Computes a hash of the source files' content and paths, plus any extra dependency files.
 */
const computeSourceHash = (
  sourceFiles: import('ts-morph').SourceFile[],
  extraFilePaths: readonly string[] = [],
  inMemoryContents?: ReadonlyMap<string, string>,
): string => {
  const hash = crypto.createHash('md5');
  // Sort files by path to ensure deterministic order
  const sortedFiles = [...sourceFiles].sort((a, b) =>
    a.getFilePath().localeCompare(b.getFilePath()),
  );

  for (const file of sortedFiles) {
    hash.update(file.getFilePath());
    hash.update('\0');
    hash.update(file.getFullText());
    hash.update('\0');
  }

  if (extraFilePaths.length > 0) {
    const uniqueExtra = [...new Set(extraFilePaths)].sort((a, b) =>
      a.localeCompare(b),
    );
    hash.update('__DEPS__\0');
    for (const filePath of uniqueExtra) {
      hash.update(filePath);
      hash.update('\0');
      const snapshotText = inMemoryContents?.get(filePath);
      if (snapshotText !== undefined) {
        hash.update(snapshotText);
      } else if (fs.existsSync(filePath)) {
        try {
          hash.update(fs.readFileSync(filePath, 'utf-8'));
        } catch {
          hash.update('__UNREADABLE__');
        }
      } else {
        hash.update('__MISSING__');
      }
      hash.update('\0');
    }
  }

  return hash.digest('hex');
};

const extractLocalImportName = (importSpecifier: string): string => {
  const asIndex = importSpecifier.lastIndexOf(' as ');
  return asIndex !== -1
    ? importSpecifier.slice(asIndex + 4).trim()
    : importSpecifier;
};

const getLeftmostEntityName = (name: ts.EntityName): string | null => {
  let current: ts.EntityName = name;
  while (ts.isQualifiedName(current)) {
    current = current.left;
  }
  return ts.isIdentifier(current) ? current.text : null;
};

const getLeftmostExpressionName = (expr: ts.Expression): string | null => {
  let current: ts.Expression = expr;
  while (ts.isPropertyAccessExpression(current)) {
    current = current.expression;
  }
  return ts.isIdentifier(current) ? current.text : null;
};

const getScopeTypeParameters = (
  node: ts.Node,
): readonly ts.TypeParameterDeclaration[] | undefined => {
  if (
    ts.isFunctionTypeNode(node) ||
    ts.isConstructorTypeNode(node) ||
    ts.isCallSignatureDeclaration(node) ||
    ts.isConstructSignatureDeclaration(node) ||
    ts.isMethodSignature(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node)
  ) {
    return node.typeParameters;
  }
  return undefined;
};

const collectDirectInferNames = (node: ts.Node, out: Set<string>): void => {
  if (ts.isInferTypeNode(node)) {
    out.add(node.typeParameter.name.text);
    if (node.typeParameter.constraint != null) {
      collectDirectInferNames(node.typeParameter.constraint, out);
    }
    return;
  }
  if (ts.isConditionalTypeNode(node)) {
    // `infer` inside a nested conditional type's `extendsType` is scoped to
    // that nested conditional's own `trueType`, not the enclosing one.
    collectDirectInferNames(node.checkType, out);
    collectDirectInferNames(node.trueType, out);
    collectDirectInferNames(node.falseType, out);
    return;
  }
  ts.forEachChild(node, (child) => collectDirectInferNames(child, out));
};

/**
 * Parses TypeScript code syntactically (without a type checker) and collects
 * free identifier names appearing in type, namespace, and value-query reference
 * positions (ignoring plain property names, parameter names, comments, string
 * literals, and lexically bound type parameters in type positions).
 */
const collectReferencedNamesFromCode = (
  code: string,
  initialBoundTypeParams: ReadonlySet<string> = new Set(),
): {
  typeNames: Set<string>;
  namespaceNames: Set<string>;
  valueNames: Set<string>;
} => {
  const typeNames = new Set<string>();
  const namespaceNames = new Set<string>();
  const valueNames = new Set<string>();
  const sf = ts.createSourceFile(
    '__gasnuki_ref_scan.ts',
    code,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  );

  const visit = (node: ts.Node, boundTypeParams: ReadonlySet<string>) => {
    if (ts.isMappedTypeNode(node)) {
      if (node.typeParameter.constraint != null) {
        visit(node.typeParameter.constraint, boundTypeParams);
      }
      const nextBound = new Set(boundTypeParams);
      nextBound.add(node.typeParameter.name.text);
      if (node.nameType != null) {
        visit(node.nameType, nextBound);
      }
      if (node.type != null) {
        visit(node.type, nextBound);
      }
      return;
    }

    if (ts.isConditionalTypeNode(node)) {
      visit(node.checkType, boundTypeParams);
      visit(node.extendsType, boundTypeParams);
      const inferredNames = new Set<string>();
      collectDirectInferNames(node.extendsType, inferredNames);
      const trueBound =
        inferredNames.size > 0
          ? new Set([...boundTypeParams, ...inferredNames])
          : boundTypeParams;
      visit(node.trueType, trueBound);
      visit(node.falseType, boundTypeParams);
      return;
    }

    const scopeTypeParams = getScopeTypeParameters(node);
    if (scopeTypeParams != null && scopeTypeParams.length > 0) {
      const nextBound = new Set(boundTypeParams);
      for (const tp of scopeTypeParams) {
        nextBound.add(tp.name.text);
      }
      ts.forEachChild(node, (child) => visit(child, nextBound));
      return;
    }

    if (ts.isTypeReferenceNode(node)) {
      const name = getLeftmostEntityName(node.typeName);
      if (name != null) {
        if (ts.isQualifiedName(node.typeName)) {
          namespaceNames.add(name);
        } else if (!boundTypeParams.has(name)) {
          typeNames.add(name);
        }
      }
    } else if (ts.isExpressionWithTypeArguments(node)) {
      const name = getLeftmostExpressionName(node.expression);
      if (name != null) {
        if (ts.isPropertyAccessExpression(node.expression)) {
          namespaceNames.add(name);
        } else if (!boundTypeParams.has(name)) {
          typeNames.add(name);
        }
      }
    } else if (ts.isTypeQueryNode(node)) {
      const name = getLeftmostEntityName(node.exprName);
      if (name != null) {
        valueNames.add(name);
      }
    } else if (ts.isComputedPropertyName(node)) {
      const name = getLeftmostExpressionName(node.expression);
      if (name != null) {
        valueNames.add(name);
      }
    }
    ts.forEachChild(node, (child) => visit(child, boundTypeParams));
  };

  visit(sf, initialBoundTypeParams);
  return { typeNames, namespaceNames, valueNames };
};

const collectReferencedTypeNamesFromCode = (code: string): Set<string> => {
  const { typeNames, namespaceNames, valueNames } =
    collectReferencedNamesFromCode(code);
  return new Set([...typeNames, ...namespaceNames, ...valueNames]);
};

const isValidIdentifierExportName = (name: string): boolean => {
  if (name.length === 0 || name.includes('\\')) {
    return false;
  }
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    name,
  );
  const token = scanner.scan();
  return (
    (token === ts.SyntaxKind.Identifier ||
      (token >= ts.SyntaxKind.FirstKeyword &&
        token <= ts.SyntaxKind.LastKeyword)) &&
    scanner.scan() === ts.SyntaxKind.EndOfFileToken
  );
};

const formatNamedImportSpecifier = (
  exportedName: string,
  localName: string,
): string => {
  const isIdent = isValidIdentifierExportName(exportedName);
  if (isIdent && exportedName === localName) {
    return exportedName;
  }
  const formattedExported = isIdent
    ? exportedName
    : JSON.stringify(exportedName);
  return `${formattedExported} as ${localName}`;
};

const resolveExportedNameInFile = (
  file: SourceFile,
  canonicalSymbol: MorphSymbol,
  preferredName?: string,
): string => {
  const exportedDeclarationsMap = file.getExportedDeclarations();
  const matchesSymbol = (decls: readonly Node[] | undefined): boolean =>
    decls?.some((d) => {
      const sym = d.getSymbol();
      return (
        sym === canonicalSymbol || sym?.getAliasedSymbol() === canonicalSymbol
      );
    }) ?? false;

  const canonicalName = canonicalSymbol.getName();
  if (
    preferredName != null &&
    isValidIdentifierExportName(preferredName) &&
    matchesSymbol(exportedDeclarationsMap.get(preferredName))
  ) {
    return preferredName;
  }
  if (
    isValidIdentifierExportName(canonicalName) &&
    matchesSymbol(exportedDeclarationsMap.get(canonicalName))
  ) {
    return canonicalName;
  }

  let fallbackNonIdentifier: string | undefined;
  for (const [exportName, decls] of exportedDeclarationsMap) {
    if (!matchesSymbol(decls)) {
      continue;
    }
    if (isValidIdentifierExportName(exportName)) {
      return exportName;
    }
    fallbackNonIdentifier ??= exportName;
  }
  if (
    preferredName != null &&
    matchesSymbol(exportedDeclarationsMap.get(preferredName))
  ) {
    return preferredName;
  }
  return fallbackNonIdentifier ?? canonicalName;
};

const ALLOWED_TYPE_DECLARATION_KINDS = [
  SyntaxKind.InterfaceDeclaration,
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.EnumDeclaration,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.ModuleDeclaration,
];

const ALLOWED_VALUE_DECLARATION_KINDS = [
  SyntaxKind.VariableDeclaration,
  SyntaxKind.FunctionDeclaration,
];

const findTypeDeclaration = (symbol: MorphSymbol): Node | undefined => {
  const declarations = symbol.getDeclarations();
  return (
    declarations.find((d) =>
      ALLOWED_TYPE_DECLARATION_KINDS.includes(d.getKind()),
    ) ??
    declarations.find((d) => {
      if (d.getKind() !== SyntaxKind.VariableDeclaration) {
        return false;
      }
      const typeNode = (d as VariableDeclaration).getTypeNode();
      return typeNode?.getText().includes('unique symbol') ?? false;
    })
  );
};

const findValueDeclaration = (symbol: MorphSymbol): Node | undefined =>
  symbol
    .getDeclarations()
    .find((d) => ALLOWED_VALUE_DECLARATION_KINDS.includes(d.getKind()));

const stripImportTypeQualifiers = (typeText: string): string => {
  const prefix = 'declare function __gasnukiTemp(...args: any[]): ';
  const sf = ts.createSourceFile(
    '__gasnuki_clean_type.ts',
    `${prefix}${typeText};`,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  );
  const ranges: Array<{ start: number; end: number; replacement: string }> = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportTypeNode(node) && node.qualifier != null) {
      let cur: ts.EntityName = node.qualifier;
      let parent: ts.QualifiedName | null = null;
      while (ts.isQualifiedName(cur)) {
        parent = cur;
        cur = cur.left;
      }
      const keepStart =
        parent != null && ts.isIdentifier(cur) && cur.text === 'default'
          ? parent.right.getStart(sf)
          : node.qualifier.getStart(sf);
      const start = node.getStart(sf) - prefix.length;
      const end = keepStart - prefix.length;
      if (start >= 0 && end > start && end <= typeText.length) {
        ranges.push({
          start,
          end,
          replacement: node.isTypeOf ? 'typeof ' : '',
        });
      }
      if (node.typeArguments) {
        for (const arg of node.typeArguments) {
          visit(arg);
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);

  if (ranges.length === 0) {
    return typeText;
  }

  ranges.sort((a, b) => a.start - b.start);
  let result = '';
  let last = 0;
  for (const range of ranges) {
    if (range.start < last) {
      continue;
    }
    result += typeText.slice(last, range.start) + range.replacement;
    last = range.end;
  }
  result += typeText.slice(last);
  return result;
};

// Helper to strip import("...") from types (preserving string literal types) and normalize non-standard GAS Date
const cleanType = (t: string) =>
  normalizeGasDateTypeText(stripImportTypeQualifiers(t));

const parseTopLevelTypeNode = (typeText: string): ts.TypeNode | null => {
  const sf = ts.createSourceFile(
    '__gasnuki_type_check.ts',
    `type __T = ${typeText};`,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  );
  const stmt = sf.statements[0];
  if (stmt && ts.isTypeAliasDeclaration(stmt)) {
    return stmt.type;
  }
  return null;
};

const hasTopLevelUndefined = (typeText: string): boolean => {
  const typeNode = parseTopLevelTypeNode(typeText);
  if (!typeNode) {
    return false;
  }
  if (
    typeNode.kind === ts.SyntaxKind.UndefinedKeyword ||
    typeNode.kind === ts.SyntaxKind.AnyKeyword ||
    typeNode.kind === ts.SyntaxKind.UnknownKeyword
  ) {
    return true;
  }
  if (ts.isUnionTypeNode(typeNode)) {
    return typeNode.types.some(
      (member) =>
        member.kind === ts.SyntaxKind.UndefinedKeyword ||
        member.kind === ts.SyntaxKind.AnyKeyword ||
        member.kind === ts.SyntaxKind.UnknownKeyword,
    );
  }
  return false;
};

const needsParensInUnion = (typeText: string): boolean => {
  const typeNode = parseTopLevelTypeNode(typeText);
  if (!typeNode) {
    return false;
  }
  return (
    ts.isFunctionTypeNode(typeNode) ||
    ts.isConstructorTypeNode(typeNode) ||
    ts.isConditionalTypeNode(typeNode)
  );
};

const simplifyType = (type: Type, node: Node): string | null => {
  const aliasSymbol = type.getAliasSymbol();
  if (aliasSymbol && ['Pick', 'Omit'].includes(aliasSymbol.getName())) {
    const props = type.getProperties();
    const members = props.map((prop) => {
      const name = prop.getName();
      const declarations = prop.getDeclarations();
      let propType = prop.getTypeAtLocation(node);
      // Fallback if type is any or unresolved
      if (
        (!propType || propType.getText() === 'any') &&
        declarations.length > 0
      ) {
        propType = declarations[0].getType();
      }

      const typeText = cleanType(propType.getText(node));
      const isOptional = prop.hasFlags(SymbolFlags.Optional);
      return `${name}${isOptional ? '?' : ''}: ${typeText}`;
    });
    return `{ ${members.join('; ')} }`;
  }
  return null;
};

const formatTypeParameter = (tp: TypeParameterDeclaration): string => {
  const raw = tp.getText();
  const tpStart = tp.getStart();
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  const constraint = tp.getConstraint();
  if (constraint) {
    replacements.push({
      start: constraint.getStart() - tpStart,
      end: constraint.getEnd() - tpStart,
      value: normalizeGasDateTypeText(constraint.getText()),
    });
  }
  const defaultNode = tp.getDefault();
  if (defaultNode) {
    replacements.push({
      start: defaultNode.getStart() - tpStart,
      end: defaultNode.getEnd() - tpStart,
      value: normalizeGasDateTypeText(defaultNode.getText()),
    });
  }
  if (replacements.length === 0) {
    return raw;
  }
  replacements.sort((a, b) => a.start - b.start);
  let out = '';
  let last = 0;
  for (const rep of replacements) {
    out += raw.slice(last, rep.start) + rep.value;
    last = rep.end;
  }
  out += raw.slice(last);
  return out;
};

const getInterfaceMethodDefinition_ = (
  name: string,
  node: FunctionDeclaration | ArrowFunction | FunctionExpression,
): string => {
  const typeParameters = node.getTypeParameters?.() ?? [];
  const typeParamsString =
    typeParameters.length > 0
      ? `<${typeParameters.map(formatTypeParameter).join(', ')}>`
      : '';

  const collectBindingIdentifierNames = (bindingNode: Node): string[] => {
    const names: string[] = [];
    for (const elem of bindingNode.getDescendantsOfKind(
      SyntaxKind.BindingElement,
    )) {
      const elemName = elem.getNameNode();
      if (Node.isIdentifier(elemName)) {
        names.push(elemName.getText());
      }
    }
    return names;
  };

  const collectSignatureValueNames = (typeText: string): Set<string> =>
    collectReferencedNamesFromCode(`type __GasnukiSig = ${typeText};`)
      .valueNames;

  const params = node.getParameters();
  const returnTypeNode = node.getReturnTypeNode();
  const inferredReturnType = node.getReturnType();

  const usedParamNames = new Set<string>();
  for (const p of params) {
    const pNameNode = p.getNameNode();
    if (Node.isIdentifier(pNameNode)) {
      usedParamNames.add(p.getName());
    } else {
      for (const bindingName of collectBindingIdentifierNames(pNameNode)) {
        usedParamNames.add(bindingName);
      }
    }
    const rawParamType =
      p.getTypeNode()?.getText() ?? p.getType().getText(node) ?? 'any';
    for (const vName of collectSignatureValueNames(cleanType(rawParamType))) {
      usedParamNames.add(vName);
    }
  }
  if (typeParamsString.length > 0) {
    for (const vName of collectReferencedNamesFromCode(
      `type __GasnukiSig${typeParamsString} = unknown;`,
    ).valueNames) {
      usedParamNames.add(vName);
    }
  }
  const rawReturnTypeForCollision =
    returnTypeNode?.getText() ??
    (inferredReturnType.isVoid() ? 'void' : inferredReturnType.getText(node));
  for (const vName of collectSignatureValueNames(
    cleanType(rawReturnTypeForCollision),
  )) {
    usedParamNames.add(vName);
  }

  const allocateSyntheticParamName = (index: number): string => {
    let candidate = `arg${index}`;
    let suffix = 1;
    while (usedParamNames.has(candidate)) {
      candidate = `arg${index}_${suffix++}`;
    }
    usedParamNames.add(candidate);
    return candidate;
  };

  const droppedBindingNames = new Set<string>();
  const referencesDroppedBinding = (typeText: string): boolean => {
    if (droppedBindingNames.size === 0) {
      return false;
    }
    const referencedValues = collectSignatureValueNames(typeText);
    for (const vName of referencedValues) {
      if (droppedBindingNames.has(vName)) {
        return true;
      }
    }
    return false;
  };

  const cleanedParameters = params
    .map((param, index) => {
      const nameNode = param.getNameNode();
      const isOptional = param.hasQuestionToken() || param.hasInitializer();
      let paramName: string;
      if (Node.isIdentifier(nameNode)) {
        paramName = param.getName();
      } else if (!param.isRestParameter() && isOptional) {
        for (const bindingName of collectBindingIdentifierNames(nameNode)) {
          droppedBindingNames.add(bindingName);
        }
        paramName = allocateSyntheticParamName(index);
      } else {
        paramName = param.getName();
      }

      const rawParamTypeNodeText = param.getTypeNode()?.getText();
      let type =
        rawParamTypeNodeText != null &&
        !referencesDroppedBinding(rawParamTypeNodeText)
          ? rawParamTypeNodeText
          : (param.getType().getText(node) ?? 'any');

      const simplified = simplifyType(param.getType(), node);
      if (simplified) {
        type = simplified;
      }

      const cleaned = cleanType(type);

      if (param.isRestParameter()) {
        return `...${paramName}: ${cleaned}`;
      }

      if (!isOptional) {
        return `${paramName}: ${cleaned}`;
      }

      const hasFollowingRequired = params
        .slice(index + 1)
        .some(
          (p) =>
            !p.isRestParameter() &&
            !p.hasQuestionToken() &&
            !p.hasInitializer(),
        );

      if (hasFollowingRequired) {
        const unionType = hasTopLevelUndefined(cleaned)
          ? cleaned
          : needsParensInUnion(cleaned)
            ? `(${cleaned}) | undefined`
            : `${cleaned} | undefined`;
        return `${paramName}: ${unionType}`;
      }

      return `${paramName}?: ${cleaned}`;
    })
    .join(', ');

  let returnType: string;

  const simplifiedReturn = simplifyType(inferredReturnType, node);
  if (simplifiedReturn) {
    returnType = simplifiedReturn;
  } else if (
    returnTypeNode != null &&
    !referencesDroppedBinding(returnTypeNode.getText())
  ) {
    returnType = returnTypeNode.getText();
  } else {
    if (inferredReturnType.isVoid()) {
      returnType = 'void';
    } else {
      returnType = inferredReturnType.getText(node);
    }
  }

  let jsDocString = '';
  const jsDocOwner =
    'getJsDocs' in node
      ? node
      : 'getParentOrThrow' in node &&
          // @ts-expect-error variable declaration
          node.getParentOrThrow().getKind() === SyntaxKind.VariableDeclaration
        ? // @ts-expect-error variable declaration
          (node.getParentOrThrow() as VariableDeclaration)
        : null;

  if (jsDocOwner != null) {
    const jsDocs = 'getJsDocs' in jsDocOwner ? jsDocOwner.getJsDocs() : [];
    if (jsDocs.length > 0) {
      const firstDoc = jsDocs[0];
      jsDocString = `${firstDoc.getFullText().trim()}\n`;
    }
  }

  const cleanedReturnType = cleanType(returnType);

  return `${jsDocString}${name}${typeParamsString}(${cleanedParameters}): ${cleanedReturnType};`;
};

export const SIMPLE_TRIGGER_FUNCTION_NAMES = [
  'onOpen',
  'onEdit',
  'onInstall',
  'onSelectionChange',
  'doGet',
  'doPost',
];

type PackageJsonCache = Map<string, { path: string; content: any } | null>;

/**
 * Finds the closest package.json starting from the given directory and traversing up.
 */
const findPackageJson_ = (
  startDir: string,
  packageJsonCache: PackageJsonCache,
): { path: string; content: any } | null => {
  let currentDir = startDir;
  while (true) {
    if (packageJsonCache.has(currentDir)) {
      // biome-ignore lint/style/noNonNullAssertion: packageJsonCache has currentDir
      return packageJsonCache.get(currentDir)!;
    }

    const pkgPath = path.join(currentDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      try {
        const content = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
        const result = { path: pkgPath, content };
        packageJsonCache.set(currentDir, result);
        // Optimization: also cache for startDir if different
        if (currentDir !== startDir) {
          packageJsonCache.set(startDir, result);
        }
        return result;
      } catch {
        // ignore error
      }
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      packageJsonCache.set(currentDir, null);
      if (currentDir !== startDir) {
        packageJsonCache.set(startDir, null);
      }
      break;
    }
    currentDir = parentDir;
  }
  return null;
};

/**
 * Recursively checks if an exports entry matches the target file path.
 * Returns true if a match is found.
 */
const matchesExportValue_ = (node: any, targetPath: string): boolean => {
  const normalize = (p: string) => (p.startsWith('.') ? p : `./${p}`);
  const normalizedTarget = normalize(targetPath);

  if (typeof node === 'string') {
    const normalizedNode = normalize(node);
    return (
      normalizedNode === normalizedTarget ||
      normalizedNode === normalizedTarget.replace(/\.d\.ts$/, '.js')
    );
  }

  if (typeof node === 'object' && node !== null) {
    if (node.types && matchesExportValue_(node.types, targetPath)) {
      return true;
    }
    for (const key in node) {
      if (key !== 'types' && matchesExportValue_(node[key], targetPath)) {
        return true;
      }
    }
  }
  return false;
};

const extractExportTypePath_ = (node: unknown): string | null => {
  if (typeof node === 'string') {
    return node;
  }
  if (typeof node === 'object' && node !== null) {
    const obj = node as Record<string, unknown>;
    if (obj.types != null) {
      const fromTypes = extractExportTypePath_(obj.types);
      if (fromTypes != null) {
        return fromTypes;
      }
    }
    for (const key in obj) {
      if (key !== 'types') {
        const candidate = extractExportTypePath_(obj[key]);
        if (candidate != null) {
          return candidate;
        }
      }
    }
  }
  return null;
};

/**
 * Resolves the module specifier for a given file path within node_modules.
 * Uses package.json 'exports' if available, otherwise falls back to 'types'/'typings' or package name.
 */
const resolveNodeModuleSpecifier_ = (
  filePath: string,
  packageJsonCache: PackageJsonCache,
): string | null => {
  const pkg = findPackageJson_(path.dirname(filePath), packageJsonCache);
  if (!pkg) return null;

  let packageName = pkg.content.name;

  // Handle @types packages: mapping @types/foo -> foo
  if (packageName.startsWith('@types/')) {
    packageName = packageName.slice(7);
  }

  const packageRoot = path.dirname(pkg.path);

  // Calculate relative path from package root, e.g., "dist/json.d.ts"
  // Ensure forward slashes for consistency
  let relativePath = path.relative(packageRoot, filePath).replace(/\\/g, '/');
  if (!relativePath.startsWith('.')) {
    relativePath = `./${relativePath}`;
  }

  // 1. Try to resolve using "exports"
  if (pkg.content.exports) {
    for (const key in pkg.content.exports) {
      const exportValue = pkg.content.exports[key];
      // key is the exported path (e.g. "." or "./json")

      if (matchesExportValue_(exportValue, relativePath)) {
        if (key === '.') return packageName;
        // Handle subpaths (e.g., "./json" -> "package/json")
        const subPath = key.startsWith('./') ? key.slice(2) : key;
        return `${packageName}/${subPath}`;
      }
    }
  }

  // 2. Try to resolve using "types" or "typings" (Main entry point)
  const mainTypes = pkg.content.types || pkg.content.typings;
  if (mainTypes) {
    let normalizedMain = mainTypes.replace(/\\/g, '/');
    if (!normalizedMain.startsWith('.')) {
      normalizedMain = `./${normalizedMain}`;
    }
    if (normalizedMain === relativePath) {
      return packageName;
    }
  }

  // 3. Fallback to package name (legacy behavior)
  return packageName;
};

export const generateAppsScriptTypes = async ({
  project: projectPath,
  srcDir,
  outDir,
  outputFile,
  projectInstance,
  cache = true, // Default to true
  quiet,
  diagnostics,
  strict = false,
  strictRunTypes = true,
  check = false,
  onDependenciesResolved,
}: Omit<GenerateOptions, 'watch'> & {
  projectInstance?: Project;
  cache?: boolean;
  quiet?: boolean;
  diagnostics?: DiagnosticsOption;
  strict?: boolean;
  /**
   * When `true` (default in `v1.0.0`), omits the legacy `[key: string]` index signature
   * from `_AppsScriptRun`. Set to `false` only if you need legacy compatibility.
   * @default true
   */
  strictRunTypes?: boolean;
  check?: boolean;
  onDependenciesResolved?: (dependencyFiles: string[]) => void;
}): Promise<void> => {
  const absoluteSrcDir = path.resolve(projectPath, srcDir);
  const absoluteOutDir = path.resolve(projectPath, outDir);
  const absoluteOutputFile = path.resolve(absoluteOutDir, outputFile);
  const packageJsonCache: PackageJsonCache = new Map();
  const diagnosticsKey = JSON.stringify(
    resolveDiagnosticsConfig(diagnostics, strict),
  );

  if (!quiet) {
    consola.info('Starting AppsScript type generation with gasnuki...');
    consola.info(`  AppsScript Source Directory: ${absoluteSrcDir}`);
    consola.info(`  Output File: ${absoluteOutputFile}`);
  }

  if (!projectInstance) {
    if (!fs.existsSync(absoluteSrcDir)) {
      throw new Error(
        `Source directory '${absoluteSrcDir}' does not exist. Check your 'srcDir' option.`,
      );
    }
    if (!fs.statSync(absoluteSrcDir).isDirectory()) {
      throw new Error(
        `Source path '${absoluteSrcDir}' is not a directory. Check your 'srcDir' option.`,
      );
    }
  }

  let tsConfigFilePath = path.resolve(projectPath, 'tsconfig.json');
  if (fs.existsSync(path.resolve(projectPath, 'tsconfig.app.json'))) {
    tsConfigFilePath = path.resolve(projectPath, 'tsconfig.app.json');
  }

  const tsConfigChain = projectInstance
    ? { files: [] as string[], contents: new Map<string, string>() }
    : collectTsConfigChain(tsConfigFilePath);
  const tsConfigFiles = tsConfigChain.files;

  const project =
    projectInstance ??
    new Project({
      tsConfigFilePath,
      skipAddingFilesFromTsConfig: true,
    });

  const sourceFilesPattern = path
    .join(absoluteSrcDir, '**/*.ts')
    .replace(/\\/g, '/');
  const testFilesPattern = `!${path
    .join(absoluteSrcDir, '**/*.{test,spec}.ts')
    .replace(/\\/g, '/')}`;
  project.addSourceFilesAtPaths([sourceFilesPattern, testFilesPattern]);

  const sourceFiles = project.getSourceFiles();
  if (!quiet) {
    consola.info(`Found ${sourceFiles.length} source file(s).`);
  }

  if (!projectInstance && sourceFiles.length === 0) {
    throw new Error(
      `No TypeScript source files (**/*.ts) found in '${absoluteSrcDir}'. Check your 'srcDir' option.`,
    );
  }

  const cacheKey = absoluteOutputFile;
  const previousCache = generationCache.get(cacheKey);

  if (cache && !check) {
    const cached = previousCache;
    if (cached) {
      const sameTsConfigs =
        cached.tsConfigFiles.length === tsConfigFiles.length &&
        cached.tsConfigFiles.every((file, idx) => file === tsConfigFiles[idx]);
      const currentHash = sameTsConfigs
        ? computeSourceHash(sourceFiles, cached.dependencyFiles)
        : '';
      if (
        sameTsConfigs &&
        cached.hash === currentHash &&
        cached.diagnosticsKey === diagnosticsKey &&
        cached.strictRunTypes === strictRunTypes &&
        fs.existsSync(absoluteOutputFile)
      ) {
        onDependenciesResolved?.(cached.dependencyFiles);
        const cachedErrorCount = emitDiagnostics(
          cached.diagnostics,
          projectPath,
        );
        if (cachedErrorCount > 0) {
          consola.error(
            `[gasnuki] RPC boundary diagnostics failed with ${cachedErrorCount} error(s).`,
          );
          throw new GasnukiValidationError(
            `RPC boundary diagnostics failed with ${cachedErrorCount} error(s).`,
            'diagnostics',
          );
        }
        if (!quiet) {
          consola.success(
            `Skipping generation: Source files have not changed (Hash: ${currentHash.slice(0, 8)}).`,
          );
        }
        return;
      }
    }
  }

  const methodDefinitions: string[] = [];
  const exportedDeclarations: (
    | FunctionDeclaration
    | VariableDeclaration
    | InterfaceDeclaration
    | TypeAliasDeclaration
  )[] = [];
  const exportedDeclarationNames = new Set<string>();
  const exportedFunctions: (
    | FunctionDeclaration
    | ArrowFunction
    | FunctionExpression
  )[] = [];
  const publicFunctions: PublicFunctionInfo[] = [];

  const ensureTrailingSlash = (p: string): string =>
    p.endsWith('/') ? p : `${p}/`;
  const normalizedAbsoluteSrcDir = ensureTrailingSlash(
    absoluteSrcDir.replace(/\\/g, '/'),
  );
  const normalizedProjectRelativeSrcDir = ensureTrailingSlash(
    path.join(projectPath, srcDir).replace(/\\/g, '/'),
  );

  const isInsideSrcDir = (filePath: string): boolean => {
    const normalized = filePath.replace(/\\/g, '/');
    return (
      normalized.startsWith(normalizedAbsoluteSrcDir) ||
      normalized.startsWith(normalizedProjectRelativeSrcDir)
    );
  };

  const isBuiltInLibFile = (filePath: string): boolean =>
    /[/\\]typescript[/\\]lib[/\\]/.test(filePath);

  const isExternalFile = (filePath: string): boolean =>
    filePath.includes('node_modules') || !isInsideSrcDir(filePath);

  const isGlobalDeclarationFile = (sourceFile: SourceFile): boolean =>
    !ts.isExternalModule(sourceFile.compilerNode);

  const isInsideGlobalAugmentation = (node: Node): boolean => {
    let current: ts.Node | undefined = node.compilerNode;
    while (current) {
      if (
        ts.isModuleDeclaration(current) &&
        (current.flags & ts.NodeFlags.GlobalAugmentation) !== 0
      ) {
        return true;
      }
      current = current.parent;
    }
    return false;
  };

  const resolveExternalModulePath = (sourceFile: SourceFile): string | null => {
    const sourceFilePath = sourceFile.getFilePath();
    if (
      isBuiltInLibFile(sourceFilePath) ||
      isGlobalDeclarationFile(sourceFile)
    ) {
      return null;
    }

    if (sourceFilePath.includes('node_modules')) {
      return resolveNodeModuleSpecifier_(sourceFilePath, packageJsonCache);
    }

    let modulePath = path
      .relative(absoluteOutDir, sourceFilePath)
      .replace(/\\/g, '/');
    modulePath = modulePath.replace(/\.(d\.)?ts$/, '');
    if (modulePath.endsWith('/index')) {
      modulePath = modulePath.slice(0, -6);
    }
    if (modulePath === 'index' || modulePath === '') {
      modulePath = '.';
    }
    if (!modulePath.startsWith('.')) {
      modulePath = `./${modulePath}`;
    }
    return modulePath;
  };

  const resolveNodeModuleEntryFile = (
    declarationFile: SourceFile,
    modulePath: string,
  ): SourceFile => {
    const declPath = declarationFile.getFilePath();
    const pkg = findPackageJson_(path.dirname(declPath), packageJsonCache);
    if (!pkg || typeof pkg.content?.name !== 'string') {
      return declarationFile;
    }

    const normalizedPkgName = pkg.content.name.startsWith('@types/')
      ? pkg.content.name.slice(7)
      : pkg.content.name;
    let exportKey = '.';
    if (modulePath !== normalizedPkgName) {
      if (!modulePath.startsWith(`${normalizedPkgName}/`)) {
        return declarationFile;
      }
      exportKey = `./${modulePath.slice(normalizedPkgName.length + 1)}`;
    }

    const packageRoot = path.dirname(pkg.path).replace(/\\/g, '/');
    const resolveRelativeCandidate = (rel: string): string =>
      /^[a-zA-Z]:/.test(packageRoot)
        ? path.resolve(packageRoot, rel).replace(/\\/g, '/')
        : path.posix.resolve(packageRoot, rel);

    const tryLoadEntryFile = (rel: string): SourceFile | undefined => {
      const absPath = resolveRelativeCandidate(rel);
      const candidates: string[] = [];
      if (absPath.endsWith('.js')) {
        candidates.push(absPath.replace(/\.js$/, '.d.ts'));
      } else if (absPath.endsWith('.mjs')) {
        candidates.push(absPath.replace(/\.mjs$/, '.d.mts'));
      } else if (absPath.endsWith('.cjs')) {
        candidates.push(absPath.replace(/\.cjs$/, '.d.cts'));
      }
      candidates.push(absPath);
      for (const candidate of candidates) {
        const existing = project.getSourceFile(candidate);
        if (existing) {
          return existing;
        }
        try {
          if (
            typeof fs.statSync === 'function' &&
            fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()
          ) {
            const added = project.addSourceFileAtPathIfExists(candidate);
            if (added) {
              return added;
            }
          }
        } catch {
          // ignore fs errors (e.g. virtual/mocked fs)
        }
      }
      return undefined;
    };

    const pkgExports = pkg.content.exports;
    if (pkgExports != null) {
      let exportEntry: unknown;
      if (typeof pkgExports === 'object' && !Array.isArray(pkgExports)) {
        const exportsMap = pkgExports as Record<string, unknown>;
        if (exportKey in exportsMap) {
          exportEntry = exportsMap[exportKey];
        } else if (exportKey === '.' && !('.' in exportsMap)) {
          const hasSubpathKeys = Object.keys(exportsMap).some((k) =>
            k.startsWith('.'),
          );
          if (!hasSubpathKeys) {
            exportEntry = exportsMap;
          }
        }
      } else if (exportKey === '.') {
        exportEntry = pkgExports;
      }
      const exportTypePath = extractExportTypePath_(exportEntry);
      if (exportTypePath != null) {
        const resolved = tryLoadEntryFile(exportTypePath);
        if (resolved) {
          return resolved;
        }
      }
    }

    if (exportKey === '.') {
      const mainTypes = pkg.content.types || pkg.content.typings;
      if (typeof mainTypes === 'string') {
        const resolved = tryLoadEntryFile(mainTypes);
        if (resolved) {
          return resolved;
        }
      }
      const fallbackIndex = tryLoadEntryFile('./index.d.ts');
      if (fallbackIndex) {
        return fallbackIndex;
      }
    }

    return declarationFile;
  };

  const resolveExportedNameForModule = (
    declarationFile: SourceFile,
    modulePath: string,
    canonicalSymbol: MorphSymbol,
    preferredName?: string,
  ): string => {
    const targetFile = declarationFile.getFilePath().includes('node_modules')
      ? resolveNodeModuleEntryFile(declarationFile, modulePath)
      : declarationFile;
    return resolveExportedNameInFile(
      targetFile,
      canonicalSymbol,
      preferredName,
    );
  };

  // 1. First pass: Collect all exported declarations and functions from srcDir
  for (const sourceFile of sourceFiles) {
    const filePath = sourceFile.getFilePath();

    if (!isInsideSrcDir(filePath)) {
      continue;
    }

    for (const iface of sourceFile.getInterfaces()) {
      if (!iface.getName()?.endsWith('_')) {
        exportedDeclarations.push(iface);
        exportedDeclarationNames.add(iface.getName());
      }
    }
    for (const typeAlias of sourceFile.getTypeAliases()) {
      if (!typeAlias.getName().endsWith('_')) {
        exportedDeclarations.push(typeAlias);
        exportedDeclarationNames.add(typeAlias.getName());
      }
    }
    for (const func of sourceFile.getFunctions()) {
      const name = func.getName();
      if (
        name &&
        !name.endsWith('_') &&
        !SIMPLE_TRIGGER_FUNCTION_NAMES.includes(name)
      ) {
        exportedDeclarations.push(func);
        exportedDeclarationNames.add(name);
        methodDefinitions.push(getInterfaceMethodDefinition_(name, func));
        exportedFunctions.push(func);
        publicFunctions.push({
          name,
          node: func,
          declarationNode: func,
        });
      }
    }
    for (const varStmt of sourceFile.getVariableStatements()) {
      for (const varDecl of varStmt.getDeclarations()) {
        const name = varDecl.getName();
        const initializer = varDecl.getInitializer();
        if (
          !name.endsWith('_') &&
          !SIMPLE_TRIGGER_FUNCTION_NAMES.includes(name) &&
          initializer &&
          (initializer.getKind() === SyntaxKind.ArrowFunction ||
            initializer.getKind() === SyntaxKind.FunctionExpression)
        ) {
          const funcExpr = initializer as ArrowFunction | FunctionExpression;
          exportedDeclarations.push(varDecl);
          exportedDeclarationNames.add(name);
          methodDefinitions.push(getInterfaceMethodDefinition_(name, funcExpr));
          exportedFunctions.push(funcExpr);
          publicFunctions.push({
            name,
            node: funcExpr,
            declarationNode: varDecl,
          });
        }
      }
    }
  }

  const collectSymbolsFromType = (
    type: Type,
    foundSymbols: Set<MorphSymbol>,
    contextNode?: Node,
    depth = 0,
    isComponent = false, // Allow traversal of external components (union/intersection parts)
  ) => {
    // -------------------------------------------------------------------------
    // 0. Pre-emptive recursion for Container Types (Arrays, Tuples, Generics)
    // -------------------------------------------------------------------------
    // Explicit Array/Tuple Handling
    if (type.isArray()) {
      const elementType = type.getArrayElementType();
      if (elementType) {
        collectSymbolsFromType(
          elementType,
          foundSymbols,
          contextNode,
          depth + 1,
        );
      }
    }
    if (type.isTuple()) {
      for (const element of type.getTupleElements()) {
        collectSymbolsFromType(element, foundSymbols, contextNode, depth + 1);
      }
    }

    // Always traverse Type Arguments.
    // This ensures that even if the outer type (e.g. JsonString, Array) is external/ignored,
    // its generic parameters are discovered.
    for (const typeArg of type.getTypeArguments()) {
      collectSymbolsFromType(typeArg, foundSymbols, contextNode, depth + 1);
    }
    for (const typeArg of type.getAliasTypeArguments()) {
      collectSymbolsFromType(typeArg, foundSymbols, contextNode, depth + 1);
    }

    // Traverse Union / Intersection
    if (type.isUnion()) {
      for (const unionType of type.getUnionTypes()) {
        collectSymbolsFromType(
          unionType,
          foundSymbols,
          contextNode,
          depth + 1,
          true,
        );
      }
    }
    if (type.isIntersection()) {
      for (const intersectionType of type.getIntersectionTypes()) {
        collectSymbolsFromType(
          intersectionType,
          foundSymbols,
          contextNode,
          depth + 1,
          true,
        );
      }
    }

    const typeText = type.getText(contextNode);
    // Fallback: If type text contains import("..."), try to extract the symbol name and module path
    const importMatches = typeText.matchAll(
      /import\("(.*?)"\)\.([^<>[\]{}() ,;]+)/g,
    );
    for (const match of importMatches) {
      const absolutePath = match[1];
      const typeName = match[2];

      if (typeName === 'default' || typeName === '__type') continue;

      // Find the source file for this absolute path
      const safeAddSourceFile = (p: string) => {
        try {
          const stat = fs.statSync(p, { throwIfNoEntry: false });
          if (stat?.isFile()) {
            return project.addSourceFileAtPathIfExists(p);
          }
        } catch {
          // ignore error
        }
        return undefined;
      };

      let sourceFile =
        project.getSourceFile(absolutePath) || safeAddSourceFile(absolutePath);
      if (!sourceFile) {
        const extensions = ['.ts', '.d.ts', '.tsx', '/index.ts', '/index.d.ts'];
        for (const ext of extensions) {
          sourceFile =
            project.getSourceFile(absolutePath + ext) ||
            safeAddSourceFile(absolutePath + ext);
          if (sourceFile) break;
        }
      }

      if (sourceFile) {
        // Try to find the symbol in exported declarations first
        const exported = sourceFile.getExportedDeclarations().get(typeName);
        let s: import('ts-morph').Symbol | undefined;

        if (exported && exported.length > 0) {
          s = exported[0].getSymbol();
        } else {
          // Fallback to internal declarations if not exported
          s =
            sourceFile.getInterface(typeName)?.getSymbol() ||
            sourceFile.getTypeAlias(typeName)?.getSymbol() ||
            sourceFile.getEnum(typeName)?.getSymbol() ||
            sourceFile.getClass(typeName)?.getSymbol();
        }

        if (s && !foundSymbols.has(s)) {
          foundSymbols.add(s);
        }
      }
    }

    const aliasSymbol = type.getAliasSymbol();
    let symbol = type.getSymbol();

    // Fallback: If no direct symbol, try apparent type's symbol.
    // This is necessary for interfaces reached via inferred generics.
    if (!symbol && !aliasSymbol) {
      symbol = type.getApparentType().getSymbol();
    }

    // -------------------------------------------------------------------------
    // 1. Alias Symbol (Type Alias) Check
    // -------------------------------------------------------------------------
    if (aliasSymbol) {
      if (foundSymbols.has(aliasSymbol)) {
        return;
      }

      // Check if External (Alias)
      const declarations = aliasSymbol.getDeclarations();
      if (declarations.length > 0) {
        const sourceFilePath = declarations[0].getSourceFile().getFilePath();
        if (isExternalFile(sourceFilePath)) {
          foundSymbols.add(aliasSymbol);
          // Note: Type args are already handled in step 0.
          return; // Do not traverse properties of external types
        }
      }
    }

    // -------------------------------------------------------------------------
    // 2. Symbol Check & Property Traversal (Interface, Class, etc.)
    // -------------------------------------------------------------------------
    let shouldTraverseProperties = true;

    if (symbol) {
      if (foundSymbols.has(symbol)) {
        shouldTraverseProperties = false;
      } else {
        foundSymbols.add(symbol);
        // Check if external
        const declarations = symbol.getDeclarations();
        if (declarations.length > 0) {
          const sourceFilePath = declarations[0].getSourceFile().getFilePath();
          if (isExternalFile(sourceFilePath)) {
            // Only stop traversal if NOT a component of a larger structure (like intersection)
            // AND not an anonymous type (TypeLiteral) which acts as a structural container
            const isAnonymous = declarations.every(
              (d) =>
                d.getKind() === SyntaxKind.TypeLiteral ||
                d.getKind() === SyntaxKind.ObjectLiteralExpression,
            );
            if (!isComponent && !isAnonymous) {
              shouldTraverseProperties = false;
            }
          }
        }
      }
    }

    // Traverse properties if internal or anonymous (no symbol)
    if (shouldTraverseProperties) {
      // Use both explicit and apparent properties
      const props = new Set([
        ...type.getProperties(),
        ...type.getApparentProperties(),
      ]);

      for (const prop of props) {
        let propType: Type | undefined;

        if (contextNode) {
          try {
            propType = prop.getTypeAtLocation(contextNode);
          } catch {
            // ignore
          }
        }

        if (!propType || propType.getText() === 'any') {
          const propDecls = prop.getDeclarations();
          if (propDecls.length > 0) {
            propType = propDecls[0].getType();
          }
        }

        // Fallback for aliased symbols (e.g. shorthand properties)
        if (
          (!propType || propType.getText() === 'any') &&
          prop.getAliasedSymbol()
        ) {
          const aliased = prop.getAliasedSymbol();
          if (aliased) {
            const decl =
              aliased.getValueDeclaration() || aliased.getDeclarations()[0];
            if (decl) {
              propType = decl.getType();
            }
          }
        }

        if (propType) {
          // Check for ComputedPropertyName (e.g. [__brand])
          const propDecls = prop.getDeclarations();
          if (propDecls.length > 0) {
            const propDecl = propDecls[0];
            const compilerNode = propDecl.compilerNode;
            if (
              // @ts-expect-error - checking kind directly for perf
              compilerNode.name &&
              // @ts-expect-error - checking kind directly for perf
              compilerNode.name.kind === SyntaxKind.ComputedPropertyName
            ) {
              // @ts-expect-error - has expression
              let exprNode: Node = propDecl.getNameNode().getExpression();
              while (Node.isPropertyAccessExpression(exprNode)) {
                exprNode = exprNode.getExpression();
              }
              const rawSymbol = exprNode.getSymbol();
              const s = rawSymbol?.getAliasedSymbol() ?? rawSymbol;
              if (s && !foundSymbols.has(s)) {
                foundSymbols.add(s);
              }
            }
          }
          collectSymbolsFromType(
            propType,
            foundSymbols,
            contextNode,
            depth + 1,
          );
        }
      }
    }
  };

  // Symbols from function signatures & direct AST type references - eligible for node_modules imports
  const functionSignatureSymbols = new Set<MorphSymbol>();
  // All symbols to process (for external imports & inlining internal types)
  const symbolsToProcess = new Set<MorphSymbol>();
  // Separate Pass 2 syntax collection sets so collectSymbolsFromType's visited checks
  // (`foundSymbols.has(...)`) never skip semantic traversal (e.g. `[__brand]` computed properties).
  const syntaxFunctionSignatureSymbols = new Set<MorphSymbol>();
  const syntaxSymbolsToProcess = new Set<MorphSymbol>();

  // Symbols referenced via `typeof` or computed property expressions where external value
  // declarations (`const`, `function`) are valid `import type` targets (never inlined internally).
  const externalValueQuerySymbols = new Set<MorphSymbol>();

  const importsMap = new Map<string, Set<string>>();
  const namespaceImportsMap = new Map<string, Set<string>>();
  const namedImportCanonicalSymbols = new Map<string, MorphSymbol>();
  const namespaceImportCanonicalSymbols = new Map<string, MorphSymbol>();
  const inlineDefinitions = new Map<string, string>();
  const processedSymbols = new Set<string>();
  const visitedSymbols = new Set<MorphSymbol>();

  const makeImportKey = (modulePath: string, item: string): string =>
    `${modulePath}\0${item}`;

  const addNamedImport = (
    modulePath: string,
    specifier: string,
    canonicalSymbol?: MorphSymbol,
  ) => {
    let set = importsMap.get(modulePath);
    if (!set) {
      set = new Set();
      importsMap.set(modulePath, set);
    }
    set.add(specifier);
    if (canonicalSymbol != null) {
      namedImportCanonicalSymbols.set(
        makeImportKey(modulePath, specifier),
        canonicalSymbol,
      );
    }
  };

  const addNamespaceImport = (
    modulePath: string,
    localName: string,
    canonicalSymbol?: MorphSymbol,
  ) => {
    let set = namespaceImportsMap.get(modulePath);
    if (!set) {
      set = new Set();
      namespaceImportsMap.set(modulePath, set);
    }
    set.add(localName);
    if (canonicalSymbol != null) {
      namespaceImportCanonicalSymbols.set(
        makeImportKey(modulePath, localName),
        canonicalSymbol,
      );
    }
  };

  const tryAddInternalReexportAsExternalImport = (
    aliased: MorphSymbol,
    localName: string,
    allowExternalValueDeclaration: boolean,
  ): boolean => {
    const aliasedDecl =
      findTypeDeclaration(aliased) ??
      (allowExternalValueDeclaration
        ? findValueDeclaration(aliased)
        : undefined);
    const aliasedFile = aliasedDecl?.getSourceFile();
    if (
      !aliasedDecl ||
      !aliasedFile ||
      !isExternalFile(aliasedFile.getFilePath()) ||
      isInsideGlobalAugmentation(aliasedDecl)
    ) {
      return false;
    }

    const modulePath = resolveExternalModulePath(aliasedFile);
    if (modulePath) {
      const exportedName = resolveExportedNameForModule(
        aliasedFile,
        modulePath,
        aliased,
        localName,
      );
      const specifier = formatNamedImportSpecifier(exportedName, localName);
      addNamedImport(modulePath, specifier, aliased);
    }
    return true;
  };

  /**
   * Resolves a syntactic identifier node referencing a type (or namespace qualifier / value query)
   * and records either its canonical symbol or its renamed/default/namespace import.
   */
  const collectReferencedSymbolFromIdentifier = (
    identNode: Node,
    targetSets: Set<MorphSymbol>[],
    allowExternalValueDeclaration = false,
  ) => {
    const sym = identNode.getSymbol();
    if (!sym) {
      return;
    }
    if (sym.getFlags() & SymbolFlags.TypeParameter) {
      return;
    }

    const decl = sym.getDeclarations()[0];
    const aliased = sym.getAliasedSymbol();

    // Case A: Named import specifier (`import type { Foo }` or `import type { Foo as Bar }`)
    if (decl && Node.isImportSpecifier(decl)) {
      const importedName = decl.getName();
      const aliasNode = decl.getAliasNode();
      const localName = aliasNode?.getText() ?? importedName;
      const importDecl = decl.getImportDeclaration();
      const importedFile = importDecl.getModuleSpecifierSourceFile();

      // Unrenamed import where canonical target preserves the exact same name:
      // delegate to the canonical aliased symbol so it shares deduplication & path resolution
      // with collectSymbolsFromType (avoiding duplicate imports across barrel re-exports).
      if (
        aliasNode == null &&
        aliased != null &&
        aliased.getName() === importedName
      ) {
        if (allowExternalValueDeclaration) {
          externalValueQuerySymbols.add(aliased);
        }
        for (const targetSet of targetSets) {
          targetSet.add(aliased);
        }
        return;
      }

      // Renamed import (`import type { Foo as Bar }`) or renamed re-export (`export type { Base as Renamed }`)
      if (exportedDeclarationNames.has(localName)) {
        return;
      }

      if (importedFile && isExternalFile(importedFile.getFilePath())) {
        const modulePath = resolveExternalModulePath(importedFile);
        if (modulePath) {
          const specifier =
            aliasNode != null
              ? formatNamedImportSpecifier(importedName, localName)
              : importedName;
          addNamedImport(modulePath, specifier, aliased);
        }
        return;
      }

      // Internal re-export of an external symbol with rename (e.g. srcDir re-exporting external file)
      if (aliased != null) {
        if (
          tryAddInternalReexportAsExternalImport(
            aliased,
            localName,
            allowExternalValueDeclaration,
          )
        ) {
          return;
        }
        if (allowExternalValueDeclaration) {
          externalValueQuerySymbols.add(aliased);
        }
        for (const targetSet of targetSets) {
          targetSet.add(aliased);
        }
      }
      return;
    }

    // Case B: Default import (`import type DefaultType from '...'`)
    if (decl && Node.isImportClause(decl)) {
      const defaultImport = decl.getDefaultImport();
      if (!defaultImport) {
        return;
      }
      const localName = defaultImport.getText();
      if (exportedDeclarationNames.has(localName)) {
        return;
      }

      const importDecl = decl.getParent();
      if (!Node.isImportDeclaration(importDecl)) {
        return;
      }
      const importedFile = importDecl.getModuleSpecifierSourceFile();
      if (importedFile && isExternalFile(importedFile.getFilePath())) {
        const modulePath = resolveExternalModulePath(importedFile);
        if (modulePath) {
          addNamedImport(modulePath, `default as ${localName}`, aliased);
        }
        return;
      }
      if (aliased != null) {
        if (
          tryAddInternalReexportAsExternalImport(
            aliased,
            localName,
            allowExternalValueDeclaration,
          )
        ) {
          return;
        }
        if (allowExternalValueDeclaration) {
          externalValueQuerySymbols.add(aliased);
        }
        for (const targetSet of targetSets) {
          targetSet.add(aliased);
        }
      }
      return;
    }

    // Case C: Namespace import (`import type * as SchemaNS from '...'`)
    if (decl && Node.isNamespaceImport(decl)) {
      const localName = decl.getName();
      if (exportedDeclarationNames.has(localName)) {
        return;
      }

      const importClause = decl.getParent();
      const importDecl = importClause.getParent();
      if (!Node.isImportDeclaration(importDecl)) {
        return;
      }
      const importedFile = importDecl.getModuleSpecifierSourceFile();
      if (importedFile && isExternalFile(importedFile.getFilePath())) {
        const modulePath = resolveExternalModulePath(importedFile);
        if (modulePath) {
          addNamespaceImport(modulePath, localName, aliased);
        }
      }
      return;
    }

    // Case D: Local declaration (same file) or global/built-in symbol
    const targetSymbol = aliased ?? sym;
    if (allowExternalValueDeclaration) {
      externalValueQuerySymbols.add(targetSymbol);
    }
    for (const targetSet of targetSets) {
      targetSet.add(targetSymbol);
    }
  };

  /**
   * Collects symbols directly referenced in AST syntax nodes (`TypeReference`,
   * `ExpressionWithTypeArguments`, `TypeQuery`, and `ComputedPropertyName`) so type
   * aliases collapsed by TS TypeChecker, `typeof` external value references, and
   * computed property keys are preserved in `import type` and inlined dependencies.
   */
  const collectSymbolsFromSyntaxNode = (
    rootNode: Node,
    targetSets: Set<MorphSymbol>[],
    includeImportTypes = false,
  ) => {
    const typeRefs = [
      ...(Node.isTypeReference(rootNode) ? [rootNode] : []),
      ...rootNode.getDescendantsOfKind(SyntaxKind.TypeReference),
    ];
    for (const typeRef of typeRefs) {
      let nameNode: Node = typeRef.getTypeName();
      while (Node.isQualifiedName(nameNode)) {
        nameNode = nameNode.getLeft();
      }
      collectReferencedSymbolFromIdentifier(nameNode, targetSets);
    }

    const heritageExprs = [
      ...(Node.isExpressionWithTypeArguments(rootNode) ? [rootNode] : []),
      ...rootNode.getDescendantsOfKind(SyntaxKind.ExpressionWithTypeArguments),
    ];
    for (const heritageExpr of heritageExprs) {
      let exprNode: Node = heritageExpr.getExpression();
      while (Node.isPropertyAccessExpression(exprNode)) {
        exprNode = exprNode.getExpression();
      }
      collectReferencedSymbolFromIdentifier(exprNode, targetSets);
    }

    const typeQueries = [
      ...(Node.isTypeQuery(rootNode) ? [rootNode] : []),
      ...rootNode.getDescendantsOfKind(SyntaxKind.TypeQuery),
    ];
    for (const typeQuery of typeQueries) {
      let exprNode: Node = typeQuery.getExprName();
      while (Node.isQualifiedName(exprNode)) {
        exprNode = exprNode.getLeft();
      }
      collectReferencedSymbolFromIdentifier(exprNode, targetSets, true);
    }

    const computedProps = [
      ...(Node.isComputedPropertyName(rootNode) ? [rootNode] : []),
      ...rootNode.getDescendantsOfKind(SyntaxKind.ComputedPropertyName),
    ];
    for (const computedProp of computedProps) {
      let exprNode: Node = computedProp.getExpression();
      while (Node.isPropertyAccessExpression(exprNode)) {
        exprNode = exprNode.getExpression();
      }
      collectReferencedSymbolFromIdentifier(exprNode, targetSets, true);
    }

    if (includeImportTypes) {
      const importTypes = [
        ...(rootNode.getKind() === SyntaxKind.ImportType ? [rootNode] : []),
        ...rootNode.getDescendantsOfKind(SyntaxKind.ImportType),
      ];
      for (const importType of importTypes) {
        if (!Node.isImportTypeNode(importType)) {
          continue;
        }
        const qualifier = importType.getQualifier();
        if (!qualifier) {
          continue;
        }
        let targetNameNode: Node = qualifier;
        while (Node.isQualifiedName(targetNameNode)) {
          const left = targetNameNode.getLeft();
          if (Node.isIdentifier(left) && left.getText() === 'default') {
            targetNameNode = targetNameNode.getRight();
            break;
          }
          targetNameNode = left;
        }
        const sym =
          targetNameNode.getSymbol() ??
          importType.getType().getAliasSymbol() ??
          importType.getType().getSymbol();
        if (!sym) {
          continue;
        }
        const aliased = sym.getAliasedSymbol() ?? sym;
        if (importType.isTypeOf()) {
          externalValueQuerySymbols.add(aliased);
        }
        for (const targetSet of targetSets) {
          targetSet.add(aliased);
        }
      }
    }
  };

  /**
   * Handles inferred parameter/return type texts where TS printed an external
   * named, renamed, default, or namespace import (including `typeof` / computed
   * property value references) that is in scope in the function's source file.
   */
  const collectAliasedImportsForInferredText = (
    sourceFile: SourceFile,
    inferredTypeText: string,
    shadowedTypeParamNames: ReadonlySet<string> = new Set(),
  ) => {
    const { typeNames, namespaceNames, valueNames } =
      collectReferencedNamesFromCode(
        `type __GasnukiInferred = ${inferredTypeText};`,
        shadowedTypeParamNames,
      );
    if (
      typeNames.size === 0 &&
      namespaceNames.size === 0 &&
      valueNames.size === 0
    ) {
      return;
    }

    // `typeNames` already excludes function-level and nested lexically bound
    // type parameters, whereas value-space (`typeof T`, `[T]`) and namespace
    // (`T.Foo`) references are never shadowed by type parameters.
    const isReferencedInInferred = (localName: string): boolean =>
      valueNames.has(localName) ||
      namespaceNames.has(localName) ||
      typeNames.has(localName);

    for (const importDecl of sourceFile.getImportDeclarations()) {
      const importedFile = importDecl.getModuleSpecifierSourceFile();
      if (!importedFile) {
        continue;
      }
      const isImportedFileExternal = isExternalFile(importedFile.getFilePath());

      for (const namedImport of importDecl.getNamedImports()) {
        const importedName = namedImport.getName();
        const aliasNode = namedImport.getAliasNode();
        const localName = aliasNode?.getText() ?? importedName;
        if (
          exportedDeclarationNames.has(localName) ||
          !isReferencedInInferred(localName)
        ) {
          continue;
        }

        const sym = namedImport.getSymbol();
        const aliased = sym?.getAliasedSymbol();
        const isValueRef = valueNames.has(localName);

        // Unrenamed import where canonical target preserves the exact same name:
        // delegate to Pass 3 canonical symbol resolution (symmetric with
        // collectReferencedSymbolFromIdentifier), so external functions/values
        // referenced via `typeof` or computed keys are resolved even through
        // internal or external barrel re-exports.
        if (
          aliasNode == null &&
          aliased != null &&
          aliased.getName() === importedName
        ) {
          if (isValueRef) {
            externalValueQuerySymbols.add(aliased);
          }
          syntaxFunctionSignatureSymbols.add(aliased);
          syntaxSymbolsToProcess.add(aliased);
          continue;
        }

        if (isImportedFileExternal) {
          const modulePath = resolveExternalModulePath(importedFile);
          if (modulePath) {
            const specifier =
              aliasNode != null
                ? formatNamedImportSpecifier(importedName, localName)
                : importedName;
            addNamedImport(modulePath, specifier, aliased);
          }
          continue;
        }

        // Internal re-export of an external symbol with rename (e.g. srcDir re-exporting external file)
        if (aliased != null) {
          if (
            tryAddInternalReexportAsExternalImport(
              aliased,
              localName,
              isValueRef,
            )
          ) {
            continue;
          }
          if (isValueRef) {
            externalValueQuerySymbols.add(aliased);
          }
          syntaxFunctionSignatureSymbols.add(aliased);
          syntaxSymbolsToProcess.add(aliased);
        }
      }

      const defaultImport = importDecl.getDefaultImport();
      if (defaultImport) {
        const localName = defaultImport.getText();
        if (
          !exportedDeclarationNames.has(localName) &&
          isReferencedInInferred(localName)
        ) {
          const aliased = defaultImport.getSymbol()?.getAliasedSymbol();
          if (isImportedFileExternal) {
            const modulePath = resolveExternalModulePath(importedFile);
            if (modulePath) {
              addNamedImport(modulePath, `default as ${localName}`, aliased);
            }
          } else if (aliased != null) {
            tryAddInternalReexportAsExternalImport(
              aliased,
              localName,
              valueNames.has(localName),
            );
          }
        }
      }

      if (!isImportedFileExternal) {
        continue;
      }

      const namespaceImport = importDecl.getNamespaceImport();
      if (namespaceImport) {
        const localName = namespaceImport.getText();
        if (
          !exportedDeclarationNames.has(localName) &&
          isReferencedInInferred(localName)
        ) {
          const modulePath = resolveExternalModulePath(importedFile);
          if (modulePath) {
            const aliased = namespaceImport.getSymbol()?.getAliasedSymbol();
            addNamespaceImport(modulePath, localName, aliased);
          }
        }
      }
    }
  };

  // 2. Collect initial dependencies from function signatures and exported types in srcDir
  for (const decl of exportedDeclarations) {
    // For functions, only scan type parameters, parameters, and return type nodes
    if (
      decl.getKind() === SyntaxKind.FunctionDeclaration ||
      (decl.getKind() === SyntaxKind.VariableDeclaration &&
        ((decl as VariableDeclaration).getInitializer()?.getKind() ===
          SyntaxKind.ArrowFunction ||
          (decl as VariableDeclaration).getInitializer()?.getKind() ===
            SyntaxKind.FunctionExpression))
    ) {
      const func =
        decl.getKind() === SyntaxKind.FunctionDeclaration
          ? (decl as FunctionDeclaration)
          : ((decl as VariableDeclaration).getInitializer() as
              | ArrowFunction
              | FunctionExpression);

      const funcSourceFile = func.getSourceFile();
      const funcTypeParams = func.getTypeParameters();
      const funcTypeParamNames = new Set(
        funcTypeParams.map((tp) => tp.getName()),
      );

      for (const typeParam of funcTypeParams) {
        collectSymbolsFromSyntaxNode(
          typeParam,
          [syntaxFunctionSignatureSymbols, syntaxSymbolsToProcess],
          true,
        );
      }

      const parameters = func.getParameters();
      for (const param of parameters) {
        const paramTypeNode = param.getTypeNode();
        const paramType = param.getType();
        if (paramTypeNode != null) {
          collectSymbolsFromSyntaxNode(
            paramTypeNode,
            [syntaxFunctionSignatureSymbols, syntaxSymbolsToProcess],
            true,
          );
        } else {
          collectAliasedImportsForInferredText(
            funcSourceFile,
            cleanType(paramType.getText(func)),
            funcTypeParamNames,
          );
        }
        // Use 'func' as context node
        collectSymbolsFromType(paramType, functionSignatureSymbols, func);
        collectSymbolsFromType(paramType, symbolsToProcess, func);
      }

      const returnTypeNode = func.getReturnTypeNode();
      const returnType = func.getReturnType();
      if (returnTypeNode != null) {
        collectSymbolsFromSyntaxNode(
          returnTypeNode,
          [syntaxFunctionSignatureSymbols, syntaxSymbolsToProcess],
          true,
        );
      } else if (!returnType.isVoid()) {
        collectAliasedImportsForInferredText(
          funcSourceFile,
          cleanType(returnType.getText(func)),
          funcTypeParamNames,
        );
      }
      // Use 'func' as context node
      collectSymbolsFromType(returnType, functionSignatureSymbols, func);
      collectSymbolsFromType(returnType, symbolsToProcess, func);
    }
    // For interfaces and type aliases, scan both AST references and semantic types
    else if (
      decl.getKind() === SyntaxKind.InterfaceDeclaration ||
      decl.getKind() === SyntaxKind.TypeAliasDeclaration
    ) {
      collectSymbolsFromSyntaxNode(decl, [
        syntaxFunctionSignatureSymbols,
        syntaxSymbolsToProcess,
      ]);
      collectSymbolsFromType(decl.getType(), symbolsToProcess, decl);
    }
  }

  for (const sym of syntaxFunctionSignatureSymbols) {
    functionSignatureSymbols.add(sym);
  }
  for (const sym of syntaxSymbolsToProcess) {
    symbolsToProcess.add(sym);
  }

  // 3. Process all dependencies transitively
  while (symbolsToProcess.size > 0) {
    const symbol = symbolsToProcess.values().next().value;
    if (!symbol) continue;
    symbolsToProcess.delete(symbol);

    if (visitedSymbols.has(symbol)) {
      continue;
    }
    visitedSymbols.add(symbol);

    const symbolName = symbol.getName();

    if (exportedDeclarationNames.has(symbolName) || symbolName === '__type') {
      continue;
    }

    const symbolFlags = symbol.getFlags();
    if (symbolFlags & SymbolFlags.TypeParameter) {
      continue;
    }

    // Skip TypeScript built-in types (lib.*.d.ts) - no import needed
    if (
      symbol
        .getDeclarations()
        .some((d) => isBuiltInLibFile(d.getSourceFile().getFilePath()))
    ) {
      continue;
    }

    const typeDeclaration = findTypeDeclaration(symbol);
    const valueDeclaration =
      typeDeclaration == null && externalValueQuerySymbols.has(symbol)
        ? findValueDeclaration(symbol)
        : undefined;
    const declaration = typeDeclaration ?? valueDeclaration;
    if (!declaration) {
      continue;
    }

    const sourceFile = declaration.getSourceFile();
    const sourceFilePath = sourceFile.getFilePath();

    if (isExternalFile(sourceFilePath)) {
      if (isInsideGlobalAugmentation(declaration)) {
        continue;
      }
      if (
        sourceFilePath.includes('node_modules') &&
        // node_modulesの中身は、既に functionSignatureSymbols でチェックしたもののみ出力対象
        !functionSignatureSymbols.has(symbol)
      ) {
        continue;
      }

      const modulePath = resolveExternalModulePath(sourceFile);
      if (modulePath) {
        const exportedName = resolveExportedNameForModule(
          sourceFile,
          modulePath,
          symbol,
          symbolName,
        );
        addNamedImport(
          modulePath,
          formatNamedImportSpecifier(exportedName, symbolName),
          symbol,
        );
      }
      continue;
    }

    // Never inline internal runtime value declarations (non-unique-symbol const/function)
    if (typeDeclaration == null) {
      continue;
    }

    if (processedSymbols.has(symbolName)) {
      continue;
    }
    processedSymbols.add(symbolName);

    // If it's an internal type (but not directly exported), inline it
    let declText = declaration.getText();

    // For VariableDeclaration (like `declare const __brand: unique symbol`),
    // we need the parent VariableStatement to include keywords like 'declare', 'const', 'export'.
    if (declaration.getKind() === SyntaxKind.VariableDeclaration) {
      const variableStatement = declaration.getParent()?.getParent();
      if (
        variableStatement &&
        variableStatement.getKind() === SyntaxKind.VariableStatement
      ) {
        declText = variableStatement.getText();
      }
    }

    inlineDefinitions.set(symbolName, declText);

    // Add its own dependencies to the processing queue using AST syntax references
    collectSymbolsFromSyntaxNode(declaration, [
      functionSignatureSymbols,
      symbolsToProcess,
    ]);
  }

  // 4. Assemble the output file content
  const generatorName = 'gasnuki';
  let outputContent = [
    '/** biome-ignore-all lint: generated file */',
    '/** biome-ignore-all format: generated file */',
    '/* eslint-disable */',
    '/* oxlint-disable */',
    '',
    `// Auto-generated by ${generatorName}`,
    '// Do NOT edit this file manually.',
    '',
    '',
  ].join('\n');

  // === Build Body Content First to Check Usage ===
  let bodyContent = '';

  // Add inlined internal type definitions
  if (inlineDefinitions.size > 0) {
    bodyContent += `${[...inlineDefinitions.values()]
      .map(normalizeGasDateTypeText)
      .join('\n\n')}\n\n`;
  }

  // Add exported types from within srcDir
  const exportedTypeDefinitions = exportedDeclarations
    .filter(
      (d) =>
        d.getKind() === SyntaxKind.InterfaceDeclaration ||
        d.getKind() === SyntaxKind.TypeAliasDeclaration,
    )
    .map((decl) => normalizeGasDateTypeText(decl.getText()));

  if (exportedTypeDefinitions.length > 0) {
    bodyContent += `${exportedTypeDefinitions.join('\n\n')}\n\n`;
  }

  // Add ServerScripts interface
  if (methodDefinitions.length > 0) {
    const formattedMethods = methodDefinitions
      .map((method) =>
        method
          .split('\n')
          .map((line) => `  ${line}`)
          .join('\n'),
      )
      .join('\n\n');
    bodyContent += `export type ServerScripts = {\n${formattedMethods}\n}\n`;
  } else {
    bodyContent += 'export type ServerScripts = {}\n';
  }

  // Add client-side helper types
  const selectedClientsideText = strictRunTypes
    ? clientsideTypes.strictText
    : clientsideTypes.text;
  bodyContent += `\n// Auto-generated Types for GoogleAppsScript in client-side code\n\n${selectedClientsideText}`;

  // === Generate Imports with Usage Filtering ===
  const usedTypeNames = collectReferencedTypeNamesFromCode(bodyContent);

  const allModulePaths = new Set([
    ...importsMap.keys(),
    ...namespaceImportsMap.keys(),
  ]);
  const sortedModulePaths = [...allModulePaths].sort((a, b) => {
    const aIsRelative = a.startsWith('.');
    const bIsRelative = b.startsWith('.');
    if (aIsRelative !== bIsRelative) return aIsRelative ? 1 : -1;
    return a.localeCompare(b);
  });

  if (sortedModulePaths.length > 0) {
    const importStatements: string[] = [];
    const localNameSources = new Map<string, string[]>();
    const emittedCanonicalSymbols = new Map<string, Set<MorphSymbol>>();

    const isDuplicateCanonicalImport = (
      localName: string,
      canonicalSymbol: MorphSymbol | undefined,
    ): boolean => {
      if (canonicalSymbol == null) {
        return false;
      }
      const existing = emittedCanonicalSymbols.get(localName);
      if (existing?.has(canonicalSymbol)) {
        return true;
      }
      if (existing) {
        existing.add(canonicalSymbol);
      } else {
        emittedCanonicalSymbols.set(localName, new Set([canonicalSymbol]));
      }
      return false;
    };

    const recordLocalNameSource = (localName: string, modulePath: string) => {
      let sources = localNameSources.get(localName);
      if (!sources) {
        sources = [];
        localNameSources.set(localName, sources);
      }
      sources.push(modulePath);
    };

    for (const modulePath of sortedModulePaths) {
      const finalModulePath = modulePath === '.' ? './index' : modulePath;

      const nsImports = [...(namespaceImportsMap.get(modulePath) ?? [])]
        .sort()
        .filter((localName) => {
          if (
            exportedDeclarationNames.has(localName) ||
            !usedTypeNames.has(localName)
          ) {
            return false;
          }
          const canonicalSymbol = namespaceImportCanonicalSymbols.get(
            makeImportKey(modulePath, localName),
          );
          return !isDuplicateCanonicalImport(localName, canonicalSymbol);
        });

      for (const nsName of nsImports) {
        recordLocalNameSource(nsName, finalModulePath);
        importStatements.push(
          `import type * as ${nsName} from '${finalModulePath}';`,
        );
      }

      const namedImports = [...(importsMap.get(modulePath) ?? [])]
        .sort()
        .filter((importSpec) => {
          const localName = extractLocalImportName(importSpec);
          if (
            exportedDeclarationNames.has(localName) ||
            !usedTypeNames.has(localName)
          ) {
            return false;
          }
          const canonicalSymbol = namedImportCanonicalSymbols.get(
            makeImportKey(modulePath, importSpec),
          );
          return !isDuplicateCanonicalImport(localName, canonicalSymbol);
        });

      if (namedImports.length > 0) {
        for (const importSpec of namedImports) {
          recordLocalNameSource(
            extractLocalImportName(importSpec),
            finalModulePath,
          );
        }
        importStatements.push(
          `import type { ${namedImports.join(', ')} } from '${finalModulePath}';`,
        );
      }
    }

    for (const [localName, sources] of localNameSources) {
      if (sources.length > 1) {
        consola.warn?.(
          `Duplicate external type import '${localName}' detected from multiple modules (${sources.join(', ')}). Use an aliased import (e.g. \`import type { ${localName} as ... }\`) to resolve the collision.`,
        );
      }
    }

    if (importStatements.length > 0) {
      outputContent += `${importStatements.join('\n')}\n\n`;
    }
  }

  outputContent += bodyContent;

  // 5. Run static RPC boundary diagnostics (always emits warnings even when quiet: true)
  const boundaryDiagnostics = analyzeRpcBoundaries(publicFunctions, {
    projectPath,
    diagnostics,
    strict,
  });
  const diagnosticErrorCount = emitDiagnostics(
    boundaryDiagnostics,
    projectPath,
  );

  let checkFailed = false;
  const normalizePathForCompare = (filePath: string): string => {
    const resolved = path.resolve(filePath);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const normalizedOutputFile = normalizePathForCompare(absoluteOutputFile);
  const dependencyFileSet = new Set<string>(tsConfigFiles);
  const dependencyContents = new Map<string, string>(tsConfigChain.contents);
  if (!projectInstance) {
    const seenPaths = new Set<string>();
    const recordDependency = (sfPath: string, text: string) => {
      if (
        seenPaths.has(sfPath) ||
        isInsideSrcDir(sfPath) ||
        isBuiltInLibFile(sfPath) ||
        sfPath.includes('node_modules')
      ) {
        return;
      }
      seenPaths.add(sfPath);
      const resolvedPath = path.resolve(sfPath);
      if (normalizePathForCompare(resolvedPath) === normalizedOutputFile) {
        return;
      }
      if (fs.existsSync(resolvedPath)) {
        dependencyFileSet.add(resolvedPath);
        if (!dependencyContents.has(resolvedPath)) {
          dependencyContents.set(resolvedPath, text);
        }
      }
    };
    for (const sf of project.getProgram().compilerObject.getSourceFiles()) {
      recordDependency(sf.fileName, sf.getFullText());
    }
    for (const sf of project.getSourceFiles()) {
      recordDependency(sf.getFilePath(), sf.getFullText());
    }
    if (previousCache) {
      for (const prevDep of previousCache.dependencyFiles) {
        const resolvedPrev = path.resolve(prevDep);
        if (
          dependencyFileSet.has(resolvedPrev) ||
          isInsideSrcDir(resolvedPrev) ||
          isBuiltInLibFile(resolvedPrev) ||
          resolvedPrev.includes('node_modules') ||
          normalizePathForCompare(resolvedPrev) === normalizedOutputFile
        ) {
          continue;
        }
        if (!fs.existsSync(resolvedPrev)) {
          dependencyFileSet.add(resolvedPrev);
          dependencyContents.set(resolvedPrev, '__MISSING__');
        }
      }
    }
  }
  const dependencyFiles = [...dependencyFileSet].sort((a, b) =>
    a.localeCompare(b),
  );
  onDependenciesResolved?.(dependencyFiles);

  if (check) {
    // Verify existing file without modifying disk or cache
    const normalizeEol = (s: string) => s.replace(/\r\n/g, '\n');
    if (!fs.existsSync(absoluteOutputFile)) {
      consola.error(
        `[gasnuki] Check failed: Output file '${absoluteOutputFile}' does not exist. Run 'gasnuki' to generate it.`,
      );
      checkFailed = true;
    } else {
      const existingContent = fs.readFileSync(absoluteOutputFile, 'utf-8');
      if (normalizeEol(existingContent) !== normalizeEol(outputContent)) {
        consola.error(
          `[gasnuki] Check failed: '${absoluteOutputFile}' is out of date. Run 'gasnuki' to update it.`,
        );
        checkFailed = true;
      } else if (!quiet) {
        consola.success(
          `[gasnuki] Check passed: '${absoluteOutputFile}' is up to date.`,
        );
      }
    }
  } else if (diagnosticErrorCount === 0) {
    if (!fs.existsSync(absoluteOutDir)) {
      fs.mkdirSync(absoluteOutDir, { recursive: true });
      if (!quiet) {
        consola.info(`Created output directory: ${absoluteOutDir}`);
      }
    }

    // Write the final content to the output file
    fs.writeFileSync(absoluteOutputFile, outputContent);

    if (!quiet) {
      if (methodDefinitions.length > 0) {
        consola.info(
          `Interface 'ServerScript' type definitions written to ${absoluteOutputFile} (${methodDefinitions.length} function(s), ${
            exportedTypeDefinitions.length + inlineDefinitions.size
          } type(s)).`,
        );
      } else {
        consola.info(
          `Interface 'ServerScript' type definitions written to ${absoluteOutputFile} (no functions found).`,
        );
      }
    }

    if (cache) {
      const finalHash = computeSourceHash(
        sourceFiles,
        dependencyFiles,
        dependencyContents,
      );
      generationCache.set(cacheKey, {
        hash: finalHash,
        diagnosticsKey,
        strictRunTypes,
        diagnostics: boundaryDiagnostics,
        dependencyFiles,
        tsConfigFiles,
      });
    } else {
      generationCache.delete(cacheKey);
    }
  }

  if (diagnosticErrorCount > 0) {
    consola.error(
      `[gasnuki] RPC boundary diagnostics failed with ${diagnosticErrorCount} error(s).`,
    );
  }

  if (checkFailed || diagnosticErrorCount > 0) {
    const kind =
      checkFailed && diagnosticErrorCount > 0
        ? 'both'
        : checkFailed
          ? 'check'
          : 'diagnostics';
    const message =
      kind === 'both'
        ? `Check failed and RPC boundary diagnostics reported ${diagnosticErrorCount} error(s).`
        : kind === 'check'
          ? `Generated type file '${absoluteOutputFile}' is missing or out of date.`
          : `RPC boundary diagnostics failed with ${diagnosticErrorCount} error(s).`;
    throw new GasnukiValidationError(message, kind);
  }
};
