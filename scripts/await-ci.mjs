// Run by the Release workflow: waits for the CI workflow on the tagged commit to finish, and fails unless it passed.
// Without this, pushing a tag on a commit whose tests had not finished (or had failed) would publish it anyway.
//   GH_TOKEN=... node scripts/await-ci.mjs <commit sha> [minutes to wait, default 45]
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/**
 * What to do, given the CI runs found for one commit: 'pass', 'fail', or 'wait' (none yet, or still going).
 * The newest run decides, so re-running a failed check and getting a pass counts as a pass.
 */
export function verdict(runs) {
  if (!runs.length) return 'wait'
  const newest = [...runs].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
  if (newest.status !== 'completed') return 'wait'
  return newest.conclusion === 'success' ? 'pass' : 'fail'
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function runsFor(sha) {
  const out = execFileSync('gh', ['run', 'list', '--workflow', 'ci.yml', '--commit', sha, '--json', 'status,conclusion,createdAt', '--limit', '20'], { encoding: 'utf8' })
  return JSON.parse(out)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [sha, minutes = '45'] = process.argv.slice(2)
  if (!sha) throw new Error('usage: node scripts/await-ci.mjs <commit sha> [minutes]')
  const deadline = Date.now() + Number(minutes) * 60_000
  for (;;) {
    const state = verdict(runsFor(sha))
    if (state === 'pass') {
      console.log(`CI passed on ${sha}.`)
      break
    }
    if (state === 'fail') {
      console.error(`::error::CI did not pass on ${sha}, so it is not released. Fix it, then tag the fixed commit.`)
      process.exit(1)
    }
    if (Date.now() > deadline) {
      console.error(`::error::CI on ${sha} had not finished after ${minutes} minutes, so nothing was released. Re-run this workflow once it has.`)
      process.exit(1)
    }
    console.log('Waiting for CI...')
    await sleep(30_000)
  }
}
