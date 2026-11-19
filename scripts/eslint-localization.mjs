// Guard product copy while leaving protocol identifiers and operational logs alone.
const localization = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      inline: 'Move user-facing copy into a locale translation file and reference its key.',
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: 'inline' });
    const checkRenderedExpression = (node) => {
      if (!node) return;
      if (node.type === 'Literal' && typeof node.value === 'string' && node.value.trim())
        report(node);
      if (node.type === 'TemplateLiteral' && node.quasis.some((part) => part.value.raw.trim()))
        report(node);
      if (node.type === 'ConditionalExpression') {
        checkRenderedExpression(node.consequent);
        checkRenderedExpression(node.alternate);
      }
      if (node.type === 'LogicalExpression') checkRenderedExpression(node.right);
    };
    return {
      JSXExpressionContainer(node) {
        if (
          node.parent.type !== 'JSXAttribute' ||
          ['title', 'alt', 'placeholder', 'aria-label', 'aria-description'].includes(
            node.parent.name.name,
          )
        )
          checkRenderedExpression(node.expression);
      },
      JSXText(node) {
        if (node.value.trim()) report(node);
      },
      JSXAttribute(node) {
        if (
          ['title', 'alt', 'placeholder', 'aria-label', 'aria-description'].includes(
            node.name.name,
          ) &&
          node.value?.type === 'Literal' &&
          node.value.value
        )
          report(node.value);
      },
      Literal(node) {
        if (typeof node.value === 'string' && /\p{Script=Arabic}/u.test(node.value)) report(node);
      },
      TemplateElement(node) {
        if (/\p{Script=Arabic}/u.test(node.value.raw)) report(node);
      },
    };
  },
};

export default { rules: { 'no-inline-copy': localization } };
