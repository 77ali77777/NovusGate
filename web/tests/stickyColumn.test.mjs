import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// A sticky table cell paints its own background so the columns that scroll
// under it stay hidden. That background hides the row's hover colour too,
// unless the cell takes the same colour while its row is hovered.
const ui = readFileSync(new URL('../src/components/ui.tsx', import.meta.url), 'utf8')
const rowHover = ui.match(/onRowClick && '([^']*)'/)?.[1].split(/\s+/).filter((c) => /hover:bg-/.test(c)) ?? []

// "hover:bg-gray-50" -> "[tbody_tr:hover>&]:bg-gray-50", dark: kept in front.
const followRow = (c) => c.replace('hover:bg-', '[tbody_tr:hover>&]:bg-')

function stickyWithoutHover(source) {
  const found = []
  for (const [, , text] of source.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g)) {
    const classes = text.split(/\s+/)
    // A column sticks left or right; a header that sticks to the top is no cell.
    const column = classes.includes('sticky') && classes.some((c) => /^(left|right)-0$/.test(c))
    if (!column || !classes.some((c) => /^bg-/.test(c))) continue
    const missing = rowHover.map(followRow).filter((c) => !classes.includes(c))
    if (missing.length) found.push(`${text} (missing ${missing.join(' ')})`)
  }
  return found
}

test('the table rows have a hover background', () => {
  assert.deepEqual(rowHover, ['hover:bg-gray-50', 'dark:hover:bg-gray-700'])
})

test('the scan finds a sticky cell that ignores the row hover', () => {
  assert.equal(stickyWithoutHover(`"sticky right-0 bg-white dark:bg-gray-800"`).length, 1)
  const ok = `"sticky right-0 bg-white dark:bg-gray-800 ${rowHover.map(followRow).join(' ')}"`
  assert.equal(stickyWithoutHover(ok).length, 0)
})

test('sticky cells take the row hover colour', () => {
  const src = new URL('../src/', import.meta.url)
  const bad = readdirSync(src, { recursive: true })
    .filter((f) => f.endsWith('.tsx'))
    .flatMap((f) =>
      stickyWithoutHover(readFileSync(new URL(join(f).replaceAll('\\', '/'), src), 'utf8')).map((c) => `${f}: ${c}`)
    )
  assert.deepEqual(bad, [])
})
