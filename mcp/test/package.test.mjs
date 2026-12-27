import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('npx runs the packed server in a clean folder without network access', async context => {
	const cwd = mkdtempSync(join(tmpdir(), 'svg-sketcher-package-'));
	context.after(() => rmSync(cwd, { recursive: true, force: true }));
	const cache = join(cwd, 'cache');
	const pack = execFileSync('npm', ['pack', '--cache', cache, '--json', '--pack-destination', cwd], { encoding: 'utf8' });
	const [{ filename, files }] = JSON.parse(pack);
	const paths = files.map(file => file.path);
	assert.ok(paths.includes('dist/skills/svg-sketcher/SKILL.md'));
	assert.ok(paths.includes('dist/headless/fonts/Liberation-OFL.txt'));
	assert.equal(paths.filter(path => path.endsWith('.ttf')).length, 12);
	assert.ok(paths.filter(path => path.endsWith('.ttf')).every(path => path.includes('/Liberation')));
	const archive = join(cwd, filename);
	const packed = path => execFileSync('tar', ['-xOzf', archive, `package/${path}`], { encoding: 'utf8' });
	const manifest = JSON.parse(packed('package.json'));
	const license = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
	assert.equal(manifest.license, 'SEE LICENSE IN LICENSE');
	assert.equal(packed('LICENSE'), license);
	assert.equal(packed('dist/skills/svg-sketcher/LICENSE'), license);
	assert.equal(packed('dist/LICENSE-APACHE-2.0'), readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8'));
	const client = new Client({ name: 'package-test', version: '1.0.0' });
	await client.connect(new StdioClientTransport({
		command: 'npx',
		args: ['--offline', '--yes', '--cache', cache, `file:${archive}`, '--headless'],
		cwd,
	}));
	context.after(() => client.close());
	assert.equal(client.getServerVersion()?.version, manifest.version);
	const call = async (name, args = {}) => {
		const result = await client.callTool({ name, arguments: args });
		assert.ok(!result.isError, result.content[0].text);
		return JSON.parse(result.content[0].text);
	};
	const edit = async operations => {
		const { sketch } = await call('get_status');
		return call('edit_sketch', { expectedVersion: sketch.version, label: 'Plate', operations });
	};
	const skill = packed('dist/skills/svg-sketcher/SKILL.md');
	assert.match(skill, /^license: MATL-1\.0 \(see LICENSE\)$/m);
	const example = JSON.parse(skill.split('```json')[1].split('```')[0]);
	await edit(example);
	const hole = async () => (await call('measure', { targets: ['hole'] })).targets[0];
	assert.deepEqual((await hole()).center, [30, 20]);
	await edit([{ op: 'set_parameter', name: 'width', expression: 80 }]);
	await call('save_copy', { path: 'plate.svg' });
	await call('open_file', { path: 'plate.svg' });
	const measured = await hole();
	assert.deepEqual(measured.center, [40, 20]);
	assert.equal(measured.diameter, 12);
	const check = await call('check_sketch');
	assert.equal(check.clean, true);
	assert.equal(check.degreesOfFreedom, 0);
	await call('export_drawing', { path: 'plate.dxf' });
	assert.match(readFileSync(join(cwd, 'plate.dxf'), 'utf8'), /CIRCLE/);
	await edit([{ op: 'draw', geometry: [{ text: { text: 'Test', at: [2, 2], height: 5 } }] }]);
	const report = await call('export_drawing', { path: 'label.svg' });
	assert.equal(report.fontsReplaced, undefined);
	await call('save_copy', { path: 'labeled-plate.svg' });
	if (process.env.MCP_PACKAGE_OUTPUT) copyFileSync(archive, process.env.MCP_PACKAGE_OUTPUT);
});
