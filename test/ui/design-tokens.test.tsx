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

describe('Design tokens WCAG AA contrast, typography, 4px grid, and neutral palette hygiene', () => {
  const baseCss = readFileSync(resolve(root, 'src/renderer/styles/base.css'), 'utf8');
  const workspaceCss = readFileSync(resolve(root, 'src/renderer/styles/visual-workspace.css'), 'utf8');
  const appCss = readFileSync(resolve(root, 'src/renderer/styles/app.css'), 'utf8');
  const popupHtml = readFileSync(resolve(root, 'extensions/chromium/popup.html'), 'utf8');
  const designMd = readFileSync(resolve(root, 'DESIGN.md'), 'utf8');
  const cssTokens = parseRootTokens(baseCss);
  const designColors = parseDesignMarkdownColors(designMd);

  it('keeps DESIGN.md frontmatter color tokens synced with base.css :root and pure neutral baseline', () => {
    for (const [key, value] of Object.entries(designColors)) {
      expect(cssTokens[key], `token ${key}`).toBe(value);
    }
    expect(cssTokens.ink).toBe('#181818');
    expect(cssTokens.muted).toBe('#6a6a6a');
    expect(cssTokens.paper).toBe('#f5f5f7');
    expect(cssTokens.rail).toBe('#f5f5f7');
    expect(cssTokens['disabled-bg']).toBe('#ededed');
    expect(cssTokens['disabled-fg']).toBe('#6a6a6a');
  });

  it('declares bundled Geist font stack with PingFang SC fallback in base.css and popup.html', () => {
    expect(baseCss).toContain("font-family: 'Geist'");
    expect(baseCss).toContain('@fontsource-variable/geist/files/');
    expect(baseCss).toMatch(/font-family:\s*"Geist",\s*"PingFang SC",\s*system-ui,\s*sans-serif/);
    expect(popupHtml).toMatch(/font-family:\s*"Geist",\s*"PingFang SC",\s*system-ui,\s*sans-serif/);
    const rootBlock = baseCss.match(/:root\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rootBlock, ':root must keep 1rem = 16px for Tailwind v4 scaling').not.toMatch(/font-size\s*:/);
  });

  it('meets WCAG AA (>= 4.5:1) for all semantic text-on-surface token pairings', () => {
    const pairings: Array<[string, string, string]> = [
      ['--ink on --white', cssTokens.ink!, cssTokens.white!],
      ['--ink on --paper', cssTokens.ink!, cssTokens.paper!],
      ['--muted on --white', cssTokens.muted!, cssTokens.white!],
      ['--muted on --paper', cssTokens.muted!, cssTokens.paper!],
      ['--muted on --rail', cssTokens.muted!, cssTokens.rail!],
      ['--muted on --neutral-bg', cssTokens.muted!, cssTokens['neutral-bg']!],
      ['--placeholder on --white', cssTokens.placeholder!, cssTokens.white!],
      ['--placeholder on --paper', cssTokens.placeholder!, cssTokens.paper!],
      ['--ink-soft on --white', cssTokens['ink-soft']!, cssTokens.white!],
      ['--ink-soft on --paper', cssTokens['ink-soft']!, cssTokens.paper!],
      ['--warning on --warning-bg', cssTokens.warning!, cssTokens['warning-bg']!],
      ['--warning on --white', cssTokens.warning!, cssTokens.white!],
      ['--danger on --error-bg', cssTokens.danger!, cssTokens['error-bg']!],
      ['--danger on --white', cssTokens.danger!, cssTokens.white!],
      ['--success on --success-bg', cssTokens.success!, cssTokens['success-bg']!],
      ['--success on --white', cssTokens.success!, cssTokens.white!],
      ['--primary-hover on --primary-soft', cssTokens['primary-hover']!, cssTokens['primary-soft']!],
      ['--primary on --white', cssTokens.primary!, cssTokens.white!],
      ['--disabled-fg on --disabled-bg', cssTokens['disabled-fg']!, cssTokens['disabled-bg']!],
      ['island warn #fff8eb on #8a560e', '#fff8eb', '#8a560e'],
    ];

    for (const [label, fg, bg] of pairings) {
      const ratio = contrastRatio(fg, bg);
      expect(ratio, `${label} (${fg} on ${bg}) = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('removes legacy purple-tinted neutrals and faint placeholder colors across stylesheets', () => {
    for (const css of [baseCss, workspaceCss, appCss, popupHtml]) {
      const placeholderMatches = [...css.matchAll(/::placeholder\s*\{[^}]*\}/g)].map(match => match[0]);
      for (const rule of placeholderMatches) {
        expect(rule).not.toContain('--faint');
      }
      for (const legacyHex of [
        '#f8f8fd', '#fcfbff', '#24223c', '#64627c', '#e9e8f1', '#ecebf5', '#f4f3fa',
        '#d35363', '#ba761b', '#87879f', '#1a9a65',
      ]) {
        expect(css.toLowerCase()).not.toContain(legacyHex);
      }
    }
  });

  it('enforces strict 4px spacing grid, 8px-40px radii, and >= 14px font sizes across stylesheets', () => {
    const spacingPropRe = /^(padding|margin|gap|row-gap|column-gap)(?:-(top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?$/;
    for (const [name, content] of [
      ['base.css', baseCss],
      ['app.css', appCss],
      ['visual-workspace.css', workspaceCss],
      ['popup.html', popupHtml],
    ] as const) {
      const stripped = content.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, ' '));
      const violations: string[] = [];
      for (const match of stripped.matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/g)) {
        const lineNum = stripped.slice(0, match.index ?? 0).split('\n').length;
        const prop = match[1]!.trim();
        const val = match[2]!.trim();
        if (spacingPropRe.test(prop)) {
          for (const pxMatch of val.matchAll(/(-?\d+(?:\.\d+)?)px/g)) {
            const px = Number.parseFloat(pxMatch[1]!);
            if (px !== 0 && Math.abs(px % 4) > 1e-6) {
              violations.push(`${name}:${lineNum} non-4px spacing ${prop}: ${val}`);
            }
          }
        }
        if (prop.includes('border') && prop.includes('radius')) {
          for (const pxMatch of val.matchAll(/(\d+(?:\.\d+)?)px/g)) {
            const px = Number.parseFloat(pxMatch[1]!);
            if (px !== 0 && (px < 8 || px > 40)) {
              violations.push(`${name}:${lineNum} radius out of [8,40]: ${prop}: ${val}`);
            }
          }
        }
        if (prop === 'font-size') {
          for (const pxMatch of val.matchAll(/(\d+(?:\.\d+)?)px/g)) {
            const px = Number.parseFloat(pxMatch[1]!);
            if (px < 14) {
              violations.push(`${name}:${lineNum} font-size < 14px: ${val}`);
            }
          }
        }
      }
      expect(violations, `${name} CSS constraints`).toEqual([]);
    }
  });
});
