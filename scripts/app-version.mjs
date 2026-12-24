import { execFileSync } from 'node:child_process';

/**
 * Version from commits listed oldest first as "YYYY-MM-DD subject". Each day with a feature commit
 * starts a new minor version, and every other commit after its first feature raises the patch number.
 */
export function versionFromLog(log) {
	const days = new Set();
	let commitsSinceBump = 0;
	for (const line of log.split('\n')) {
		const day = /^(\d{4}-\d{2}-\d{2}) feat(?:\([^)]+\))?!?:/.exec(line)?.[1];
		if (day && !days.has(day)) {
			days.add(day);
			commitsSinceBump = 0;
		} else {
			commitsSinceBump++;
		}
	}
	return `v0.${days.size}.${commitsSinceBump}`;
}

/** Version of the checked out commit, or "dev" without the full git history. */
export function appVersion(cwd) {
	const git = (...args) =>
		execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	try {
		if (git('rev-parse', '--is-shallow-repository') === 'true') return 'dev';
		return versionFromLog(git('log', '--reverse', '--topo-order', '--format=%as %s'));
	} catch {
		return 'dev';
	}
}
