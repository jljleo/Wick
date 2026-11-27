import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');

function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function parseRootTokens(css: string): Record<string, string> {
  const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const tokens: Record<string, string> = {};
  for (const match of rootBlock.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[match[1]!] = match[2]!.toLowerCase();
  }
  return tokens;
}

function parseDesignMarkdownColors(markdown: string): Record<string, string> {
  const frontmatter = markdown.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
  const colorsSection = frontmatter.match(/colors:\n([\s\S]*?)\ntypography:/)?.[1] ?? '';
  const tokens: Record<string, string> = {};
  for (const match of colorsSection.matchAll(/^\s+([a-z0-9-]+):\s*"(#[0-9a-fA-F]{6})"/gm)) {
    tokens[match[1]!] = match[2]!.toLowerCase();
  }
  return tokens;
}

describe('Design tokens WCAG AA contrast and placeholder hygiene', () => {
  const baseCss = readFileSync(resolve(root, 'src/renderer/styles/base.css'), 'utf8');
  const workspaceCss = readFileSync(resolve(root, 'src/renderer/styles/visual-workspace.css'), 'utf8');
  const designMd = readFileSync(resolve(root, 'DESIGN.md'), 'utf8');
  const cssTokens = parseRootTokens(baseCss);
  const designColors = parseDesignMarkdownColors(designMd);

  it('keeps DESIGN.md frontmatter color tokens synced with base.css :root', () => {
    for (const [key, value] of Object.entries(designColors)) {
      expect(cssTokens[key], `token ${key}`).toBe(value);
    }
  });

  it('meets WCAG AA (>= 4.5:1) for all semantic text-on-surface token pairings', () => {
    const pairings: Array<[string, string, string]> = [
      ['--muted on --white', cssTokens.muted!, cssTokens.white!],
      ['--muted on --paper', cssTokens.muted!, cssTokens.paper!],
      ['--muted on --rail', cssTokens.muted!, cssTokens.rail!],
      ['--muted on --neutral-bg', cssTokens.muted!, cssTokens['neutral-bg']!],
      ['--muted on idle badge', cssTokens.muted!, '#f3f2f8'],
      ['--placeholder on --white', cssTokens.placeholder!, cssTokens.white!],
      ['--placeholder on --paper', cssTokens.placeholder!, cssTokens.paper!],
      ['--ink-soft on --white', cssTokens['ink-soft']!, cssTokens.white!],
      ['--ink-soft on --paper', cssTokens['ink-soft']!, cssTokens.paper!],
      ['--ink-soft on badge neutral', cssTokens['ink-soft']!, '#ecebf5'],
      ['--warning on --warning-bg', cssTokens.warning!, cssTokens['warning-bg']!],
      ['--warning on paused status', cssTokens.warning!, '#fdf5ea'],
      ['--warning on pending badge', cssTokens.warning!, '#fffdf9'],
      ['--danger on --error-bg', cssTokens.danger!, cssTokens['error-bg']!],
      ['--danger on inline alert', cssTokens.danger!, '#fdf0f2'],
      ['--danger on --white', cssTokens.danger!, cssTokens.white!],
      ['--success on --success-bg', cssTokens.success!, cssTokens['success-bg']!],
      ['--success on live status', cssTokens.success!, '#ebf8f2'],
      ['--primary-hover on --primary-soft', cssTokens['primary-hover']!, cssTokens['primary-soft']!],
      ['--primary on --white', cssTokens.primary!, cssTokens.white!],
      ['--disabled-fg on --disabled-bg', cssTokens['disabled-fg']!, cssTokens['disabled-bg']!],
    ];

    for (const [label, fg, bg] of pairings) {
      const ratio = contrastRatio(fg, bg);
      expect(ratio, `${label} (${fg} on ${bg}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('reserves --faint for decorative icons only and never uses it on placeholders or status text', () => {
    for (const css of [baseCss, workspaceCss]) {
      const placeholderMatches = [...css.matchAll(/::placeholder\s*\{[^}]*\}/g)].map(match => match[0]);
      for (const rule of placeholderMatches) {
        expect(rule).not.toContain('--faint');
      }
      expect(css).not.toContain('#d35363');
      expect(css).not.toContain('#ba761b');
      expect(css).not.toContain('#87879f');
      expect(css).not.toContain('#1a9a65');
    }
  });
});
