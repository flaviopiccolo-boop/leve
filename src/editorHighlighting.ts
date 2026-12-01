import { HighlightStyle } from '@codemirror/language';
import { tagHighlighter, tags } from '@lezer/highlight';

const styles = [
  { tag: tags.keyword, color: '--syntax-keyword' },
  { tag: tags.string, color: '--syntax-string' },
  { tag: [tags.number, tags.bool, tags.null], color: '--syntax-number' },
  { tag: tags.comment, color: '--syntax-comment', fontStyle: 'italic' },
  { tag: tags.function(tags.variableName), color: '--syntax-function' },
  { tag: tags.typeName, color: '--syntax-type' },
  { tag: tags.propertyName, color: '--syntax-property' },
  { tag: tags.operator, color: '--text' },
  { tag: tags.heading, color: '--accent', fontWeight: '600' },
];

export const editorHighlighting = HighlightStyle.define(styles.map(style => ({ ...style, color: `var(${style.color})` })));
export const minimapHighlighting = tagHighlighter(styles.map(({ tag, color }) => ({ tag, class: color })));
export const syntaxColorPrecedence = styles.map(({ color }) => color).reverse();
