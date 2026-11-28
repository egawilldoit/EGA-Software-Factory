'use strict';

function githubRepository(origin) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(origin);
  if (!match || [match[1], match[2]].some(part => part === '.' || part === '..')) {
    throw new Error('Expected origin to identify a GitHub.com repository.');
  }
  return `${match[1]}/${match[2]}`;
}

function currentApproval(reviews, sha) {
  const decisions = new Map();
  for (const review of reviews) {
    if (review.user && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) {
      decisions.set(review.user, review);
    }
  }
  const latest = [...decisions.values()];
  return {
    approved: latest.some(review => review.state === 'APPROVED' && review.sha === sha),
    changesRequested: latest.some(review => review.state === 'CHANGES_REQUESTED'),
  };
}

function readPullRequest(gh, { repo, pr, branch, base, requireGreenCI }) {
  const api = (...args) => JSON.parse(gh(['api', '--hostname', 'github.com', ...args]));
  const endpoint = `repos/${repo}/pulls`;
  const pages = (path, key) => api('--paginate', '--slurp', path).flatMap(page => {
    const records = key ? page[key] : page;
    if (!Array.isArray(records)) throw new Error('Incomplete paginated GitHub data.');
    return records;
  });
  let state;
  let reviews;
  try {
    const fields = 'number,state,isDraft,headRefOid,baseRefOid,baseRefName,mergeable,mergeStateStatus,reviewDecision,reviews';
    const selector = pr || branch;
    if (!selector) throw new Error('A PR number is required for detached HEAD.');
    const data = JSON.parse(gh(['pr', 'view', '--repo', `github.com/${repo}`, '--json', fields, '--', selector]));
    if (!Number.isSafeInteger(data.number) || !Array.isArray(data.reviews) ||
        !data.headRefOid || !data.baseRefOid || !data.mergeStateStatus ||
        typeof data.isDraft !== 'boolean' || typeof data.state !== 'string') {
      throw new Error('Incomplete GraphQL pull request data.');
    }
    state = {
      number: data.number, open: data.state === 'OPEN', draft: data.isDraft,
      head: data.headRefOid, baseSha: data.baseRefOid, base: data.baseRefName,
      mergeable: data.mergeable === 'MERGEABLE' ? true : data.mergeable === 'CONFLICTING' ? false : null,
      mergeState: data.mergeStateStatus,
      reviewDecision: data.reviewDecision,
    };
    reviews = data.reviews.map(review => ({
      user: review.author?.login, sha: review.commit?.oid, state: review.state,
    }));
  } catch {
    if (!pr) {
      if (!branch) throw new Error('A PR number is required for detached HEAD.');
      const owner = repo.split('/')[0];
      const matches = pages(`${endpoint}?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&base=${encodeURIComponent(base)}`);
      if (matches.length !== 1) throw new Error('No unique open PR found. Specify --pr.');
      pr = String(matches[0].number);
    }
    const data = api(`${endpoint}/${pr}`);
    if (typeof data.draft !== 'boolean' || typeof data.state !== 'string' ||
        !data.head?.sha || !data.base?.sha || data.base.repo?.full_name?.toLowerCase() !== repo.toLowerCase()) {
      throw new Error('Incomplete REST pull request data.');
    }
    state = {
      number: data.number, open: data.state === 'open', draft: data.draft,
      head: data.head.sha, baseSha: data.base.sha, base: data.base.ref,
      mergeable: data.mergeable, mergeState: data.mergeable_state?.toUpperCase(),
    };
    reviews = pages(`${endpoint}/${pr}/reviews?per_page=100`).map(review => ({
      user: review.user?.login, sha: review.commit_id, state: review.state,
    }));
  }

  if (!Number.isSafeInteger(state.number) || state.number < 1 ||
      (pr && String(state.number) !== String(pr))) throw new Error('Unexpected PR identity.');
  Object.assign(state, currentApproval(reviews, state.head));
  if (requireGreenCI) {
    if (!/^[a-f0-9]{40}$/.test(state.head)) throw new Error('Invalid hosted head SHA.');
    const commit = `repos/${repo}/commits/${state.head}`;
    const checks = pages(`${commit}/check-runs?per_page=100&filter=latest`, 'check_runs');
    const statuses = pages(`${commit}/statuses?per_page=100`);
    const latestStatuses = new Map();
    for (const status of statuses) {
      if (!latestStatuses.has(status.context)) latestStatuses.set(status.context, status.state);
    }
    state.hasCI = checks.length + latestStatuses.size > 0;
    state.greenCI = (checks.some(check => check.conclusion === 'success') || latestStatuses.size > 0) && checks.every(check =>
      check.head_sha === state.head && check.status === 'completed' &&
      ['success', 'neutral', 'skipped'].includes(check.conclusion)) &&
      [...latestStatuses.values()].every(value => value === 'success');
  }
  return state;
}

function mergePullRequest(gh, repo, number, sha) {
  const result = JSON.parse(gh(['api', '--hostname', 'github.com', '--method', 'PUT',
    `repos/${repo}/pulls/${number}/merge`, '-f', `sha=${sha}`]));
  if (result.merged !== true) throw new Error('GitHub did not confirm the merge.');
  return result.sha;
}

module.exports = { githubRepository, readPullRequest, mergePullRequest };
