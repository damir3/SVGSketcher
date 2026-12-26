import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import { commandGuide } from '../src/automation/guide';
import { createPageAgent, createPageTools, registerPageTools, type ModelContext } from '../src/automation/pageTools';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';

function setup(busy?: string) {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	const questions: string[] = [];
	const tools = createPageTools(
		createCommands({
			sketch,
			revision,
			name: () => 'Test',
			busy: () => busy,
			changed: () => {},
			restore: direction => sketch[direction](),
			newSketch: () => sketch.clear(),
			openFile: () => ({ notes: [] }),
			confirmReplace: async question => {
				questions.push(question);
				return false;
			},
			viewportState: () => undefined,
		})
	);
	const { help, call } = createPageAgent(tools);
	const edit = (operations: unknown[], more = {}) =>
		call('edit_sketch', { expectedVersion: revision.version, label: 'Test edit', operations, ...more }) as Promise<any>;
	return {
		sketch,
		revision,
		tools,
		questions,
		help,
		edit,
		call: call as (name: string, input?: unknown) => Promise<any>,
	};
}

describe('tools of the page', () => {
	it('let an agent read, draw, check and take back', async () => {
		const { sketch, call, edit } = setup();
		assert.equal((await call('get_status')).sketch.curves, 0);
		const { example } = await call('describe_commands');
		const made = await edit(example);
		assert.equal(made.degreesOfFreedom, 0);
		assert.equal((await call('get_sketch', { include: ['parameters'] })).version, made.version);
		assert.match(JSON.stringify(await call('measure', { targets: ['plate.bottom'] })), /"length":60\b/);
		assert.equal((await call('check_sketch')).error, undefined);
		assert.deepEqual((await call('undo_redo', { direction: 'undo' })).undone, ['Test edit']);
		assert.equal(sketch.lines.size, 0);
	});

	it('answer with what went wrong', async () => {
		const { sketch, call, edit } = setup();
		assert.equal((await call('draw_circle')).error, 'invalid_request');
		assert.match((await call('draw_circle')).message, /get_status, .*edit_sketch/);
		assert.match((await call('measure', { of: ['a'] })).message, /There is no "of" here/);
		assert.equal((await edit(commandGuide.example, { expectedVersion: 'old' })).error, 'version_conflict');
		assert.equal((await edit([{ op: 'remove', ids: ['nothing'] }])).error !== undefined, true);
		assert.equal(sketch.canUndo(), false);
		assert.equal((await setup('A dialog is open.').edit(commandGuide.example)).error, 'busy');
	});

	it('leave files and pictures to the user, in the guide too', async () => {
		const { sketch, call, edit, help } = setup();
		for (const operation of [
			{ op: 'place_image', path: 'plan.png' },
			{ op: 'set_image', id: 'Image-1', path: 'plan.png' },
		]) {
			const { error, message } = await edit([...commandGuide.example, operation]);
			assert.equal(error, 'unavailable');
			assert.match(message, /Add Image/);
		}
		assert.equal((await edit(commandGuide.example, { dryRun: true, picture: true })).error, 'unavailable');
		assert.equal(sketch.canUndo(), false);

		const guide = await call('describe_commands');
		assert.doesNotMatch(JSON.stringify([guide, help()]), /place_image|"path\b|--root|folder/);
		const { operations } = help().tools.find(({ name }) => name === 'edit_sketch')!.inputSchema.properties as any;
		for (const name of operations.items.properties.op.enum) assert.ok(guide.operations[name], name);
	});

	it('ask the user before unsaved changes are lost', async () => {
		const { sketch, call, edit, questions } = setup();
		await edit(commandGuide.example);
		assert.equal((await call('new_sketch')).error, 'needs_user');
		assert.equal(questions.length, 1);
		assert.equal(sketch.lines.size, 4);
	});

	it('are plain data for the browser, and one that it refuses does not stop the others', async t => {
		const { tools, sketch } = setup();
		const warn = t.mock.method(console, 'warn', () => {});
		const taken = new Map<string, Parameters<ModelContext['registerTool']>[0]>();
		await registerPageTools(
			{
				registerTool: async tool => {
					if (tool.name === 'measure') throw new Error('No');
					taken.set(tool.name, tool);
				},
			},
			tools
		);
		assert.equal(taken.size, tools.length - 1);
		assert.equal(warn.mock.callCount(), 1);
		for (const { inputSchema } of taken.values())
			assert.deepEqual(JSON.parse(JSON.stringify(inputSchema)), inputSchema);
		assert.deepEqual(taken.get('get_sketch')!.annotations, { readOnlyHint: true, untrustedContentHint: true });
		assert.equal(taken.get('edit_sketch')!.annotations.readOnlyHint, false);

		const { sketch: status } = (await taken.get('get_status')!.execute({})) as any;
		const input = { expectedVersion: status.version, label: 'Plate', operations: commandGuide.example };
		const stopped = (await taken.get('edit_sketch')!.execute(input, { signal: AbortSignal.abort() })) as any;
		assert.ok(stopped.error);
		assert.equal(sketch.canUndo(), false);
		const made = (await taken.get('edit_sketch')!.execute(input)) as any;
		assert.equal(made.degreesOfFreedom, 0);
	});
});
