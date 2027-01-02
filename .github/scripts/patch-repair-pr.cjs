const PATCH_BRANCH = 'patch/patched-docker-release';
const REPAIR_LABEL = 'patch-repair';
const REPAIR_BRANCH_PATTERN = /^codex\/repair-patches-[1-9]\d*-[1-9]\d*$/;
const BOT = 'github-actions[bot]';

function isRepairPull(pull, repository, requireLabel = true) {
  return Boolean(
    pull?.user?.login === BOT &&
      pull.head?.repo?.full_name === repository &&
      pull.base?.repo?.full_name === repository &&
      pull.base.ref === PATCH_BRANCH &&
      REPAIR_BRANCH_PATTERN.test(pull.head.ref) &&
      (!requireLabel || pull.labels?.some(({ name }) => name === REPAIR_LABEL)),
  );
}

async function ensureLabel(github, repo) {
  try {
    await github.rest.issues.getLabel({ ...repo, name: REPAIR_LABEL });
  } catch (error) {
    if (error.status !== 404) throw error;
    try {
      await github.rest.issues.createLabel({
        ...repo,
        name: REPAIR_LABEL,
        color: '5319e7',
        description: 'Automated patch repair pull request',
      });
    } catch (createError) {
      if (createError.status !== 422) throw createError;
      // A concurrent creator may have created exactly this label. Verify it.
      await github.rest.issues.getLabel({ ...repo, name: REPAIR_LABEL });
    }
  }
}

async function openRepairs(github, repo) {
  const repository = `${repo.owner}/${repo.repo}`;
  const pulls = await github.paginate(github.rest.pulls.list, {
    ...repo,
    base: PATCH_BRANCH,
    state: 'open',
    per_page: 100,
  });
  // Fail closed for a legacy fixed branch left by an older workflow. It cannot
  // safely share the generation-specific lifecycle and must be resolved first.
  if (pulls.some((pull) => pull.user?.login === BOT &&
      pull.head?.repo?.full_name === repository &&
      pull.head.ref === 'codex/repair-patches')) {
    throw new Error('An open legacy patch repair PR exists; close it before starting a new repair.');
  }
  return pulls.filter((pull) => isRepairPull(pull, repository, false));
}

/** Find and label an existing bot-owned repair, or ensure the label exists for creation. */
async function findOrLabelRepair(github, repo) {
  const open = await openRepairs(github, repo);
  if (open.length > 1) throw new Error('Multiple open patch repair PRs; refusing to create another.');
  await ensureLabel(github, repo);
  if (!open.length) return null;
  const pull = open[0];
  if (!pull.labels?.some(({ name }) => name === REPAIR_LABEL)) {
    await github.rest.issues.addLabels({ ...repo, issue_number: pull.number, labels: [REPAIR_LABEL] });
  }
  return pull;
}

/** Only the same still-closed bot PR may own a deletable branch. */
async function cleanupRepair({ github, repo, eventPull, deleteBranch, dispatchBuild }) {
  const repository = `${repo.owner}/${repo.repo}`;
  if (!isRepairPull(eventPull, repository)) return 'ignored event';
  const { data: pull } = await github.rest.pulls.get({ ...repo, pull_number: eventPull.number });
  if (!isRepairPull(pull, repository) || pull.state !== 'closed' ||
      pull.head.ref !== eventPull.head.ref || pull.head.sha !== eventPull.head.sha ||
      pull.merged !== eventPull.merged || !/^[0-9a-f]{40}$/.test(pull.head.sha)) {
    return 'stale or reopened PR';
  }
  const branch = pull.head.ref;
  const { data: repositoryData } = await github.rest.repos.get(repo);
  if (branch === repositoryData.default_branch || branch === PATCH_BRANCH) return 'protected ref';
  const otherOpenPulls = await github.paginate(github.rest.pulls.list, {
    ...repo,
    head: `${repo.owner}:${branch}`,
    state: 'open',
    per_page: 100,
  });
  if (otherOpenPulls.some((candidate) => candidate.head?.repo?.full_name === repository &&
      candidate.head.ref === branch)) return 'branch used by an open PR';
  let ref;
  try {
    ({ data: ref } = await github.rest.repos.getBranch({ ...repo, branch }));
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  if (ref) {
    if (ref.protected || ref.commit.sha !== pull.head.sha) return 'protected or changed branch';
    // The lease protects ref identity even if it changes after this API check.
    // No PR code is checked out or executed by the privileged lifecycle job.
    await deleteBranch(branch, pull.head.sha);
  }
  if (pull.merged) await dispatchBuild();
  return ref ? 'deleted repair branch' : 'repair branch already absent';
}

module.exports = {
  PATCH_BRANCH,
  REPAIR_LABEL,
  isRepairPull,
  findOrLabelRepair,
  cleanupRepair,
};
