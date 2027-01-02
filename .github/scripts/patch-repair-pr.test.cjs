const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { findOrLabelRepair, cleanupRepair, PATCH_BRANCH } = require('./patch-repair-pr.cjs');

const repo = { owner: 'owner', repo: 'fork' };
const fullName = 'owner/fork';
const branch = 'codex/repair-patches-123-1';
const sha = 'a'.repeat(40);
const nextSha = 'b'.repeat(40);
const makePull = (overrides = {}) => ({
  base: { ref: PATCH_BRANCH, repo: { full_name: fullName } },
  head: { ref: branch, sha, repo: { full_name: fullName } },
  labels: [{ name: 'patch-repair' }],
  merged: false,
  number: 99,
  state: 'closed',
  user: { login: 'github-actions[bot]' },
  ...overrides,
});

function fixture({ pull = makePull(), open = [], branchState = { protected: false, commit: { sha } },
  labelExists = true, defaultBranch = PATCH_BRANCH, deletionFails = false } = {}) {
  const calls = [];
  const github = { rest: {
    pulls: {
      get: async () => ({ data: pull }),
      list: async () => { throw new Error('Use paginate'); },
    },
    issues: {
      getLabel: async () => {
        if (!labelExists) throw Object.assign(new Error('not found'), { status: 404 });
      },
      createLabel: async (args) => { calls.push(['label-create', args.name]); },
      addLabels: async (args) => { calls.push(['label-add', args.issue_number, args.labels]); },
    },
    repos: {
      get: async () => ({ data: { default_branch: defaultBranch } }),
      getBranch: async () => {
        if (!branchState) throw Object.assign(new Error('not found'), { status: 404 });
        return { data: branchState };
      },
    },
  }, paginate: async (method, args) => {
    assert.equal(method, github.rest.pulls.list);
    assert.equal(args.state, 'open');
    return open;
  } };
  const cleanup = (eventPull = pull) => cleanupRepair({ github, repo, eventPull,
    deleteBranch: async (...args) => {
      calls.push(['delete', ...args]);
      if (deletionFails) throw new Error('stale lease');
    },
    dispatchBuild: async () => calls.push(['dispatch']),
  });
  return { calls, cleanup, github };
}

test('closed conflicting automated PR is deleted by its precise generation, without build dispatch', async () => {
  const f = fixture({ pull: makePull({ mergeable: false }) });
  assert.equal(await f.cleanup(), 'deleted repair branch');
  assert.deepEqual(f.calls, [['delete', branch, sha]]);
});

test('merged automated PR dispatches build only after cleanup', async () => {
  const f = fixture({ pull: makePull({ merged: true }) });
  assert.equal(await f.cleanup(), 'deleted repair branch');
  assert.deepEqual(f.calls, [['delete', branch, sha], ['dispatch']]);
});

test('already missing branch is harmless and preserves merged build dispatch', async () => {
  const f = fixture({ pull: makePull({ merged: true }), branchState: null });
  assert.equal(await f.cleanup(), 'repair branch already absent');
  assert.deepEqual(f.calls, [['dispatch']]);
});

test('ordinary, unlabeled, cross-repo, legacy, and malformed branch PRs never delete', async () => {
  for (const pull of [
    makePull({ user: { login: 'owner' } }),
    makePull({ labels: [] }),
    makePull({ head: { ref: branch, sha, repo: { full_name: 'other/fork' } } }),
    makePull({ head: { ref: 'codex/repair-patches', sha, repo: { full_name: fullName } } }),
    makePull({ head: { ref: `${branch}/more`, sha, repo: { full_name: fullName } } }),
    makePull({ base: { ref: 'main', repo: { full_name: fullName } } }),
  ]) {
    const f = fixture({ pull });
    assert.equal(await f.cleanup(), 'ignored event');
    assert.deepEqual(f.calls, []);
  }
});

test('reopened or changed PR cannot be deleted by an old close event', async () => {
  for (const pull of [
    makePull({ state: 'open' }),
    makePull({ head: { ref: branch, sha: nextSha, repo: { full_name: fullName } } }),
    makePull({ labels: [] }),
  ]) {
    const f = fixture({ pull });
    assert.equal(await f.cleanup(makePull()), 'stale or reopened PR');
    assert.deepEqual(f.calls, []);
  }
});

test('a changed, protected or reused ref and a default branch are not removed', async () => {
  for (const params of [
    { branchState: { protected: false, commit: { sha: nextSha } } },
    { branchState: { protected: true, commit: { sha } } },
    { defaultBranch: branch },
    { open: [makePull({ number: 100, state: 'open' })] },
  ]) {
    const f = fixture(params);
    assert.notEqual(await f.cleanup(), 'deleted repair branch');
    assert.deepEqual(f.calls, []);
  }
});

test('lease failure prevents any merged build dispatch', async () => {
  const f = fixture({ pull: makePull({ merged: true }), deletionFails: true });
  await assert.rejects(f.cleanup(), /stale lease/);
  assert.deepEqual(f.calls, [['delete', branch, sha]]);
});

test('existing labeled bot repair is reused without mutation', async () => {
  const existing = makePull({ state: 'open' });
  const f = fixture({ open: [existing] });
  assert.equal(await findOrLabelRepair(f.github, repo), existing);
  assert.deepEqual(f.calls, []);
});

test('existing unlabeled bot repair receives label; ordinary PR is ignored', async () => {
  const existing = makePull({ state: 'open', labels: [] });
  const f = fixture({ open: [makePull({ user: { login: 'owner' } }), existing], labelExists: false });
  assert.equal(await findOrLabelRepair(f.github, repo), existing);
  assert.deepEqual(f.calls, [['label-create', 'patch-repair'], ['label-add', existing.number, ['patch-repair']]]);
});

test('missing repair creates the label only; multiple and legacy PRs fail closed', async () => {
  const fresh = fixture({ labelExists: false });
  assert.equal(await findOrLabelRepair(fresh.github, repo), null);
  assert.deepEqual(fresh.calls, [['label-create', 'patch-repair']]);
  const multiple = fixture({ open: [makePull(), makePull({ number: 100 })] });
  await assert.rejects(findOrLabelRepair(multiple.github, repo), /Multiple open/);
  const legacy = fixture({ open: [makePull({ head: { ref: 'codex/repair-patches', sha, repo: { full_name: fullName } } })] });
  await assert.rejects(findOrLabelRepair(legacy.github, repo), /legacy/);
});

test('real Git lease rejects changed ref deletion and nonempty creation collision', () => {
  const dir = mkdtempSync(join(tmpdir(), 'patch-repair-lease-'));
  const local = join(dir, 'local');
  const remote = join(dir, 'remote');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const ref = `refs/heads/${branch}`;
  try {
    git('init', '--bare', remote);
    git('init', local);
    const commit = (message) => git('-C', local, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', message);
    commit('first');
    const old = git('-C', local, 'rev-parse', 'HEAD');
    git('-C', local, 'push', `--force-with-lease=${ref}:`, remote, `HEAD:${ref}`);
    commit('second');
    const current = git('-C', local, 'rev-parse', 'HEAD');
    assert.throws(() => git('-C', local, 'push', `--force-with-lease=${ref}:`, remote, `HEAD:${ref}`));
    git('-C', local, 'push', remote, `HEAD:${ref}`);
    assert.throws(() => git('-C', local, 'push', `--force-with-lease=${ref}:${old}`, remote, `:${ref}`));
    assert.equal(git('-C', remote, 'rev-parse', ref), current);
    git('-C', local, 'push', `--force-with-lease=${ref}:${current}`, remote, `:${ref}`);
    assert.throws(() => git('-C', remote, 'rev-parse', '--verify', ref));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
