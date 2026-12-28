// The Colorify panel: every project and folder worktree with its color. Opening a project shows the palette; the
// project of the focused workspace starts open. All changes go through the worker.
import { PALETTE, nameOf } from './colors'
import type { ColorifyState, ProjectColor } from './protocol'

const CSS = `
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; padding: 12px; background: var(--orca-background); color: var(--orca-foreground); font: 13px/1.4 var(--orca-font-sans, system-ui, sans-serif); }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; background: none; border: 0; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 2px; }
header { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-bottom: 8px; }
h2 { flex: 1; margin: 0; white-space: nowrap; font-size: 13px; font-weight: 600; }
.text { padding: 2px 6px; border-radius: 4px; color: var(--orca-muted-foreground); }
.text:hover { color: var(--orca-foreground); }
.project { border-radius: 6px; }
.project.active { background: var(--orca-secondary); }
.row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 8px; text-align: left; border-radius: 6px; }
.dot { width: 14px; height: 14px; flex: none; border-radius: 4px; border: 1px solid var(--orca-border); }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.note { color: var(--orca-muted-foreground); font-size: 12px; }
.editor { padding: 2px 8px 10px; }
.palette { display: grid; grid-template-columns: repeat(8, 1fr); gap: 6px; margin-bottom: 8px; }
.swatch { aspect-ratio: 1; padding: 0; border-radius: 5px; }
.swatch[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--orca-background), 0 0 0 4px var(--orca-foreground); }
.custom { display: flex; align-items: center; justify-content: space-between; }
.custom label { display: flex; align-items: center; gap: 6px; }
.custom input { width: 28px; height: 22px; padding: 0; border: 0; background: none; }
.error { color: var(--orca-destructive); }
`

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

document.head.append(element('style', { textContent: CSS }))
const root = document.body.appendChild(element('main'))

let state: ColorifyState | null = null
let error: string | null = null
/** The open project; undefined until the person opens or closes one: the active project is open. */
let opened: string | null | undefined

async function send(request: Promise<ColorifyState>): Promise<void> {
  try {
    state = await request
    error = null
  } catch (reason) {
    error = reason instanceof Error ? reason.message : String(reason)
  }
  render()
}

const setColor = (projectId: string, hex: string | null): Promise<void> =>
  send(orca.plugin.request('colorify.set', { projectId, hex }))

function editor(project: ProjectColor): HTMLElement {
  const palette = element('div', { className: 'palette' })
  for (const { name, hex } of PALETTE) {
    const others = state?.projects.filter(({ id, color }) => color === hex && id !== project.id) ?? []
    const swatch = element('button', {
      className: 'swatch',
      type: 'button',
      title: others.length ? `${name}, used by ${others.map((other) => other.name).join(', ')}` : name,
      onclick: () => void setColor(project.id, hex)
    })
    swatch.setAttribute('aria-label', swatch.title)
    swatch.setAttribute('aria-pressed', String(hex === project.color))
    swatch.dataset.focus = `${project.id} ${hex}`
    swatch.style.backgroundColor = hex
    palette.append(swatch)
  }
  const picker = element('input', { type: 'color', value: project.color ?? PALETTE[0].hex })
  // `change` and not `input`: it fires once, when the system color picker closes.
  picker.addEventListener('change', () => void setColor(project.id, picker.value))
  const custom = element('div', { className: 'custom' }, element('label', {}, picker, 'Custom color'))
  if (project.color) {
    custom.append(
      element('button', {
        className: 'text',
        type: 'button',
        textContent: 'Remove color',
        onclick: () => void setColor(project.id, null)
      })
    )
  }
  return element('div', { className: 'editor' }, palette, custom)
}

function projectItem(project: ProjectColor, activeId: string | null): HTMLElement {
  const active = project.id === activeId
  const open = opened === undefined ? active : opened === project.id
  const dot = element('span', { className: 'dot' })
  if (project.color) dot.style.backgroundColor = project.color
  const row = element(
    'button',
    {
      className: 'row',
      type: 'button',
      onclick: () => {
        opened = open ? null : project.id
        render()
      }
    },
    dot,
    element(
      'span',
      { className: 'name', title: project.name },
      project.name,
      ...(project.folder ? [element('span', { className: 'note', textContent: ' · folder worktree' })] : [])
    ),
    element('span', { className: 'note', textContent: project.color ? nameOf(project.color) : 'No color' })
  )
  row.setAttribute('aria-expanded', String(open))
  row.dataset.focus = project.id
  const item = element('div', { className: active ? 'project active' : 'project' }, row)
  if (open) item.append(editor(project))
  return item
}

function render(): void {
  const focus = (document.activeElement as HTMLElement | null)?.dataset.focus
  root.replaceChildren()
  if (error) root.append(element('p', { className: 'error', textContent: error }))
  if (state) {
    const { activeId, projects, mode, area } = state
    const toggle = element('button', {
      className: 'text',
      type: 'button',
      textContent: mode === 'dark' ? 'Use light mode' : 'Use dark mode',
      onclick: () => void send(orca.plugin.request('colorify.toggleMode'))
    })
    toggle.dataset.focus = 'mode'
    const areaToggle = element('button', {
      className: 'text',
      type: 'button',
      textContent: area === 'window' ? 'Color only sidebar' : 'Color whole frame',
      onclick: () => void send(orca.plugin.request('colorify.toggleArea'))
    })
    areaToggle.dataset.focus = 'area'
    root.append(element('header', {}, element('h2', { textContent: 'Project colors' }), areaToggle, toggle))
    // The active project first, then by name.
    const sorted = [...projects].sort(
      (a, b) => Number(b.id === activeId) - Number(a.id === activeId) || a.name.localeCompare(b.name)
    )
    root.append(...sorted.map((project) => projectItem(project, activeId)))
  } else if (!error) {
    root.append(element('p', { className: 'note', textContent: 'Loading projects…' }))
  }
  // A redraw replaces the buttons, so the keyboard focus goes back to the same one.
  if (focus) {
    const buttons = Array.from(root.querySelectorAll<HTMLElement>('[data-focus]'))
    buttons.find((button) => button.dataset.focus === focus)?.focus()
  }
}

orca.plugin.on('colorify.changed', (next) => {
  if (next.activeId !== state?.activeId) opened = undefined
  state = next
  error = null
  render()
})

render()
void send(orca.plugin.request('colorify.state'))
