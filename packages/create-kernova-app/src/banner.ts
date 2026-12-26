/**
 * The installer's wordmark: KERNOVA in block letters, shaded cyan to indigo to violet in terminals
 * that show 24-bit colour (Windows Terminal, iTerm2, VS Code, most Linux ones), cyan in others. A
 * narrow terminal (under 64 columns) gets the one-line mark.
 */
import pc from 'picocolors';

const LETTERS: Record<string, string[]> = {
  K: ['██╗  ██╗', '██║ ██╔╝', '█████╔╝ ', '██╔═██╗ ', '██║  ██╗', '╚═╝  ╚═╝'],
  E: ['███████╗', '██╔════╝', '█████╗  ', '██╔══╝  ', '███████╗', '╚══════╝'],
  R: ['██████╗ ', '██╔══██╗', '██████╔╝', '██╔══██╗', '██║  ██║', '╚═╝  ╚═╝'],
  N: ['███╗   ██╗', '████╗  ██║', '██╔██╗ ██║', '██║╚██╗██║', '██║ ╚████║', '╚═╝  ╚═══╝'],
  O: [' ██████╗ ', '██╔═══██╗', '██║   ██║', '██║   ██║', '╚██████╔╝', ' ╚═════╝ '],
  V: ['██╗   ██╗', '██║   ██║', '██║   ██║', '╚██╗ ██╔╝', ' ╚████╔╝ ', '  ╚═══╝  '],
  A: [' █████╗ ', '██╔══██╗', '███████║', '██╔══██║', '██║  ██║', '╚═╝  ╚═╝'],
};

/** Cyan (#22d3ee), indigo (#818cf8), violet (#c084fc) */
const STOPS: Array<[number, number, number]> = [[34, 211, 238], [129, 140, 248], [192, 132, 252]];

export function wordmark(word = 'KERNOVA'): string[] {
  const rows = ['', '', '', '', '', ''];
  for (const letter of word) LETTERS[letter].forEach((part, i) => { rows[i] += part; });
  return rows;
}

function colourAt(t: number): [number, number, number] {
  const scaled = t * (STOPS.length - 1);
  const i = Math.min(Math.floor(scaled), STOPS.length - 2);
  const f = scaled - i;
  return STOPS[i].map((c, k) => Math.round(c + (STOPS[i + 1][k] - c) * f)) as [number, number, number];
}

export function trueColour(env: NodeJS.ProcessEnv = process.env): boolean {
  return pc.isColorSupported && (/truecolor|24bit/i.test(env.COLORTERM ?? '') || Boolean(env.WT_SESSION) || env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'iTerm.app');
}

/** Each column shaded along the gradient; plain cyan without 24-bit colour */
export function shade(rows: string[], rgb = trueColour()): string[] {
  if (!pc.isColorSupported) return rows;
  if (!rgb) return rows.map(row => pc.cyan(row));
  const width = Math.max(...rows.map(r => [...r].length));
  return rows.map(row => [...row].map((ch, x) => {
    if (ch === ' ') return ch;
    const [r, g, b] = colourAt(width > 1 ? x / (width - 1) : 0);
    return `\x1b[38;2;${r};${g};${b}m${ch}`;
  }).join('') + '\x1b[39m');
}

/** The wordmark, or the one-line mark when the terminal is narrow */
export function banner(columns = process.stdout.columns ?? 80): string {
  if (columns < 64) return `  ${pc.bold(pc.cyan('◆ KERNOVA'))}`;
  return shade(wordmark()).map(row => `  ${row}`).join('\n');
}
