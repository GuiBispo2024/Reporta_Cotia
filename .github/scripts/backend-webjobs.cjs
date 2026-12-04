const fs = require('node:fs');
const path = require('node:path');
const jobs = ['queue-publisher', 'queue-worker', 'notifications-worker'];
function validateWebJobs(root, { executable = process.platform === 'linux' } = {}) {
  const continuous = path.join(root, 'App_Data/jobs/continuous');
  if (JSON.stringify(fs.readdirSync(continuous).sort()) !== JSON.stringify([...jobs].sort())) throw Error('Unexpected or missing continuous WebJob');
  for (const job of jobs) {
    const directory = path.join(root, 'App_Data/jobs/continuous', job);
    const script = path.join(directory, 'run.sh');
    const text = fs.readFileSync(script, 'utf8');
    if (text.includes('\r') || !text.startsWith('#!/usr/bin/env bash\n') || !text.includes(`exec node scripts/webjob.js ${job}\n`)
      || !text.includes('cd "${REPORTA_APP_ROOT:-/home/site/wwwroot}"') || /npm (?:ci|install)|migrate|seed/.test(text)) throw Error('Invalid WebJob entrypoint');
    if (executable && !(fs.statSync(script).mode & 0o111)) throw Error('WebJob script must be executable');
    const settings = JSON.parse(fs.readFileSync(path.join(directory, 'settings.job')));
    if (settings.is_singleton !== true || settings.stopping_wait_time !== 240 || settings.shutdownGraceTimeLimit !== 300 || settings.schedule || settings.run_mode && settings.run_mode !== 'continuous') throw Error('Invalid WebJob settings');
  }
  if (!fs.existsSync(path.join(root, 'scripts/webjob.js'))) throw Error('Missing WebJob launcher');
  return jobs.length;
}
module.exports = { jobs, validateWebJobs };
