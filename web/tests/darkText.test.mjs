import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// Dark mode: text without a colour of its own takes the body's, and a dark
// tone needs a lighter one for dark surfaces.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

test('the body sets a light text colour in dark mode', () => {
  const body = html.match(/<body class="([^"]*)"/)?.[1].split(/\s+/) ?? []
  assert.ok(body.includes('dark:bg-gray-900'))
  assert.ok(body.includes('dark:text-gray-100'))
})

// Too dark on gray-800 and gray-900 surfaces; amber, green and orange 600 are readable.
const TOO_DARK = /^text-((red|blue|purple|primary)-600|[a-z]+-[789]00)$/

// The class strings with a dark tone that nothing lightens in dark mode.
function unreadable(source) {
  const found = []
  for (const [, , text] of source.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g)) {
    const classes = text.split(/\s+/)
    if (!classes.some((c) => TOO_DARK.test(c))) continue
    if (classes.some((c) => c.startsWith('dark:text-'))) continue
    const icon = classes.some((c) => /^[wh]-[\d.]+$/.test(c))
    const alwaysLight =
      classes.some((c) => /^bg-[a-z]+-(50|100|200)$/.test(c)) &&
      !classes.some((c) => c.startsWith('dark:bg-'))
    if (!icon && !alwaysLight) found.push(text)
  }
  return found
}

test('the scan finds a dark tone and accepts a lightened one', () => {
  assert.equal(unreadable(`<p className="text-sm text-amber-800">`).length, 1)
  assert.equal(unreadable(`<p className="bg-red-50 text-red-700 dark:bg-red-900/20">`).length, 1)
  assert.equal(unreadable(`<p className="text-red-600 dark:text-red-400">`).length, 0)
  assert.equal(unreadable(`<p className="bg-red-100 text-red-700">`).length, 0)
})

test('no text keeps a dark tone in dark mode', () => {
  const src = new URL('../src/', import.meta.url)
  const bad = readdirSync(src, { recursive: true })
    .filter((f) => f.endsWith('.tsx'))
    .flatMap((f) =>
      unreadable(readFileSync(new URL(join(f).replaceAll('\\', '/'), src), 'utf8')).map((c) => `${f}: ${c}`)
    )
  assert.deepEqual(bad, [])
})
