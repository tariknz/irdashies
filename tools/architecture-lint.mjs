import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('../src/frontend/', import.meta.url));
const components = join(frontend, 'components');

function widgetOf(file) {
  const path = relative(components, file);
  if (isAbsolute(path) || path.startsWith('..' + sep)) return;
  const [name] = path.split(sep);
  if (existsSync(join(components, name, 'widget.ts'))) return name;
}

const widgetImports = {
  meta: {
    schema: [],
    messages: {
      cross:
        'Move shared logic out of widget {{owner}} before importing it here.',
    },
  },
  create(context) {
    const file = context.filename;
    const widget = widgetOf(file);
    if (!widget) return {};
    const check = (node) => {
      const spec = node.source?.value;
      if (typeof spec !== 'string') return;
      let target;
      if (spec.startsWith('.')) target = resolve(dirname(file), spec);
      else if (spec.startsWith('@irdashies/frontend/'))
        target = resolve(frontend, spec.slice('@irdashies/frontend/'.length));
      else return;
      const owner = widgetOf(target);
      if (owner && owner !== widget)
        context.report({ node, messageId: 'cross', data: { owner } });
    };
    return {
      ImportDeclaration: check,
      ImportExpression: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};

const asyncStorage = {
  meta: {
    schema: [],
    messages: { sync: 'Use node:fs/promises for storage I/O.' },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (
          !['fs', 'node:fs'].includes(node.source.value) ||
          node.importKind === 'type'
        )
          return;
        for (const spec of node.specifiers) {
          if (spec.importKind === 'type') continue;
          if (spec.type === 'ImportSpecifier') {
            if (spec.imported.name?.endsWith('Sync'))
              context.report({ node: spec, messageId: 'sync' });
            continue;
          }
          for (const variable of context.sourceCode.getDeclaredVariables(
            spec
          )) {
            for (const ref of variable.references) {
              const member = ref.identifier.parent;
              if (member.type !== 'MemberExpression') continue;
              const method = member.computed
                ? member.property.value
                : member.property.name;
              if (typeof method === 'string' && method.endsWith('Sync'))
                context.report({ node: member, messageId: 'sync' });
            }
          }
        }
      },
    };
  },
};

const plainUiText = {
  meta: {
    schema: [],
    messages: { emoji: 'Use a Phosphor icon for graphical UI labels.' },
  },
  create(context) {
    const check = (node, text) => {
      if (
        typeof text === 'string' &&
        /[\p{Emoji_Presentation}\uFE0F\u20E3]/u.test(text)
      )
        context.report({ node, messageId: 'emoji' });
    };
    return {
      JSXText: (node) => check(node, node.value),
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
    };
  },
};

export default {
  rules: {
    'widget-imports': widgetImports,
    'async-storage': asyncStorage,
    'plain-ui-text': plainUiText,
  },
};
