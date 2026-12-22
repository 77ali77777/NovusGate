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
  // gray-50 was hard to tell from white; gray-100 shows which row is under the pointer.
  assert.deepEqual(rowHover, ['hover:bg-gray-100', 'dark:hover:bg-gray-700'])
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

// In the device table the IP chip, the label badges and the quota track have
// the hovered row's grey (gray-100 light, gray-700 dark) or close to it: they
// vanished into the row. Inside a hovered row they take a tone further.
const nodes = readFileSync(new URL('../src/pages/Nodes/Nodes.tsx', import.meta.url), 'utf8')
const tableCode = () => {
  const columns = nodes.slice(nodes.indexOf('const columns'), nodes.indexOf('const visibleColumns'))
  const quotaBar = nodes.slice(nodes.indexOf('const QuotaBar'), nodes.indexOf('const QuotaBar') + 1200)
  return columns + quotaBar
}

const variantless = (tag) => !/variant=/.test(tag)

function lostInHover(source) {
  const found = []
  const has = (classes, prefix) => classes.some((c) => c.startsWith(prefix))
  for (const [, , text] of source.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g)) {
    const classes = text.split(/\s+/)
    const light = classes.includes('bg-gray-100') && !has(classes, '[tbody_tr:hover_&]:bg-')
    const dark = classes.includes('dark:bg-gray-700') && !has(classes, 'dark:[tbody_tr:hover_&]:bg-')
    if (light || dark) found.push(text)
  }
  // A Badge without a variant is gray-100 / gray-700.
  for (const [tag] of source.matchAll(/<Badge\b[^>]*>/g)) {
    const light = /(?<![\w:])\[tbody_tr:hover_&\]:bg-/.test(tag)
    if (variantless(tag) && !(light && tag.includes('dark:[tbody_tr:hover_&]:bg-'))) found.push(tag)
  }
  return found
}

test('the scan finds an element that has the row hover grey', () => {
  assert.equal(lostInHover(`"text-sm bg-gray-100 dark:bg-gray-700"`).length, 1)
  assert.equal(lostInHover(`<Badge key={key} size="sm">`).length, 1)
  assert.equal(lostInHover(`"bg-gray-100 dark:bg-gray-700 dark:[tbody_tr:hover_&]:bg-gray-600"`).length, 1)
  assert.equal(
    lostInHover(`"bg-gray-100 [tbody_tr:hover_&]:bg-gray-200 dark:bg-gray-700 dark:[tbody_tr:hover_&]:bg-gray-600"`).length,
    0
  )
  assert.equal(lostInHover(`<Badge size="sm" className="dark:[tbody_tr:hover_&]:bg-gray-600">`).length, 1)
  assert.equal(lostInHover(`<Badge variant="info">`).length, 0)
})

test('device table elements stay visible in a hovered row', () => {
  assert.deepEqual(lostInHover(tableCode()), [])
})
