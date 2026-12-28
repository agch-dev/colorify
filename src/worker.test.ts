import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { pickColor } from './colors'
import { buildAppearance } from './theme'
import * as main from './worker'

const row = (id: string, projectId: string | null, project: string | null) => ({
  id, kind: 'worktree', name: id, project, projectId, path: `/${id}`, branch: 'main', hostId: 'local'
})
/** A worktree on a sidebar folder, as Orca lists it: with no project. */
const folder = (id: string, name: string) => ({
  id, kind: 'folder', name, project: null, projectId: null, path: '/work', branch: null, hostId: null
})
const WORKSPACES = [
  row('dicas-main', 'p-dicas', 'dicas'),
  row('dicas-feature', 'p-dicas', 'dicas'),
  row('print-main', 'p-print', 'print-lab'),
  folder('folder:task-a', 'task-a'),
  folder('folder:task-b', 'task-b')
]
const PROJECTS = [
  { id: 'p-dicas', name: 'dicas', kind: 'git', hostId: 'local', path: '/d' },
  { id: 'p-print', name: 'print-lab', kind: 'git', hostId: 'local', path: '/p' }
]

async function setup(options: { storage?: Record<string, never>; results?: Record<string, unknown> } = {}) {
  let revision = 0
  let context: { workspaceId: string; branch: string; displayName: string; terminals: [] } | null = null
  const host = mockHost({
    storage: options.storage,
    results: {
      'workspace.readContext': () => context,
      'workspace.list': { workspaces: WORKSPACES, truncated: false },
      'project.list': { projects: PROJECTS, truncated: false },
      'appearance.read': () => ({ revision: String(revision).padStart(64, '0') }),
      'appearance.apply': () => {
        revision += 1
        return { revision: String(revision).padStart(64, '0'), themeId: 'plugin:colorify', mode: 'dark', delivery: 'published' }
      },
      'statusBar.update': { ok: true },
      'commands.run': { ran: true },
      ...options.results
    }
  })
  const worker = await mountWorker(main, { host })
  const focus = (id: string | null) => {
    context = id ? { workspaceId: id, branch: 'main', displayName: id, terminals: [] } : null
    return worker.emit('workspace.changed', { context })
  }
  const colors = () => (host.data().storage.colors ?? {}) as Record<string, string | null>
  const applied = () => (host.callsOf('appearance.apply') as { app: string }[]).map(({ app }) => app)
  return { host, worker, focus, colors, applied }
}

test('every workspace of a project has the same color and another project has another', async () => {
  const { focus, colors, applied, worker } = await setup()
  await focus('dicas-main')
  await focus('dicas-feature')
  assert.equal(applied().length, 1, 'the second worktree of the project changes nothing')
  await focus('print-main')
  assert.deepEqual(Object.keys(colors()).sort(), ['p-dicas', 'p-print'])
  assert.notEqual(colors()['p-dicas'], colors()['p-print'])
  assert.equal(applied().at(-1), buildAppearance(colors()['p-print'], 'dark').app)
  await focus('dicas-feature')
  assert.equal(applied().at(-1), buildAppearance(colors()['p-dicas'], 'dark').app)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('keeps the saved color after a restart', async () => {
  const { focus, colors, applied, worker } = await setup({ storage: { colors: { 'p-dicas': '#123456' } } as never })
  await focus('dicas-feature')
  assert.deepEqual(colors(), { 'p-dicas': '#123456' })
  assert.equal(applied().at(-1), buildAppearance('#123456', 'dark').app)
  await worker.deactivate()
})

test('no focused workspace shows the plain theme and saves nothing', async () => {
  const { focus, colors, applied, worker } = await setup()
  await focus(null)
  assert.deepEqual(colors(), {})
  assert.equal(applied().at(-1), buildAppearance(null, 'dark').app)
  await worker.deactivate()
})

test('each folder worktree has its own color and leaves the projects alone', async () => {
  const { focus, colors, applied, worker } = await setup({ storage: { colors: { 'p-dicas': '#123456' } } as never })
  await focus('folder:task-a')
  await focus('folder:task-b')
  const { 'folder:task-a': a, 'folder:task-b': b } = colors()
  assert.ok(a && b)
  assert.notEqual(a, b)
  assert.equal(applied().at(-1), buildAppearance(b, 'dark').app)
  await worker.command('colorify.next')
  assert.notEqual(colors()['folder:task-b'], b)
  assert.equal(colors()['folder:task-a'], a)
  assert.equal(colors()['p-dicas'], '#123456')
  await focus('folder:task-a')
  await worker.command('colorify.clear')
  assert.equal(applied().at(-1), buildAppearance(null, 'dark').app)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('the panel lists folder worktrees and colors one that is not focused', async () => {
  const { focus, host, worker } = await setup()
  await focus('folder:task-a')
  const state = await worker.request('colorify.set', { projectId: 'folder:task-b', hex: '#abcdef' })
  assert.equal(state.activeId, 'folder:task-a')
  assert.deepEqual(state.projects.map(({ id }) => id), ['p-dicas', 'p-print', 'folder:task-a', 'folder:task-b'])
  assert.deepEqual(state.projects.at(-1), { id: 'folder:task-b', name: 'task-b', folder: true, color: '#abcdef' })
  host.respond('workspace.list', { workspaces: [folder('folder:task-a', 'renamed')], truncated: false })
  const later = await worker.request('colorify.state')
  assert.deepEqual(later.projects.filter((item) => item.folder).map(({ name }) => name), ['renamed'])
  await worker.deactivate()
})

test('the color of a removed folder worktree is free again', async () => {
  const { focus, colors, worker } = await setup({
    storage: { colors: { 'folder:gone': pickColor([]) } } as never
  })
  await focus('folder:task-a')
  assert.equal(colors()['folder:task-a'], pickColor([]))
  await worker.deactivate()
})

test('a workspace Orca does not list yet gets its color on a later event', async () => {
  const { focus, host, colors, worker } = await setup()
  await focus('dicas-new')
  assert.deepEqual(colors(), {})
  host.respond('workspace.list', { workspaces: [row('dicas-new', 'p-dicas', 'dicas')], truncated: false })
  await focus('dicas-new')
  assert.ok(colors()['p-dicas'])
  await worker.deactivate()
})

test('another color changes the whole project and a removed color stays removed', async () => {
  const { focus, colors, applied, worker } = await setup()
  await focus('dicas-main')
  const first = colors()['p-dicas']
  await worker.command('colorify.next')
  assert.notEqual(colors()['p-dicas'], first)
  await worker.command('colorify.clear')
  await focus('dicas-feature')
  assert.deepEqual(colors(), { 'p-dicas': null })
  assert.equal(applied().at(-1), buildAppearance(null, 'dark').app)
  await worker.deactivate()
})

test('the panel sets the color of any project and refuses a bad one', async () => {
  const { focus, applied, worker } = await setup()
  await focus('dicas-main')
  const before = applied().length
  const state = await worker.request('colorify.set', { projectId: 'p-print', hex: '#ABC' })
  assert.equal(state.activeId, 'p-dicas')
  assert.equal(state.projects.find(({ id }) => id === 'p-print')?.color, '#aabbcc')
  assert.equal(applied().length, before, 'the window keeps the color of the focused project')
  await assert.rejects(worker.request('colorify.set', { projectId: 'p-print', hex: 'blue' }))
  await worker.deactivate()
})

test('tries again when the appearance changed in between', async () => {
  let attempts = 0
  const { focus, worker } = await setup({
    results: {
      'appearance.apply': () => {
        attempts += 1
        if (attempts === 1) throw hostError('conflict')
        return { revision: '1'.padStart(64, '0'), themeId: 'plugin:colorify', mode: 'dark', delivery: 'published' }
      }
    }
  })
  await focus('dicas-main')
  assert.equal(attempts, 2)
  assert.deepEqual(worker.logs, [])
  await worker.deactivate()
})

test('toggles light and dark without changing colors', async () => {
  const { focus, colors, applied, worker } = await setup()
  await focus('dicas-main')
  const saved = colors()
  await worker.command('colorify.toggleMode')
  assert.deepEqual(colors(), saved)
  assert.equal(applied().at(-1), buildAppearance(saved['p-dicas'], 'light').app)
  await worker.deactivate()
})

test('colors only the sidebar and keeps that after a restart', async () => {
  const { focus, host, colors, applied, worker } = await setup()
  await focus('dicas-main')
  await worker.command('colorify.toggleArea')
  const color = colors()['p-dicas']
  assert.equal(applied().at(-1), buildAppearance(color, 'dark', 'sidebar').app)
  assert.equal(host.data().storage.area, 'sidebar')
  const state = await worker.request('colorify.toggleArea')
  assert.equal(state.area, 'window')
  assert.equal(applied().at(-1), buildAppearance(color, 'dark').app)
  await worker.deactivate()

  const later = await setup({ storage: { colors: { 'p-dicas': '#123456' }, area: 'sidebar' } as never })
  await later.focus('dicas-main')
  assert.equal(later.applied().at(-1), buildAppearance('#123456', 'dark', 'sidebar').app)
  await later.worker.deactivate()
})

test('the sidebar area changes no color outside the sidebar', () => {
  for (const mode of ['dark', 'light'] as const) {
    const tokensOf = (text: string) => JSON.parse(text).tokens as Record<string, string>
    const plain = tokensOf(buildAppearance(null, mode).app)
    const colored = tokensOf(buildAppearance('#1f63c4', mode, 'sidebar').app)
    const changed = Object.keys(colored).filter((token) => colored[token] !== plain[token])
    assert.ok(changed.includes('--worktree-sidebar'))
    assert.deepEqual(changed.filter((token) => !token.startsWith('--worktree-sidebar')), [])
  }
})
