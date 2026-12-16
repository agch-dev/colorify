// Colorify's worker. It keeps one color per PROJECT and paints Orca's window with the color of
// the focused workspace's project, so every worktree of a project looks the same. A project gets
// its color the first time one of its workspaces is focused, and keeps it.
import type { OrcaWorkerApi } from 'orca/worker'
import { nameOf, parseHex, pickColor } from './colors'
import type { ColorifyState, ProjectColor } from './protocol'
import { buildAppearance, type Mode } from './theme'

/** `{ [projectId]: '#rrggbb' | null }`; null: the person removed the color, so assign none. */
const COLORS_KEY = 'colors'
const MODE_KEY = 'mode'
const NO_PROJECT = 'Colorify: the focused workspace belongs to no project.'

type Colors = Record<string, string | null>
interface Project {
  readonly id: string
  readonly name: string
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code
const invalidParams = (message: string): Error => Object.assign(new Error(message), { code: 'invalid_params' })

async function readColors(orca: OrcaWorkerApi): Promise<Colors> {
  const saved = await orca.storage.get(COLORS_KEY)
  const colors: Colors = {}
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [id, value] of Object.entries(saved)) {
      const hex = typeof value === 'string' ? parseHex(value) : null
      if (hex || value === null) colors[id] = hex
    }
  }
  return colors
}

const readMode = async (orca: OrcaWorkerApi): Promise<Mode> =>
  (await orca.storage.get(MODE_KEY)) === 'light' ? 'light' : 'dark'

/** The colors in use by projects other than `projectId`. */
const usedByOthers = (colors: Colors, projectId: string): string[] =>
  Object.entries(colors).flatMap(([id, hex]) => (hex && id !== projectId ? [hex] : []))

export default function activate(orca: OrcaWorkerApi): void {
  /** The workspace of the newest `workspace.changed`; null when none is focused. */
  let focused: string | null = null
  /** A workspace never moves to another project, so each one is looked up once. */
  const projectOfWorkspace = new Map<string, Project | null>()
  let painted = ''
  let status = ''
  let posted = ''

  // Everything that reads or writes colors runs one at a time, so no change overwrites another.
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work)
    queue = run.catch(() => undefined)
    return run
  }

  /**
   * The project of a workspace. Its id says nothing about the project, and its name is the
   * worktree's, so Orca's workspace list is the only source.
   */
  async function projectOf(workspaceId: string | null): Promise<Project | null> {
    if (!workspaceId) return null
    const known = projectOfWorkspace.get(workspaceId)
    if (known !== undefined) return known
    const { workspaces } = await orca.host.call('workspace.list', {})
    const row = workspaces.find(({ id }) => id === workspaceId)
    // Not listed yet (just created): no answer to remember, the next event asks again.
    if (!row) return null
    const project = row.projectId ? { id: row.projectId, name: row.project ?? row.name } : null
    projectOfWorkspace.set(workspaceId, project)
    return project
  }

  /** The color of `project`, assigned and saved now if it never had one. */
  async function colorOf(project: Project | null): Promise<string | null> {
    if (!project) return null
    const colors = await readColors(orca)
    if (project.id in colors) return colors[project.id]
    const hex = pickColor(usedByOthers(colors, project.id))
    await orca.storage.set(COLORS_KEY, { ...colors, [project.id]: hex })
    return hex
  }

  async function applyAppearance(color: string | null, mode: Mode): Promise<void> {
    const key = `${mode} ${color}`
    if (key === painted) return
    for (let attempt = 1; ; attempt += 1) {
      const { revision } = await orca.host.call('appearance.read')
      try {
        await orca.host.call('appearance.apply', { expectedRevision: revision, ...buildAppearance(color, mode) })
        painted = key
        return
      } catch (error) {
        // Something else changed the appearance between the read and the apply: read again once.
        if (codeOf(error) !== 'conflict' || attempt === 2) throw error
      }
    }
  }

  async function showStatus(project: Project | null, color: string | null): Promise<void> {
    const text = `● ${project?.name ?? 'Colorify'}`
    const tooltip = `${color ? `Project color: ${nameOf(color)}` : 'No project color'}. Click to open the right sidebar.`
    if (status === text + tooltip) return
    await orca.host.call('statusBar.update', {
      id: 'project',
      text,
      tooltip,
      tone: color ? 'accent' : 'neutral',
      visible: true
    })
    status = text + tooltip
  }

  async function stateNow(): Promise<ColorifyState> {
    const active = await projectOf(focused)
    const colors = await readColors(orca)
    const mode = await readMode(orca)
    const listed = await orca.host.call('project.list', {})
    // The same project can be listed once per host.
    const projects = new Map<string, ProjectColor>()
    for (const { id, name, hidden } of listed.projects) {
      if (!hidden || id === active?.id) projects.set(id, { id, name, color: colors[id] ?? null })
    }
    if (active && !projects.has(active.id)) {
      projects.set(active.id, { ...active, color: colors[active.id] ?? null })
    }
    return { activeId: active?.id ?? null, projects: [...projects.values()], mode }
  }

  /** Makes the window, the status bar and the open panels match what is saved. */
  async function refresh(): Promise<ColorifyState> {
    const project = await projectOf(focused)
    const color = await colorOf(project)
    try {
      await applyAppearance(color, await readMode(orca))
    } catch (error) {
      orca.log(`Could not apply the color: ${messageOf(error)}`)
    }
    try {
      await showStatus(project, color)
    } catch (error) {
      orca.log(`Could not update the status bar: ${messageOf(error)}`)
    }
    const state = await stateNow()
    const text = JSON.stringify(state)
    if (text !== posted) {
      orca.panels.post('colorify.changed', state)
      posted = text
    }
    return state
  }

  /** A command or panel request can arrive before the first event, so it asks for the focus. */
  const withFocus = <T>(work: () => Promise<T>): Promise<T> =>
    serial(async () => {
      focused = (await orca.host.call('workspace.readContext'))?.workspaceId ?? null
      return work()
    })

  async function save(projectId: string, hex: string | null): Promise<void> {
    await orca.storage.set(COLORS_KEY, { ...(await readColors(orca)), [projectId]: hex })
  }

  async function toggleMode(): Promise<ColorifyState> {
    await orca.storage.set(MODE_KEY, (await readMode(orca)) === 'dark' ? 'light' : 'dark')
    return refresh()
  }

  orca.events.on('workspace.changed', async ({ context }) => {
    const workspaceId = context?.workspaceId ?? null
    focused = workspaceId
    await serial(async () => {
      // A newer switch is queued and paints the workspace that is really focused.
      if (focused === workspaceId) await refresh()
    })
  })

  orca.commands.register('colorify.next', () =>
    withFocus(async () => {
      const project = await projectOf(focused)
      if (!project) return NO_PROJECT
      const colors = await readColors(orca)
      const hex = pickColor(usedByOthers(colors, project.id), colors[project.id] ?? undefined)
      await save(project.id, hex)
      await refresh()
      return `Colorify: ${project.name} is now ${nameOf(hex)}.`
    })
  )

  orca.commands.register('colorify.clear', () =>
    withFocus(async () => {
      const project = await projectOf(focused)
      if (!project) return NO_PROJECT
      await save(project.id, null)
      await refresh()
      return `Colorify: ${project.name} has no color now.`
    })
  )

  orca.commands.register('colorify.toggleMode', () =>
    withFocus(async () => `Colorify: ${(await toggleMode()).mode} mode.`)
  )

  // Orca has no call that opens one plugin panel; the sidebar opens on the panel it showed last.
  orca.commands.register('colorify.showPanel', async () => {
    await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
  })

  orca.panels.handle('colorify.state', () => withFocus(stateNow))
  orca.panels.handle('colorify.toggleMode', () => withFocus(toggleMode))
  orca.panels.handle('colorify.set', async (input) => {
    const { projectId, hex: raw } = (input ?? {}) as { projectId?: unknown; hex?: unknown }
    const hex = typeof raw === 'string' ? parseHex(raw) : null
    if (typeof projectId !== 'string' || !projectId) throw invalidParams('Colorify: a project id is required.')
    if (!hex && raw !== null) throw invalidParams(`Colorify: ${JSON.stringify(raw)} is not a hex color.`)
    return withFocus(async () => {
      await save(projectId, hex)
      return refresh()
    })
  })
}
