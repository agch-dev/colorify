// Colorify's worker. It keeps one color per PROJECT and paints Orca's window with the color of
// the focused workspace's project, so every worktree of a project looks the same. A project gets
// its color the first time one of its workspaces is focused, and keeps it. A worktree created on a
// folder of Orca's sidebar spans several projects and belongs to none, so it has its own color.
import type { OrcaWorkerApi } from 'orca/worker'
import { nameOf, parseHex, pickColor } from './colors'
import type { ColorifyState, ProjectColor } from './protocol'
import { buildAppearance, type Area, type Mode } from './theme'

/** `{ [ownerId]: '#rrggbb' | null }`; null: the person removed the color, so assign none. */
const COLORS_KEY = 'colors'
const MODE_KEY = 'mode'
const AREA_KEY = 'area'
const NO_PROJECT = 'Colorify: there is no workspace to color.'

type Colors = Record<string, string | null>
/** What a color belongs to: a project, or a worktree of a sidebar folder. */
interface Owner {
  /** The project's id, or the workspace's id (`folder:<id>`) for a folder worktree. */
  readonly id: string
  readonly name: string
  readonly folder?: true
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

const readArea = async (orca: OrcaWorkerApi): Promise<Area> =>
  (await orca.storage.get(AREA_KEY)) === 'sidebar' ? 'sidebar' : 'window'

/** Every worktree of a sidebar folder: Orca lists them with no project. */
async function readFolders(orca: OrcaWorkerApi): Promise<Owner[]> {
  const { workspaces } = await orca.host.call('workspace.list', {})
  return workspaces.flatMap(({ id, name, kind, projectId }) =>
    kind === 'folder' && !projectId ? [{ id, name, folder: true as const }] : []
  )
}

/** A color for `ownerId` unlike the others in use. Folder worktrees that are gone do not count. */
async function pickFor(orca: OrcaWorkerApi, colors: Colors, ownerId: string): Promise<string> {
  const folders = new Set((await readFolders(orca)).map(({ id }) => id))
  const used = Object.entries(colors).flatMap(([id, hex]) =>
    hex && id !== ownerId && (!id.startsWith('folder:') || folders.has(id)) ? [hex] : []
  )
  return pickColor(used, colors[ownerId] ?? undefined)
}

export default function activate(orca: OrcaWorkerApi): void {
  /** The workspace of the newest `workspace.changed`; null when none is focused. */
  let focused: string | null = null
  /** A workspace never moves to another project, so each one is looked up once. */
  const projectOfWorkspace = new Map<string, Owner>()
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
   * What the color of a workspace belongs to. A workspace's id says nothing about the project, and
   * its name is the worktree's, so Orca's workspace list is the only source.
   */
  async function ownerOf(workspaceId: string | null): Promise<Owner | null> {
    if (!workspaceId) return null
    const known = projectOfWorkspace.get(workspaceId)
    if (known) return known
    const { workspaces } = await orca.host.call('workspace.list', {})
    const row = workspaces.find(({ id }) => id === workspaceId)
    // Not listed yet (just created): no answer to remember, the next event asks again.
    if (!row) return null
    if (!row.projectId) {
      // Not remembered: a folder worktree shows its own name, which can change.
      return row.kind === 'folder' ? { id: row.id, name: row.name, folder: true } : null
    }
    const project = { id: row.projectId, name: row.project ?? row.name }
    projectOfWorkspace.set(workspaceId, project)
    return project
  }

  /** The color of `owner`, assigned and saved now if it never had one. */
  async function colorOf(owner: Owner | null): Promise<string | null> {
    if (!owner) return null
    const colors = await readColors(orca)
    if (owner.id in colors) return colors[owner.id]
    const hex = await pickFor(orca, colors, owner.id)
    await orca.storage.set(COLORS_KEY, { ...colors, [owner.id]: hex })
    return hex
  }

  async function applyAppearance(color: string | null, mode: Mode, area: Area): Promise<void> {
    const key = `${mode} ${area} ${color}`
    if (key === painted) return
    for (let attempt = 1; ; attempt += 1) {
      const { revision } = await orca.host.call('appearance.read')
      try {
        await orca.host.call('appearance.apply', { expectedRevision: revision, ...buildAppearance(color, mode, area) })
        painted = key
        return
      } catch (error) {
        // Something else changed the appearance between the read and the apply: read again once.
        if (codeOf(error) !== 'conflict' || attempt === 2) throw error
      }
    }
  }

  async function showStatus(owner: Owner | null, color: string | null): Promise<void> {
    const text = `● ${owner?.name ?? 'Colorify'}`
    const tooltip = `${color ? `Color: ${nameOf(color)}` : 'No color'}. Click to open the right sidebar.`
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
    const active = await ownerOf(focused)
    const colors = await readColors(orca)
    const mode = await readMode(orca)
    const area = await readArea(orca)
    const listed = await orca.host.call('project.list', {})
    // The same project can be listed once per host.
    const projects = new Map<string, ProjectColor>()
    for (const { id, name, hidden } of listed.projects) {
      if (!hidden || id === active?.id) projects.set(id, { id, name, color: colors[id] ?? null })
    }
    for (const folder of await readFolders(orca)) {
      projects.set(folder.id, { ...folder, color: colors[folder.id] ?? null })
    }
    if (active && !projects.has(active.id)) {
      projects.set(active.id, { ...active, color: colors[active.id] ?? null })
    }
    return { activeId: active?.id ?? null, projects: [...projects.values()], mode, area }
  }

  /** Makes the window, the status bar and the open panels match what is saved. */
  async function refresh(): Promise<ColorifyState> {
    const owner = await ownerOf(focused)
    const color = await colorOf(owner)
    try {
      await applyAppearance(color, await readMode(orca), await readArea(orca))
    } catch (error) {
      orca.log(`Could not apply the color: ${messageOf(error)}`)
    }
    try {
      await showStatus(owner, color)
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

  async function toggleArea(): Promise<ColorifyState> {
    await orca.storage.set(AREA_KEY, (await readArea(orca)) === 'window' ? 'sidebar' : 'window')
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
      const owner = await ownerOf(focused)
      if (!owner) return NO_PROJECT
      const colors = await readColors(orca)
      const hex = await pickFor(orca, colors, owner.id)
      await save(owner.id, hex)
      await refresh()
      return `Colorify: ${owner.name} is now ${nameOf(hex)}.`
    })
  )

  orca.commands.register('colorify.clear', () =>
    withFocus(async () => {
      const owner = await ownerOf(focused)
      if (!owner) return NO_PROJECT
      await save(owner.id, null)
      await refresh()
      return `Colorify: ${owner.name} has no color now.`
    })
  )

  orca.commands.register('colorify.toggleMode', () =>
    withFocus(async () => `Colorify: ${(await toggleMode()).mode} mode.`)
  )

  orca.commands.register('colorify.toggleArea', () =>
    withFocus(async () =>
      (await toggleArea()).area === 'sidebar'
        ? 'Colorify: coloring only the sidebar.'
        : 'Colorify: coloring the whole window frame.'
    )
  )

  // Orca has no call that opens one plugin panel; the sidebar opens on the panel it showed last.
  orca.commands.register('colorify.showPanel', async () => {
    await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
  })

  orca.panels.handle('colorify.state', () => withFocus(stateNow))
  orca.panels.handle('colorify.toggleMode', () => withFocus(toggleMode))
  orca.panels.handle('colorify.toggleArea', () => withFocus(toggleArea))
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
