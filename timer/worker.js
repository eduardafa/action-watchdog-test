const REPO = 'eduardafa/action-watchdog'
const ATTEMPTS = 3
export const WORKFLOW_BY_SCHEDULE = { '5 * * * *': 'watch.yml', '25 * * * *': 'rebuild.yml' }

export async function startWorkflow(workflow, key, pause = 5_000) {
  let problem
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, pause))
    try {
      const response = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json', 'User-Agent': 'action-watchdog-timer' },
        body: JSON.stringify({ ref: 'main' }),
        signal: AbortSignal.timeout(15_000),
      })
      if (response.ok) return console.log(`started ${workflow}`)
      problem = `GitHub answered ${response.status}`
      if (response.status < 500) break
    } catch (error) {
      problem = error.message
    }
  }
  throw new Error(`could not start ${workflow}: ${problem}`)
}

export default {
  async scheduled(controller, env) {
    await startWorkflow(WORKFLOW_BY_SCHEDULE[controller.cron], env.GITHUB_KEY)
  },
}
