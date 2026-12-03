/**
 * design/tokens.json (Equipass design system) -> src/generated/tokens.css
 * Light theme on :root, dark theme on [data-theme="dark"].
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const t = JSON.parse(readFileSync(join(root, 'design/tokens.json'), 'utf8'));

const light: string[] = [];
const dark: string[] = [];
const themes: string[] = t.color.themes.map((th: { id: string }) => th.id);

const resolveAlias = (v: string) => (/^\{.+\}$/.test(v) ? `var(--${v.slice(1, -1)})` : v);

for (const tok of t.color.tokens) {
  const v = typeof tok.value === 'string' ? { [themes[0]]: tok.value } : tok.value;
  light.push(`  --${tok.name}: ${resolveAlias(v.light ?? v[themes[0]])};`);
  if (v.dark && v.dark !== v.light) dark.push(`  --${tok.name}: ${resolveAlias(v.dark)};`);
}
for (const [family, body] of Object.entries<any>(t)) {
  if (['color', 'type', 'name', 'version', 'meta'].includes(family)) continue;
  if (body && Array.isArray(body.tokens)) {
    for (const tok of body.tokens) light.push(`  --${tok.name}: ${tok.value};`);
  }
}
for (const [name, stack] of Object.entries<string>(t.type.families)) light.push(`  --font-${name}: ${stack};`);

const css = `/* Equipass — generated from design/tokens.json by scripts/build-tokens-css.ts. Do not edit. */
:root {
${light.join('\n')}
}
[data-theme="dark"] {
${dark.join('\n')}
}
`;
mkdirSync(join(root, 'src/generated'), { recursive: true });
writeFileSync(join(root, 'src/generated/tokens.css'), css);
console.log(`tokens.css: ${light.length} variables, ${dark.length} dark overrides`);
