// Builds the theme texts `appearance.apply` takes: Orca's default theme with the window frame
// (tab bar, sidebar, dividers), or only the sidebar, in the project color. The approach is adapted from Tint.
import { APP_TOKENS, TERMINAL_COLORS, type Mode } from './base-themes'
import { contrast, mix, readableOn } from './colors'

export type { Mode } from './base-themes'

/**
 * How much of the window takes the color. Orca's app rail has no color of its own: it always
 * follows the sidebar, so there is no area for the rail alone.
 */
export type Area = 'window' | 'sidebar'

export interface Appearance {
  readonly app: string
  readonly terminal: string
}

/** Orca drops a text color and its surface below this contrast. */
const MIN_TEXT = 4.5

/**
 * `from` mixed toward `to` from `start` percent on, in 1% steps toward `end`, until `against`
 * has at least `minimum` contrast on it.
 */
function mixUntil(from: string, to: string, start: number, end: number, against: string, minimum = MIN_TEXT): string {
  const step = end > start ? 1 : -1
  for (let percent = start; percent !== end; percent += step) {
    const value = mix(from, to, percent / 100)
    if (contrast(value, against) >= minimum) return value
  }
  return mix(from, to, end / 100)
}

/** The sidebar's own tokens. The tabs, the dividers and the content keep Orca's colors. */
function sidebarTokens(color: string, mode: Mode): Record<string, string> {
  const base = APP_TOKENS[mode]
  const dark = mode === 'dark'
  const text = base['--worktree-sidebar-foreground']
  const toText = dark ? '#ffffff' : '#000000'
  const surface = mixUntil(dark ? base['--worktree-sidebar'] : '#ffffff', color, dark ? 30 : 18, 0, text)
  const divider = mix(surface, toText, 0.14)
  return {
    '--worktree-sidebar': surface,
    '--worktree-sidebar-active': mixUntil(surface, color, dark ? 50 : 25, 0, text),
    '--worktree-sidebar-accent': mixUntil(surface, toText, 5, 0, text),
    '--worktree-sidebar-section-divider': divider,
    '--worktree-sidebar-ring': mixUntil(surface, toText, 34, 100, surface, 2),
    '--worktree-sidebar-active-border': color,
    '--worktree-sidebar-border': divider
  }
}

function windowTokens(color: string, mode: Mode): Record<string, string> {
  const base = APP_TOKENS[mode]
  const dark = mode === 'dark'
  const text = base['--worktree-sidebar-foreground']
  const toText = dark ? '#ffffff' : '#000000'
  // Light mode shows a pale shade of the color, so the dark text stays readable on it.
  const bar = dark ? color : mix('#ffffff', color, 0.35)
  const sidebar = sidebarTokens(color, mode)
  const surface = sidebar['--worktree-sidebar']
  const barText = readableOn(bar)
  // A pale custom color cannot hold white text, so its active tab takes the color's own text.
  const whiteTab = dark && contrast(bar, '#ffffff') >= MIN_TEXT
  const tab = dark ? (whiteTab ? mix(surface, base['--background'], 0.5) : mixUntil(bar, barText, 15, 0, barText)) : '#ffffff'
  const tabText = dark ? (whiteTab ? '#ffffff' : barText) : text
  return {
    ...sidebar,
    '--tab-bar': bar,
    '--tab-inactive': bar,
    '--tab-inactive-foreground': mixUntil(bar, barText, 80, 100, bar),
    '--tab-active': tab,
    '--tab-active-foreground': tabText,
    '--tab-active-indicator': mixUntil(color, tabText, dark ? 40 : 0, 100, tab, 3),
    '--sidebar-border': bar,
    '--worktree-sidebar-border': bar,
    '--split-divider': bar,
    '--split-divider-hover': mix(color, toText, 0.25)
  }
}

/** The theme for `color` on `area` in `mode`; with no color, Orca's plain default theme. */
export function buildAppearance(color: string | null, mode: Mode, area: Area = 'window'): Appearance {
  const colored = area === 'sidebar' ? sidebarTokens : windowTokens
  const tokens = { ...APP_TOKENS[mode], ...(color ? colored(color, mode) : {}) }
  return {
    app: JSON.stringify({ schemaVersion: 1, base: mode, tokens }),
    terminal: JSON.stringify({ schemaVersion: 1, mode, terminal: TERMINAL_COLORS[mode] })
  }
}
