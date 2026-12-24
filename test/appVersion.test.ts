import assert from 'node:assert/strict';
import { test } from 'node:test';
import { versionFromLog } from '../scripts/app-version.mjs';

test('each day with a feature raises the minor version and other commits raise the patch', () => {
	const log = ['2026-01-01 chore: start', '2026-01-02 feat(ui): one'];
	assert.equal(versionFromLog(log.join('\n')), 'v0.1.0');
	log.push('2026-01-02 fix: two', '2026-01-02 feat: three', '2026-01-03 fix: four');
	assert.equal(versionFromLog(log.join('\n')), 'v0.1.3');
	log.push('2026-01-04 feat!: five');
	assert.equal(versionFromLog(log.join('\n')), 'v0.2.0');
	log.push('2026-01-05 feature list in the docs');
	assert.equal(versionFromLog(log.join('\n')), 'v0.2.1');
});
