import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { editedAfter, fisher, fromCsv, headingOf, joined, merged, months, mustExist, parts, readSearch, report, rowsOf, toCsv, verdict } from './count.mjs'

const repository = { nameWithOwner: 'a/b' }
const pr = (state, nodes, createdAt = '2026-07-02T00:00:00Z') => ({ repository, state, merged: state === 'MERGED', createdAt, closingIssuesReferences: { nodes } })
const issue = (number, more = {}) => ({ number, repository, title: 'Fix it', body: '', state: 'CLOSED', stateReason: 'COMPLETED', lastEditedAt: null, author: { __typename: 'User' }, ...more })

test('two-sided Fisher exact probabilities include equally likely tables', () => {
  assert.equal(fisher(3, 1, 1, 3).toFixed(4), '0.4857')
  assert.equal(fisher(1, 9, 11, 3).toFixed(6), '0.002759')
  assert.equal(fisher(0, 4, 4, 0).toFixed(6), '0.028571')
  assert.equal(fisher(0, 0, 0, 0), 1)
})

test('a written check starts a heading or line', () => {
  for (const line of ['## Acceptance Criteria', '**Verification:** run it', 'Expected result: green', 'Expected behaviour', '- Definition of done', 'How to test', 'Test plan']) {
    assert.equal(parts({ body: `Intro\n${line}` }).check, true, line)
  }
  assert.equal(parts({ body: 'Please test the fix.' }).check, false)
  assert.equal(parts({ body: '**Actual**: red' }).check_wide, true)
})

test('steps, a path, a code block, length and the writer are read from the issue', () => {
  const read = parts({ title: 'Fix src/ui/main.ts', body: '- [ ] check\n~~~\ncode\n~~~\n', author: { __typename: 'Bot' } })
  assert.deepEqual([read.steps, read.path, read.code, read.length, read.bot], [true, true, true, 25, true])
  assert.equal(parts({ title: 'See https://a.b/c/d.html', body: null }).path, false)
})

test('a heading of your own is literal text, any case, and only then a part', () => {
  const heading = headingOf('Done (when)')
  assert.equal(parts({ body: '### done (when)\nx' }, heading).heading, true)
  assert.equal(parts({ body: 'It is done (when)' }, heading).heading, false)
  assert.equal('heading' in parts({ body: '' }), false)
})

test('one merge is enough, and an open pull request leaves the issue open', () => {
  assert.equal(merged([pr('CLOSED'), pr('OPEN'), pr('MERGED')]), 'yes')
  assert.equal(merged([pr('CLOSED'), pr('CLOSED')]), 'no')
  assert.equal(merged([pr('OPEN'), pr('CLOSED')]), 'open')
})

test('an issue is one row over all its pull requests; edited later or in another repository, none', () => {
  const late = issue(2, { lastEditedAt: '2026-07-03T00:00:00Z' }), other = issue(3, { repository: { nameWithOwner: 'a/c' } })
  const { rows, edited } = rowsOf([pr('CLOSED', [issue(1), late, other]), pr('MERGED', [issue(1)])])
  assert.deepEqual([rows.length, rows[0].issue, rows[0].merged, rows[0].closed, edited], [1, 1, 'yes', 'yes', 1])
  assert.equal(editedAfter(issue(1, { lastEditedAt: '2026-07-01T00:00:00Z' }), [pr('CLOSED')]), false)
})

test('saved rows read back the same', () => {
  const { rows } = rowsOf([pr('MERGED', [issue(1, { body: 'Test plan\n1. Run' })]), pr('CLOSED', [issue(2)])], headingOf('Test plan'))
  assert.deepEqual(fromCsv(toCsv(rows)), rows)
  assert.throws(() => fromCsv('a,b\n1,2'), /--out/)
})

test('a gap needs 20 issues a side, 15 points and a small p', () => {
  const said = (a, b, points = 100 * (a[0] / a[1] - b[0] / b[1])) => verdict({ with: a, without: b }, points, 9)
  assert.equal(said([19, 19], [0, 20]), 'too few')
  assert.equal(said([20, 20], [0, 20]), 'gap')
  assert.equal(said([0, 200], [30, 200]), 'gap')
  assert.equal(said([29, 200], [0, 200]), 'no clear gap')
  assert.equal(said([14, 20], [6, 20]), 'no clear gap')
  assert.equal(said([20, 20], [0, 20], -20), 'no clear gap')
})

test('a gap that is only who wrote the issue goes to nothing', () => {
  assert.ok(Math.abs(joined([{ with: [90, 100], without: [9, 10] }, { with: [2, 10], without: [20, 100] }])[0]) < 1e-9)
  assert.deepEqual(joined([{ with: [80, 100], without: [50, 100] }]).map((x) => x.toFixed(1)), ['30.0', '17.4', '42.6'])
})

test('months cover every day once', () => {
  assert.deepEqual(months('2026-11-20', '2027-01-03'), ['2026-11-20..2026-11-30', '2026-12-01..2026-12-31', '2027-01-01..2027-01-03'])
})

test('a search is read page by page to its limit, and an error of GitHub ends it', async () => {
  const pages = (calls) => async ({ first, after }) => {
    calls.push([first, after])
    return { data: { search: { issueCount: 90, pageInfo: { hasNextPage: true, endCursor: `c${calls.length}` }, nodes: Array(first).fill(pr('MERGED', [])) } } }
  }
  const calls = [], { prs, total } = await readSearch('x', 30, pages(calls))
  assert.deepEqual([prs.length, total, calls], [30, 90, [[25, undefined], [5, 'c1']]])
  await assert.rejects(readSearch('x', 30, async () => ({ errors: [{ message: 'rate limited' }] })), /rate limited/)
})

test('issues.csv gives the numbers of the README', () => {
  const text = report(fromCsv(readFileSync(new URL('issues.csv', import.meta.url), 'utf8')))
  for (const line of [/github\/gh-aw: 641 issues/, /microsoft\/vscode: 265 issues/, /dotnet\/runtime: 270 issues/, /written check +\+3\.5 +-1\.6 to \+8\.5/, /1,000 characters or more +-8\.7 +-15\.3 to -2\.2/, /written by a bot +-6\.9 +-12\.2 to -1\.7/, /No part shows a clear gap here\./]) assert.match(text, line)
})

test('under 20 issues a side no gap is printed, and the last line says so', () => {
  const { rows } = rowsOf([pr('MERGED', [issue(1, { body: 'Test plan' })]), pr('CLOSED', [issue(2)])])
  assert.match(report(rows), /written check +1, 100% +1, 0% +- +- +too few/)
  assert.match(report(rows), /Too few issues to tell/)
})

test('the command speaks on every Node the README promises', () => {
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('count.mjs', import.meta.url)), ...args], { encoding: 'utf8', timeout: 30_000 })
  const counted = run(fileURLToPath(new URL('issues.csv', import.meta.url)))
  assert.deepEqual([counted.status, /github\/gh-aw: 641 issues/.test(counted.stdout)], [0, true])
  const help = run('--help')
  assert.deepEqual([help.status, help.stderr, /--search/.test(help.stdout)], [0, '', true])
  const bare = run()
  assert.deepEqual([bare.status, bare.stdout, /--search/.test(bare.stderr)], [2, '', true])
})

test('a repository GitHub does not show ends the command', async () => {
  await assert.rejects(mustExist('a/b', async () => ({ data: { repository: null } })), /no repository a\/b/)
  await assert.rejects(mustExist('a/b', async () => ({ errors: [{ message: 'Could not resolve' }] })), /Could not resolve/)
  await mustExist('a/b', async () => ({ data: { repository: { nameWithOwner: 'a/b' } } }))
})
