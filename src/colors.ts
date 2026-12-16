// Color math, the palette, and the choice of a color for a new project.

export interface PaletteColor {
  readonly name: string
  readonly hex: string
}

/** Colors that are easy to tell apart and dark enough for white text. */
export const PALETTE: readonly PaletteColor[] = [
  { name: 'Blue', hex: '#1f63c4' },
  { name: 'Orange', hex: '#b34700' },
  { name: 'Green', hex: '#1e7b34' },
  { name: 'Magenta', hex: '#a82d96' },
  { name: 'Gold', hex: '#866600' },
  { name: 'Teal', hex: '#00766c' },
  { name: 'Red', hex: '#b3261e' },
  { name: 'Violet', hex: '#7a3db8' },
  { name: 'Slate', hex: '#52606d' },
  { name: 'Brown', hex: '#6e4a33' },
  { name: 'Cyan', hex: '#00728f' },
  { name: 'Pink', hex: '#b82a5e' },
  { name: 'Olive', hex: '#5f7300' },
  { name: 'Navy', hex: '#1d3a6e' },
  { name: 'Forest', hex: '#1f4d33' },
  { name: 'Wine', hex: '#5c1f3a' }
]

type Rgb = readonly [number, number, number]

/** `#rgb` or `#rrggbb` (the `#` is optional) as lowercase `#rrggbb`; null for anything else. */
export function parseHex(text: string): string | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1].toLowerCase()
  if (!digits) return null
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`
}

/** The palette name of `hex`, or the hex itself for a custom color. */
export const nameOf = (hex: string): string => PALETTE.find((color) => color.hex === hex)?.name ?? hex

const toRgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** `from` moved `ratio` (0 to 1) of the way to `to`. */
export function mix(from: string, to: string, ratio: number): string {
  const a = toRgb(from)
  const b = toRgb(to)
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * ratio).toString(16).padStart(2, '0')).join('')}`
}

const linear = (hex: string): Rgb =>
  toRgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as unknown as Rgb

/** The WCAG contrast of two colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string): number => {
    const [r, g, b] = linear(hex)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Black or white, whichever reads better on `hex`. */
export const readableOn = (hex: string): string =>
  contrast(hex, '#ffffff') >= contrast(hex, '#000000') ? '#ffffff' : '#000000'

function oklab(hex: string): Rgb {
  const [r, g, b] = linear(hex)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  ]
}

/** How different two colors look (OKLab distance). */
export function distance(a: string, b: string): number {
  const x = oklab(a)
  const y = oklab(b)
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}

/**
 * The palette color for a project, given the colors of the other projects: the least used ones
 * first, and among those the one that looks least like any color in use. `avoid` is never picked.
 */
export function pickColor(used: readonly string[], avoid?: string): string {
  const candidates = PALETTE.map(({ hex }) => ({
    hex,
    uses: used.filter((other) => other === hex).length,
    nearest: Math.min(...used.filter((other) => other !== hex).map((other) => distance(hex, other)), Infinity)
  })).filter(({ hex }) => hex !== avoid)
  return candidates.reduce((best, next) =>
    next.uses < best.uses || (next.uses === best.uses && next.nearest > best.nearest) ? next : best
  ).hex
}
