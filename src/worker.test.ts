import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { buildAppearance } from './theme'
import * as main from './worker'

const row = (id: string, projectId: string | null, project: string | null) => ({
  id, kind: 'worktree', name: id, project, projectId, path: `/${id}`, branch: 'main', hostId: 'local'
})
const WORKSPACES = [
  row('dicas-main', 'p-dicas', 'dicas'),
  row('dicas-feature', 'p-dicas', 'dicas'),
  row('print-main', 'p-print', 'print-lab'),
  row('loose-folder', null, null)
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

test('a workspace outside any project shows the plain theme and saves nothing', async () => {
  const { focus, colors, applied, worker } = await setup()
  await focus('loose-folder')
  assert.deepEqual(colors(), {})
  assert.equal(applied().at(-1), buildAppearance(null, 'dark').app)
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
