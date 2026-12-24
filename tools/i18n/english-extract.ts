import ts from 'typescript';

/**
 * Finds the text a source file can show to a user, from its syntax tree.
 *
 * Each result is a whole sentence: text split by JSX expressions, template
 * literals, `+` and ternaries is put back together, in the form a translation
 * uses: values become `{{name}}`, inline markup becomes `<1>...</1>`, and a
 * ternary gives one variant per branch. `normalizeValue` drops the names and
 * numbers, so source text and translations can be compared directly.
 */
export interface VisibleText {
  file: string;
  line: number;
  /** One entry per branch of the ternaries inside the text. */
  variants: string[];
  /** The variants that read like text rather than an id or a CSS value. */
  shown: string[];
  /** How the text is used, such as `jsx`, `prop:title` or `const:NAME.label`. */
  usage: string;
  node: ts.Node;
}

const MAX_VARIANTS = 48;

/** JSX tags that are part of the sentence around them. */
const INLINE_TAGS = new Set([
  'a',
  'b',
  'strong',
  'em',
  'i',
  'span',
  'code',
  'kbd',
  'small',
  'sub',
  'sup',
  'u',
  'br',
  'button',
]);

/** Props and object properties whose text is always shown to users. */
const VISIBLE_NAMES =
  /^(label|title|description|placeholder|aria-label|ariaLabel|aria-description|aria-valuetext|aria-roledescription|subtitle|text|header|heading|hint|help|helpText|tooltip|menuLabel|units?|message|detail|emptyText|confirmLabel|cancelLabel|shortLabel|alt|suffix|prefix|caption|badge|note|summary|content)$|(Label|Title|Text|Description|Message|Tooltip|Hint|Placeholder|Heading)$/;

/** Props and object properties that never hold shown text. */
const HIDDEN_NAMES =
  /^(class|className|id|key|to|path|href|src|type|style|d|fill|stroke|viewBox|points|transform|target|rel|role|variant|size|mode|kind|event|channel|value|defaultValue|htmlFor|name|font|fontFamily|color|background|backgroundColor|backgroundImage|border|borderColor|boxShadow|width|height|display|position|cursor|overflow|animation|transition|gridTemplateColumns|gridTemplateRows|gridArea|gridColumn|gridRow|align|textAlign|justifyContent|alignItems|flexDirection|whiteSpace|textTransform|filter|clipPath|mask|maskImage|data-.*|aria-labelledby|aria-describedby|aria-controls|aria-live|aria-current|aria-hidden|.*(ClassName|Class|Color|Style|Icon|Url|Path))$/;

/** Calls whose string arguments are never shown. */
const HIDDEN_CALLS =
  /^(require|clsx|cn|twMerge|querySelector|querySelectorAll|getElementById|getElementsByClassName|closest|matches|matchMedia|createElement|createElementNS|addEventListener|removeEventListener|dispatchEvent|getItem|setItem|removeItem|getAttribute|setAttribute|removeAttribute|setProperty|getPropertyValue|removeProperty|startsWith|endsWith|includes|indexOf|lastIndexOf|localeCompare|split|join|has|delete|test|exec|matchAll|charAt|padStart|padEnd|toLocaleString|toLocaleTimeString|toLocaleDateString|DateTimeFormat|NumberFormat|Collator|Intl|RegExp|Symbol|defineBridge|getContext|invoke|handle|on|once|off|send|sendSync|emit|removeListener|removeHandler|removeAllListeners|URL|URLSearchParams|capture|captureEvent|trackEvent|mark|measure|time|timeEnd|getVar|getChannel|useChannel|setPath|getPath|appendSwitch|hasSwitch|getSwitchValue|existsSync|readFile|writeFile|readdir|mkdir|resolve|getPath|spawn|execFile|exec|getExtraction|glob|supports|useStoredTab)$/;

const LOGGER = /^(logger|log|console|perf|performance|analytics|debug)$/i;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  apos: "'",
  quot: '"',
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  middot: '\u00b7',
  bull: '\u2022',
  times: '\u00d7',
  deg: '\u00b0',
  rarr: '\u2192',
  larr: '\u2190',
  uarr: '\u2191',
  darr: '\u2193',
  ldquo: '\u201c',
  rdquo: '\u201d',
  lsquo: '\u2018',
  rsquo: '\u2019',
  copy: '\u00a9',
};

export const decodeEntities = (text: string): string =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (/^#x/i.test(name))
      return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#'))
      return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name] ?? whole;
  });

export const collapse = (text: string): string =>
  text.replace(/[\s\u00a0]+/g, ' ').trim();

/** The normal form of a translation value: `{{name}}` and `<1>` lose their names. */
export const normalizeValue = (value: string): string =>
  collapse(
    value
      .replace(/\{\{\w+\}\}/g, '{}')
      .replace(/<\d+\s*\/>/g, '</>')
      .replace(/<\d+>/g, '<>')
      .replace(/<\/\d+>/g, '</>')
  );

// Stand-ins for inline markup until the tags of a sentence are numbered.
const OPEN = '\u0001';
const CLOSE = '\u0002';
const VOID = '\u0003';
// eslint-disable-next-line no-control-regex
const MARKUP = /[\u0001-\u0003]/g;

const numberTags = (text: string): string => {
  let next = 1;
  const open: number[] = [];
  return text.replace(MARKUP, (mark) => {
    if (mark === CLOSE) return `</${open.pop()}>`;
    const tag = next++;
    if (mark === VOID) return `<${tag}/>`;
    open.push(tag);
    return `<${tag}>`;
  });
};

/** JSX drops whitespace that contains a line break at either end of a line. */
const jsxText = (raw: string): string => {
  const lines = raw.split(/\r?\n/);
  const kept = lines
    .map((line, index) => {
      let text = line;
      if (index > 0) text = text.replace(/^[ \t]+/, '');
      if (index < lines.length - 1) text = text.replace(/[ \t]+$/, '');
      return text;
    })
    .filter(Boolean);
  return decodeEntities(kept.join(' '));
};

const nameOf = (node: ts.Node | undefined): string => {
  if (!node) return '';
  if (
    ts.isIdentifier(node) ||
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isPrivateIdentifier(node)
  )
    return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isJsxNamespacedName(node))
    return `${node.namespace.text}:${node.name.text}`;
  return '';
};

/** A placeholder name for an expression: its last identifier. */
const valueName = (node: ts.Expression): string => {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) {
    if (node.name.text === 'length')
      return `${valueName(node.expression)}Count`;
    return node.name.text;
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (
      ts.isPropertyAccessExpression(callee) &&
      /^(to|round|floor|ceil|format|max|min|abs|replace|join|trim|map|pad)/i.test(
        callee.name.text
      ) &&
      nameOf(callee.expression) !== 'Math'
    )
      return valueName(callee.expression);
    return node.arguments.length > 0
      ? valueName(node.arguments[0])
      : nameOf(callee);
  }
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return valueName(node.expression);
  if (ts.isBinaryExpression(node)) return valueName(node.left);
  if (ts.isElementAccessExpression(node)) return valueName(node.expression);
  if (ts.isConditionalExpression(node)) return valueName(node.whenTrue);
  return 'value';
};

const isTextExpression = (
  node: ts.Node
): node is ts.StringLiteralLike | ts.TemplateExpression =>
  ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);

/** Whether any branch of an expression holds text of its own. */
const holdsText = (node: ts.Expression): boolean => {
  if (isTextExpression(node)) return true;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return holdsText(node.expression);
  if (ts.isConditionalExpression(node))
    return holdsText(node.whenTrue) || holdsText(node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.AmpersandAmpersandToken:
        return holdsText(node.right);
      case ts.SyntaxKind.PlusToken:
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.QuestionQuestionToken:
        return holdsText(node.left) || holdsText(node.right);
      default:
        return false;
    }
  }
  return false;
};

const placeholder = (node: ts.Expression): string => {
  const name = valueName(node).replace(/\W/g, '') || 'value';
  return `{{${name[0].toLowerCase()}${name.slice(1)}}}`;
};

const cross = (left: string[], right: string[]): string[] => {
  const out = left.flatMap((l) => right.map((r) => l + r));
  return out.length > MAX_VARIANTS ? out.slice(0, MAX_VARIANTS) : out;
};

/** Text constants of the file being read, by name. */
type Constants = ReadonlyMap<string, ts.Expression>;

const buildExpression = (
  node: ts.Expression,
  constants: Constants
): string[] => {
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    return [node.text];
  if (ts.isTemplateExpression(node)) {
    let variants = [node.head.text];
    for (const span of node.templateSpans)
      variants = cross(
        cross(variants, buildExpression(span.expression, constants)),
        [span.literal.text]
      );
    return variants;
  }
  if (ts.isIdentifier(node)) {
    if (node.text === 'undefined') return [''];
    const constant = constants.get(node.text);
    if (constant) return buildExpression(constant, constants);
  }
  if (
    (ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)) &&
    holdsText(node.expression)
  )
    return buildExpression(node.expression, constants);
  if (ts.isConditionalExpression(node) && holdsText(node))
    return [
      ...new Set([
        ...buildExpression(node.whenTrue, constants),
        ...buildExpression(node.whenFalse, constants),
      ]),
    ];
  if (ts.isBinaryExpression(node) && holdsText(node)) {
    const right = buildExpression(node.right, constants);
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      return ['', ...right];
    const left = buildExpression(node.left, constants);
    if (node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return cross(left, right);
    return [...new Set([...left, ...right])];
  }
  if (
    node.kind === ts.SyntaxKind.NullKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword
  )
    return [''];
  return [placeholder(node)];
};

/** Constants whose value is one piece of text, used inside longer sentences. */
const findConstants = (sourceFile: ts.SourceFile): Constants => {
  const constants = new Map<string, ts.Expression>();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList.declarations)
      if (ts.isIdentifier(name) && initializer && isTextExpression(initializer))
        constants.set(name.text, initializer);
  }
  return constants;
};

const tagName = (node: ts.JsxElement | ts.JsxSelfClosingElement): string =>
  (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText();

/** An icon inside a button name leaves the sentence as it is. */
const isIcon = (node: ts.JsxChild): boolean =>
  ts.isJsxSelfClosingElement(node) && /Icon$/.test(tagName(node));

/**
 * Whether an inline element holds only text, values and inline elements. A
 * component around plain text is inline when loose text surrounds it, such as
 * a styled button name inside a help paragraph.
 */
const isInline = (node: ts.JsxChild): boolean => {
  if (ts.isJsxSelfClosingElement(node)) return INLINE_TAGS.has(tagName(node));
  if (!ts.isJsxElement(node)) return false;
  if (!INLINE_TAGS.has(tagName(node))) {
    const parent = node.parent;
    return (
      /^[A-Z]/.test(tagName(node)) &&
      node.openingElement.attributes.properties.length === 0 &&
      (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) &&
      parent.children.some(
        (child) => ts.isJsxText(child) && /\p{L}/u.test(child.text)
      ) &&
      node.children.every((child) => ts.isJsxText(child))
    );
  }
  return node.children.every(
    (child) =>
      ts.isJsxText(child) ||
      (ts.isJsxExpression(child) && isSentencePart(child)) ||
      isIcon(child) ||
      isInline(child)
  );
};

const holdsJsx = (node: ts.Node): boolean => {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) return true;
  if (ts.isJsxFragment(node)) return true;
  return ts.forEachChild(node, holdsJsx) ?? false;
};

const isSentencePart = (node: ts.JsxExpression): boolean => {
  if (!node.expression) return true;
  // A list or a conditional element is not part of a sentence.
  return !holdsJsx(node.expression);
};

const LETTERS = /\p{L}/u;

/** Tailwind classes, CSS values and similar lists of lower-case tokens. */
const looksLikeCode = (text: string): boolean => {
  if (/^(https?:|\/|\.\/|#|data:|var\(|rgba?\(|hsl|url\(|M\s?-?\d)/.test(text))
    return true;
  if (/^[\w-]+(\.[\w-]+)+$/.test(text)) return true;
  // One word that is an identifier rather than a capitalised word.
  if (/^[a-z][\w:/-]*$/.test(text)) return true;
  if (/^[A-Z][a-z]+([A-Z][a-z0-9]*)+$/.test(text)) return true;
  if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(text)) return true;
  const tokens = text.replace(/\{\}/g, '1').split(/\s+/);
  const codeTokens = tokens.filter(
    (token) =>
      /[[\]:]|^-?[a-z0-9]+(-[a-z0-9./%]+)+$/.test(token) ||
      /^-?\d*(px|r?em|cq\w+|vh|vw|%|deg|fr)$/.test(token) ||
      /^(flex|grid|block|hidden|relative|absolute|fixed|sticky|inline|truncate|uppercase|italic|border|rounded|shadow|transition|group|w-full|solid|auto|none|sans-serif|monospace)$/.test(
        token
      )
  );
  return (
    codeTokens.length > 0 &&
    !/[A-Z]/.test(text.replace(/\{\}/g, '')) &&
    codeTokens.length * 2 >= tokens.length
  );
};

/** Text used in a place that always shows it, down to a single lower-case word. */
const isStrongUsage = (usage: string): boolean =>
  /^(jsx|shown|append)/.test(usage);

export const extractVisibleText = (
  file: string,
  source: string
): VisibleText[] => {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const found: VisibleText[] = [];

  const constants = findConstants(sourceFile);
  const build = (node: ts.Expression) => buildExpression(node, constants);

  const add = (node: ts.Node, built: string[], usage: string) => {
    const variants = [
      ...new Set(built.map((v) => collapse(numberTags(v)))),
    ].filter((named) =>
      LETTERS.test(normalizeValue(named).replace(/\{\}|<\/?>/g, ''))
    );
    if (variants.length === 0) return;
    const readsLikeText = (named: string) => {
      const text = normalizeValue(named);
      return (
        !looksLikeCode(text) && /[A-Z]|\p{L} \p{L}|\{\} ?\p{L}/u.test(text)
      );
    };
    found.push({
      file,
      line:
        sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
          .line + 1,
      variants,
      shown: isStrongUsage(usage) ? variants : variants.filter(readsLikeText),
      usage,
      node,
    });
  };

  /** Where an expression ends up, or null when it is never shown. */
  const usageOf = (node: ts.Node): string | null => {
    let child: ts.Node = node;
    let parent = node.parent;
    const trail: string[] = [];
    // Inside a list or a call the text may be an id rather than a label.
    let nested = false;
    for (; parent; child = parent, parent = parent.parent) {
      if (
        ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isTypeNode(parent) ||
        ts.isInterfaceDeclaration(parent) ||
        ts.isTypeAliasDeclaration(parent) ||
        ts.isExternalModuleReference(parent) ||
        ts.isEnumMember(parent) ||
        ts.isTaggedTemplateExpression(parent) ||
        ts.isDecorator(parent)
      )
        return null;
      if (ts.isJsxAttribute(parent)) {
        const name = nameOf(parent.name);
        if (HIDDEN_NAMES.test(name) && !VISIBLE_NAMES.test(name)) return null;
        return VISIBLE_NAMES.test(name) && !nested
          ? `shown:${name}`
          : `prop:${name}`;
      }
      if (ts.isJsxExpression(parent)) {
        if (!ts.isJsxAttribute(parent.parent)) return nested ? 'list' : 'jsx';
        continue;
      }
      if (ts.isPropertyAssignment(parent)) {
        if (child === parent.name) return null;
        const name = nameOf(parent.name);
        trail.unshift(name);
        if (HIDDEN_NAMES.test(name) && !VISIBLE_NAMES.test(name)) {
          // `name` holds shown text in some tables; keep it as weak usage.
          if (name !== 'name') return null;
        }
        if (VISIBLE_NAMES.test(name)) return `shown:${name}`;
        return `field:${trail.join('.')}`;
      }
      if (ts.isArrayLiteralExpression(parent)) nested = true;
      if (ts.isCaseClause(parent) && child === parent.expression) return null;
      if (ts.isElementAccessExpression(parent)) return null;
      if (ts.isComputedPropertyName(parent)) return null;
      if (ts.isBinaryExpression(parent)) {
        const op = parent.operatorToken.kind;
        if (
          op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
          op === ts.SyntaxKind.EqualsEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsToken ||
          op === ts.SyntaxKind.InKeyword
        )
          return null;
        if (op === ts.SyntaxKind.PlusEqualsToken) return 'append';
        if (op === ts.SyntaxKind.EqualsToken) {
          const name = nameOf(parent.left);
          if (HIDDEN_NAMES.test(name) && !VISIBLE_NAMES.test(name)) return null;
          return `assign:${name}`;
        }
      }
      if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
        if (child === parent.expression) continue;
        const callee = parent.expression;
        const name = nameOf(callee);
        if (HIDDEN_CALLS.test(name)) return null;
        if (
          ts.isPropertyAccessExpression(callee) &&
          LOGGER.test(nameOf(callee.expression))
        )
          return null;
        return `call:${name || 'call'}`;
      }
      if (ts.isThrowStatement(parent)) return 'throw';
      if (ts.isReturnStatement(parent)) return 'return';
      if (ts.isArrowFunction(parent)) return 'return';
      if (ts.isVariableDeclaration(parent)) {
        const name = nameOf(parent.name);
        if (HIDDEN_NAMES.test(name) && !VISIBLE_NAMES.test(name)) return null;
        return `const:${name}`;
      }
      if (ts.isPropertyDeclaration(parent))
        return `const:${nameOf(parent.name)}`;
      if (ts.isStatement(parent)) return 'other';
    }
    return null;
  };

  const visitSentence = (children: readonly ts.JsxChild[]) => {
    // Split at children that are not part of a sentence.
    let run: ts.JsxChild[] = [];
    const flush = () => {
      const current = run;
      run = [];
      emitRun(current);
    };
    for (const child of children) {
      if (ts.isJsxText(child)) run.push(child);
      else if (ts.isJsxExpression(child)) {
        if (isSentencePart(child)) run.push(child);
        else {
          flush();
          ts.forEachChild(child, visit);
        }
      } else if (isInline(child)) run.push(child);
      else {
        flush();
        visit(child);
      }
    }
    flush();
  };

  const hasOwnText = (child: ts.JsxChild): boolean =>
    (ts.isJsxText(child) && LETTERS.test(child.text)) ||
    (ts.isJsxExpression(child) &&
      !!child.expression &&
      build(child.expression).some((text) =>
        LETTERS.test(text.replace(/\{\{\w+\}\}/g, ''))
      ));

  const emitRun = (run: readonly ts.JsxChild[]) => {
    if (run.length === 0) return;
    // Without loose text of its own, each inline child is its own text.
    if (!run.some(hasOwnText)) {
      for (const child of run) visit(child);
      return;
    }
    let variants = [''];
    const append = (child: ts.JsxChild) => {
      if (ts.isJsxText(child)) {
        variants = cross(variants, [jsxText(child.text)]);
      } else if (ts.isJsxExpression(child)) {
        if (!child.expression) return;
        variants = cross(variants, build(child.expression));
        visitNested(child.expression);
      } else if (ts.isJsxElement(child)) {
        visitAttributes(child.openingElement);
        variants = cross(variants, [OPEN]);
        child.children.forEach(append);
        variants = cross(variants, [CLOSE]);
      } else if (ts.isJsxSelfClosingElement(child) && !isIcon(child)) {
        variants = cross(variants, [VOID]);
      }
    };
    run.forEach(append);
    const first = run.find(
      (child) => !ts.isJsxText(child) || child.text.trim() !== ''
    );
    add(first ?? run[0], variants, 'jsx');
  };

  /** Strings inside a value of a sentence, such as call arguments. */
  const visitNested = (node: ts.Node) => {
    if (ts.isExpression(node) && holdsText(node)) {
      const inner = (n: ts.Node) => {
        if (isTextExpression(n)) {
          if (ts.isTemplateExpression(n))
            n.templateSpans.forEach((span) => visitNested(span.expression));
          return;
        }
        if (ts.isExpression(n) && !holdsText(n)) visit(n);
        else ts.forEachChild(n, inner);
      };
      inner(node);
    } else visit(node);
  };

  const visitAttributes = (
    node: ts.JsxOpeningElement | ts.JsxSelfClosingElement
  ) => ts.forEachChild(node.attributes, visit);

  function visit(node: ts.Node): void {
    if (ts.isJsxElement(node)) {
      visitAttributes(node.openingElement);
      visitSentence(node.children);
      return;
    }
    if (ts.isJsxFragment(node)) {
      visitSentence(node.children);
      return;
    }
    if (ts.isJsxText(node)) {
      add(node, [jsxText(node.text)], 'jsx');
      return;
    }
    if (ts.isExpression(node) && holdsText(node)) {
      const usage = usageOf(node);
      if (usage) {
        const decode = ts.isJsxAttribute(node.parent);
        const built = build(node);
        add(node, decode ? built.map(decodeEntities) : built, usage);
      }
      visitNested(node);
      return;
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return found;
};
