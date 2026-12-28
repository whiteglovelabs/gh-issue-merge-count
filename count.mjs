#!/usr/bin/env node
// Counts, over the issues a coding agent opened pull requests for, whether issues with a given part
// (a written check, steps, a file path, a code block, length) had a pull request merged more often.
import { spawn } from 'node:child_process'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const USAGE = `gh issue-merge-count <owner/repo>   read a repository on GitHub, through your own signed-in gh
gh issue-merge-count <rows.csv>...  count saved rows again

  --search "<words>"   which pull requests, in GitHub search words (default: head:copilot/, the branches Copilot opens)
  --since YYYY-MM-DD   created on or after this day (default: 180 days ago)
  --heading "<words>"  a heading of your own template, counted as one more part
  --per-month <n>      read only the newest n pull requests of each month (1 to 1000)
  --by merged|closed   the end that counts: a pull request merged (default), or the issue closed as completed
  --out <rows.csv>     save one row for each issue; no title, text or name is in it`

const CHECK = /^\s*(?:#{1,6}\s*|[-*+]\s+)?[*_]*(?:acceptance(?: criteria| checks?)?|verification|expected (?:results?|outcomes?|behaviou?r|output)|definition of done|how to (?:test|verify)|test plan|testing instructions)\b/im
// Also takes the Expected and Actual of a bug form, Validation and Tests.
const CHECK_WIDE = /^\s*(?:#{1,6}\s*|[-*+]\s+)?(?:\d+[.)]\s*)?[^\w\n]*(?:(?:success|acceptance|exit|completion) criteria|acceptance|validat\w+|verif\w+|expected|expectation|definition of done|how to (?:test|verify)|test(?:s|ing)?(?: plan| cases| strategy| instructions)?\s*(?:[:*]|$)|done when|actual)/im
const STEPS = /^\s*(?:(?:[-*+]\s+)?\[[ xX]\]|\d+[.)])\s+\S/m
const PATH = /(?:^|[^\w./-])(?:\.{0,2}\/)?(?:[\w.-]+\/)+[\w.-]+\.\w+\b/m
const CODE = /^\s*(?:~{3,}|\x60{3,})/m

const PARTS = {
  check: 'written check',
  check_wide: 'written check, wider',
  steps: 'steps',
  path: 'file path',
  code: 'code block',
  long: '1,000 characters or more',
  bot: 'written by a bot',
  heading: 'your heading',
}

/** A heading of the reader's own template, at the start of a heading or a line. */
export const headingOf = (words) => new RegExp(`^\\s*(?:#{1,6}\\s*|[-*+]\\s+)?[*_]*${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'im')

export function parts(issue, heading) {
  const body = issue.body ?? '', text = `${issue.title}\n${body}`
  const has = {
    check: CHECK.test(text),
    check_wide: CHECK_WIDE.test(body),
    steps: STEPS.test(body),
    path: PATH.test(text.replace(/https?:\/\/\S+/g, '')),
    code: CODE.test(body),
    length: [...body].length,
    bot: issue.author?.__typename === 'Bot',
  }
  return heading ? { ...has, heading: heading.test(body) } : has
}

/** yes: one of its pull requests merged. no: all were closed unmerged. */
export function merged(prs) {
  if (prs.some((pr) => pr.merged)) return 'yes'
  return prs.every((pr) => pr.state === 'CLOSED') ? 'no' : 'open'
}

function closed(issue) {
  if (issue.state !== 'CLOSED') return 'open'
  return { COMPLETED: 'yes', NOT_PLANNED: 'no', DUPLICATE: 'no' }[issue.stateReason] ?? 'open'
}

/** Its text was changed after a pull request for it was opened, so what the agent read is not known. */
export const editedAfter = (issue, prs) => !!issue.lastEditedAt && prs.some((pr) => issue.lastEditedAt > pr.createdAt)

/** One row for each issue that a pull request in the same repository closes. */
export function rowsOf(prs, heading) {
  const issues = new Map()
  for (const pr of prs) {
    const repo = pr.repository.nameWithOwner
    for (const issue of pr.closingIssuesReferences.nodes) {
      if (issue.repository.nameWithOwner !== repo) continue
      const key = `${repo}#${issue.number}`
      if (!issues.has(key)) issues.set(key, { repo, issue, prs: [] })
      issues.get(key).prs.push(pr)
    }
  }
  const all = [...issues.values()], kept = all.filter(({ issue, prs }) => !editedAfter(issue, prs))
  const rows = kept.map(({ repo, issue, prs }) => ({ repo, issue: issue.number, merged: merged(prs), closed: closed(issue), ...parts(issue, heading) }))
  return { rows: rows.sort((a, b) => a.issue - b.issue), edited: all.length - kept.length }
}

export function toCsv(rows) {
  const names = Object.keys(rows[0] ?? {})
  return `${[names, ...rows.map((r) => names.map((n) => (typeof r[n] === 'boolean' ? Number(r[n]) : r[n])))].map((l) => l.join(',')).join('\n')}\n`
}

export function fromCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/).map((l) => l.split(','))
  const value = (name, v) => (['repo', 'merged', 'closed'].includes(name) ? v : ['issue', 'length'].includes(name) ? Number(v) : v === '1')
  if (!['repo', 'merged', 'closed', 'length'].every((n) => head.includes(n))) throw new Error('not a file saved with --out')
  return lines.map((l) => Object.fromEntries(head.map((n, i) => [n, value(n, l[i])])))
}

const logs = [0]
/** Fisher's exact test, two-sided, on a of a+b against c of c+d. */
export function fisher(a, b, c, d) {
  const row = a + b, col = a + c, n = row + c + d
  for (let i = logs.length; i <= n; i++) logs.push(logs[i - 1] + Math.log(i))
  const choose = (m, k) => logs[m] - logs[k] - logs[m - k]
  const weight = (x) => choose(col, x) + choose(n - col, row - x)
  let p = 0
  for (let x = Math.max(0, row + col - n); x <= Math.min(row, col); x++) {
    if (weight(x) <= weight(a) + 1e-9) p += Math.exp(weight(x) - choose(n, row))
  }
  return Math.min(1, p)
}

/** @typedef {[number, number]} Side good ends, issues
 *  @typedef {{ with: Side, without: Side }} Groups */

/** The gap in points over groups that are compared apart (Mantel-Haenszel weights), with its 95% interval.
 *  @param {Groups[]} groups @returns {[number, number, number]} */
export function joined(groups) {
  let sum = 0, variance = 0, weights = 0
  for (const { with: [a, m], without: [c, n] } of groups) {
    if (!m || !n) continue
    const w = (m * n) / (m + n), p = a / m, q = c / n
    sum += w * (p - q)
    variance += w ** 2 * ((p * (1 - p)) / m + (q * (1 - q)) / n)
    weights += w
  }
  const points = (100 * sum) / weights, half = (196 * Math.sqrt(variance)) / weights
  return [points, points - half, points + half]
}

const holds = (row, part) => (part === 'long' ? row.length >= 1000 : row[part])

/** Good ends and issues with the part and without it. @returns {Groups} */
function tally(rows, part, by) {
  /** @type {Groups} */
  const groups = { with: [0, 0], without: [0, 0] }
  for (const row of rows) {
    if (row[by] === 'open') continue
    const group = holds(row, part) ? groups.with : groups.without
    group[1]++
    if (row[by] === 'yes') group[0]++
  }
  return groups
}

/** A gap is told only from 20 issues a side, 15 points and a p below 0.05 shared over the parts looked at. @param {Groups} groups */
export function verdict(groups, points, looked) {
  const { with: [a, m], without: [c, n] } = groups
  if (m < 20 || n < 20) return 'too few'
  const same = Math.sign(points) === Math.sign(a / m - c / n)
  return same && Math.abs(points) >= 15 && fisher(a, m - a, c, n - c) < 0.05 / looked ? 'gap' : 'no clear gap'
}

const signed = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}`
const gapText = ([points, low, high]) => (Number.isNaN(points) ? ['-', '-'] : [signed(points), `${signed(low)} to ${signed(high)}`])
const shareText = ([good, n]) => (n ? `${n}, ${Math.round((100 * good) / n)}%` : '0')
const print = (lines) => {
  const widths = lines[0].map((_, i) => Math.max(...lines.map((l) => l[i].length)))
  return lines.map((l) => l.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd()).join('\n')
}

const partsIn = (rows) => Object.keys(PARTS).filter((p) => p === 'long' || p in rows[0])

function tableOf(rows, by, edited) {
  const looked = partsIn(rows), found = [], end = by === 'merged' ? 'merged' : 'completed'
  const lines = looked.map((part) => {
    const groups = tally(rows, part, by)
    const writers = part === 'bot' ? [groups] : [true, false].map((bot) => tally(rows.filter((r) => r.bot === bot), part, by))
    const gap = joined(writers), said = verdict(groups, gap[0], looked.length)
    if (said === 'gap') found.push(`${PARTS[part]} (${signed(gap[0])})`)
    return [PARTS[part], shareText(groups.with), shareText(groups.without), ...(said === 'too few' ? ['-', '-'] : gapText(gap)), said]
  })
  const open = rows.filter((r) => r[by] === 'open').length
  const left = `${edited === undefined ? '' : `, ${edited} left out as edited later`}, ${open} left out as still open`
  const head = ['part', `with: issues, ${end}`, `without: issues, ${end}`, 'gap', '95% interval', '']
  const enough = lines.some((l) => l.at(-1) !== 'too few')
  return { text: `${rows[0].repo}: ${rows.length - open} issues counted${left}\n${print([head, ...lines])}`, found, enough }
}

/** Every table for these rows, as text. */
export function report(rows, by = 'merged', edited) {
  const repos = Object.values(Object.groupBy(rows, (r) => r.repo))
  const tables = repos.map((some) => tableOf(some, by, edited)), out = tables.map((t) => t.text)
  if (repos.length > 1) {
    const lines = partsIn(rows).map((part) => [PARTS[part], ...gapText(joined(repos.map((some) => tally(some, part, by))))])
    out.push(`All repositories together\n${print([['part', 'gap', '95% interval'], ...lines])}`)
  }
  const found = tables.flatMap((t, i) => t.found.map((f) => (repos.length > 1 ? `${repos[i][0].repo}: ${f}` : f)))
  if (found.length) out.push(`A gap: ${found.join('; ')}. That is a reason to test a change on your next issues, not proof of the cause.`)
  else if (tables.some((t) => t.enough)) out.push('No part shows a clear gap here. Its interval says how large a gap this many issues could still hide.')
  else out.push('Too few issues to tell: a part needs 20 issues with it and 20 without. Try an earlier --since.')
  return out.join('\n\n')
}

const QUERY = `query($search:String!, $after:String, $first:Int!) {
  search(type: ISSUE, query: $search, after: $after, first: $first) {
    issueCount pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest {
      repository { nameWithOwner } state merged createdAt
      closingIssuesReferences(first: 10) { nodes { # bounded-reads: a pull request that closes over 10 issues is no attempt at one
        number repository { nameWithOwner } title body state stateReason lastEditedAt author { __typename }
      } }
    } }
  }
}`

function gh(variables, query = QUERY) {
  return new Promise((resolve, reject) => {
    const child = spawn('gh', ['api', 'graphql', '--input', '-'], { stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000, windowsHide: true })
    let out = '', err = ''
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d })
    child.stderr.setEncoding('utf8').on('data', (d) => { err += d })
    child.on('error', (/** @type {NodeJS.ErrnoException} */ e) => reject(e.code === 'ENOENT' ? new Error('GitHub CLI not found: install it from https://cli.github.com and run gh auth login') : e))
    child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err.trim() || `gh ended with ${code}`))))
    child.stdin.on('error', () => {}) // gh that ends early says why on its own
    child.stdin.end(JSON.stringify({ query, variables }))
  })
}

/** Calendar months from `since` to `today`, each as GitHub's created: range. */
export function months(since, today) {
  const out = []
  for (let from = since; from <= today;) {
    const [y, m] = from.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    out.push(`${from}..${last < today ? last : today}`)
    from = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)
  }
  return out
}

/** The pull requests of one search, newest first, at most `limit`; GitHub itself stops at 1,000. */
export async function readSearch(search, limit, ask = gh) {
  const prs = []
  let after, total
  do {
    const { data, errors } = await ask({ search, first: Math.min(25, limit - prs.length), after })
    if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '))
    const page = data.search
    total = page.issueCount
    prs.push(...page.nodes)
    after = page.pageInfo.hasNextPage && page.nodes.length ? page.pageInfo.endCursor : undefined
  } while (after && prs.length < limit)
  return { prs, total }
}

/** Ends when GitHub shows no such repository: its search answers a misspelled name with nothing found. */
export async function mustExist(repo, ask = gh) {
  const [owner, name] = repo.split('/')
  const { data, errors } = await ask({ owner, name }, 'query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { nameWithOwner } }')
  if (!data?.repository) throw new Error(errors?.map((e) => e.message).join('; ') || `GitHub shows no repository ${repo} to your login`)
}

async function readRepository(repo, { search, since, limit }) {
  const windows = months(since, new Date().toISOString().slice(0, 10)), prs = []
  while (windows.length) {
    const some = windows.splice(0, 4)
    const read = await Promise.all(some.map((w) => readSearch(`repo:${repo} is:pr linked:issue ${search} created:${w} sort:created-desc`, limit)))
    read.forEach((r, i) => {
      prs.push(...r.prs)
      if (r.total > r.prs.length) console.error(`${some[i]}: read the newest ${r.prs.length} of ${r.total} pull requests`)
    })
  }
  return prs
}

function optionsOf(args) {
  const text = /** @type {const} */ ({ type: 'string', multiple: false })
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { search: text, since: text, heading: text, 'per-month': text, by: text, out: text } })
  const { search = 'head:copilot/', since = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10), heading, by = 'merged', out } = values
  const limit = Number(values['per-month'] ?? 1000), files = positionals.length > 0 && positionals.every((p) => p.endsWith('.csv'))
  if (!files && !(positionals.length === 1 && /^[\w.-]+\/[\w.-]+$/.test(positionals[0]))) throw new Error('name one repository as owner/repo, or files saved with --out')
  if (files && ['search', 'since', 'heading', 'per-month', 'out'].some((o) => o in values)) throw new Error('saved rows take --by only')
  if (!/^\d{4}-\d\d-\d\d$/.test(since) || Number.isNaN(Date.parse(since))) throw new Error('--since takes a day, such as 2026-06-01')
  if (!['merged', 'closed'].includes(by)) throw new Error('--by takes merged or closed')
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('--per-month takes 1 to 1000')
  return { files, positionals, search, since, heading, by, out, limit }
}

async function main(args) {
  if (args.includes('--help') || args.includes('-h')) { console.log(USAGE); return }
  let options
  try { options = optionsOf(args) } catch (e) { console.error(`${e.message}\n\n${USAGE}`); process.exitCode = 2; return }
  const { files, positionals, heading, by, out } = options
  if (files) { console.log(report(positionals.flatMap((f) => fromCsv(readFileSync(f, 'utf8'))), by)); return }
  await mustExist(positionals[0])
  const { rows, edited } = rowsOf(await readRepository(positionals[0], options), heading && headingOf(heading))
  if (!rows.length) { console.log(`No issue with a pull request for "${options.search}" since ${options.since}. Try --search, for example --search "head:claude/" or --search "author:<login>".`); return }
  if (out) writeFileSync(out, toCsv(rows))
  console.log(report(rows, by, edited))
}

// Not import.meta.main: before Node 22.18 it is undefined, and the command would end without a word.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1 })
