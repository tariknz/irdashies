import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { listAppSource, namespacesOf } from './english-areas';
import {
  extractVisibleText,
  normalizeValue,
  type VisibleText,
} from './english-extract';

/** The text of one source file. */
export interface SourceFile {
  file: string;
  source: string;
  /** Translation files its text belongs to, besides `common`. */
  namespaces: readonly string[];
  /** Its texts. The coverage script wants a key for each one shown. */
  visible: readonly VisibleText[];
  /** Every string that could be shown, in normal form, down to single words. */
  strings: ReadonlySet<string>;
  /** Translation keys the file already reads. */
  usedKeys: readonly KeyUse[];
}

export interface KeyUse {
  text: string;
  /** The key is built from this start and a value. */
  prefix: boolean;
  /** The file named before the key, as in `common:units.laps`. */
  namespace?: string;
}

/** `common:units.laps` is the key `units.laps` of `common`. */
const splitKey = (text: string): Pick<KeyUse, 'text' | 'namespace'> => {
  const named = /^([\w/-]+):(.*)$/.exec(text);
  return named ? { namespace: named[1], text: named[2] } : { text };
};

/**
 * Keys a converted file reads: any string shaped like `place.name`, or the
 * argument of a translation call. A key that is read no longer needs its
 * wording in the source.
 */
const findUsedKeys = (sourceFile: ts.SourceFile): KeyUse[] => {
  const used: KeyUse[] = [];
  const isKeyPlace = (node: ts.Node): boolean => {
    const { parent } = node;
    if (ts.isJsxAttribute(parent)) return parent.name.getText() === 'i18nKey';
    if (ts.isJsxExpression(parent)) return isKeyPlace(parent);
    return (
      ts.isCallExpression(parent) &&
      parent.arguments[0] === node &&
      /(^|\.)(t|translate)$/.test(parent.expression.getText())
    );
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) &&
      (/^([\w/-]+:)?[\w-]+(\.[\w-]+)+$/.test(node.text) || isKeyPlace(node))
    )
      used.push({ ...splitKey(node.text), prefix: false });
    if (ts.isTemplateExpression(node) && isKeyPlace(node)) {
      const start = splitKey(node.head.text);
      if (start.text.includes('.')) used.push({ ...start, prefix: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return used;
};

export const readSource = (
  file: string,
  source: string,
  namespaces: readonly string[] = namespacesOf(file)
): SourceFile => {
  const visible = extractVisibleText(file, source);
  const strings = new Set(
    visible.flatMap(({ variants }) => variants.map(normalizeValue))
  );
  const syntax = visible[0]?.node.getSourceFile();
  return {
    file,
    source,
    namespaces,
    visible,
    strings,
    usedKeys: findUsedKeys(
      syntax ?? ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    ),
  };
};

export const readAppSource = (root: string): SourceFile[] =>
  listAppSource(root).map((file) =>
    readSource(file, readFileSync(join(root, file), 'utf8'))
  );
