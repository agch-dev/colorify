import { assert, test } from 'orca/testing'
import { PALETTE, contrast, distance, parseHex, pickColor } from './colors'
import { buildAppearance, type Mode } from './theme'

test('parses short and long hex values and refuses the rest', () => {
  assert.equal(parseHex('#ABC'), '#aabbcc')
  assert.equal(parseHex('1f63c4'), '#1f63c4')
  assert.equal(parseHex('blue'), null)
  assert.equal(parseHex('#12345'), null)
})

test('the palette holds white text and no two colors look alike', () => {
  for (const { name, hex } of PALETTE) {
    assert.ok(contrast(hex, '#ffffff') >= 4.5, `${name} needs white text`)
    for (const other of PALETTE) {
      if (other.hex !== hex) assert.ok(distance(hex, other.hex) > 0.05, `${name} looks like ${other.name}`)
    }
  }
})

test('gives every project its own color until the palette runs out, then reuses the least used', () => {
  const used: string[] = []
  for (const _ of PALETTE) used.push(pickColor(used))
  assert.equal(new Set(used).size, PALETTE.length)
  const doubled = pickColor(used)
  assert.notEqual(pickColor([...used, doubled]), doubled)
})

test('never picks the color to avoid', () => {
  for (const { hex } of PALETTE) assert.notEqual(pickColor([], hex), hex)
})

test('every theme keeps the text Orca checks readable, also with extreme custom colors', () => {
  const pairs = [
    ['--tab-active-foreground', '--tab-active'],
    ['--tab-inactive-foreground', '--tab-inactive'],
    ['--worktree-sidebar-foreground', '--worktree-sidebar'],
    ['--worktree-sidebar-foreground', '--worktree-sidebar-active'],
    ['--foreground', '--worktree-sidebar']
  ]
  const colors = [...PALETTE.map(({ hex }) => hex), '#ffffff', '#000000', '#ffff00', '#808080']
  for (const mode of ['dark', 'light'] as Mode[]) {
    for (const color of colors) {
      const { tokens } = JSON.parse(buildAppearance(color, mode).app)
      for (const [name, value] of Object.entries(tokens)) assert.equal(parseHex(String(value)), value, name)
      for (const [text, surface] of pairs) {
        const ratio = contrast(tokens[text], tokens[surface])
        assert.ok(ratio >= 4.5, `${mode} ${color}: ${text} on ${surface} is ${ratio.toFixed(2)}`)
      }
    }
  }
})
