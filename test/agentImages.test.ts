import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCommands } from '../src/automation/commands';
import { SketchDocument } from '../src/model/sketch';
import { SketchRevision } from '../src/model/sketchRevision';

/** Pictures are of 1000 × 500 pixels here, unless their name says otherwise. */
function setup(browser = true) {
	const sketch = new SketchDocument();
	const revision = new SketchRevision(sketch);
	const discarded: string[] = [];
	const shown: any[] = [];
	let count = 0;
	const run = createCommands({
		sketch,
		revision,
		name: () => 'Test',
		busy: () => undefined,
		changed: () => {},
		restore: direction => sketch[direction](),
		newSketch: () => {},
		openFile: () => ({ notes: [] }),
		viewportState: () => undefined,
		...(browser
			? {
					loadImage: async ({ name }: { name: string }) => {
						if (name === 'broken.png') throw new Error('broken.png could not be read');
						const objectUrl = `blob:${++count}`;
						const [naturalWidth, naturalHeight] = name === 'square.png' ? [200, 200] : [1000, 500];
						return { objectUrl, naturalWidth, naturalHeight, discard: () => discarded.push(objectUrl) };
					},
					screenshot: async (options: unknown, draft: any) => {
						shown.push({ options, images: draft && [...draft.sketch.images.values()] });
						return { data: 'AA==', width: 1, height: 1 };
					},
				}
			: {}),
	}) as (command: string, params?: unknown) => Promise<any>;
	const edit = (operations: unknown[], more = {}) =>
		run('edit', { expectedVersion: revision.version, label: 'Test edit', operations, ...more });
	return { sketch, revision, run, edit, discarded, shown };
}
const file = (name = 'plan.png') => ({ name, data: 'AAAA' });
const pair = (a: number[], toA: number[], b: number[], toB: number[]) => [
	{ pixel: a, at: toA },
	{ pixel: b, at: toB },
];
const close = (actual: number, expected: number) =>
	assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

describe('an image under the drawing', () => {
	it('is placed by two of its places, as one step', async () => {
		const { sketch, edit, discarded } = setup();
		const report = await edit([
			{ op: 'place_image', file: file(), match: pair([100, 400], [0, 0], [900, 400], [80, 0]) },
		]);
		assert.deepEqual(report.created, [{ id: 'Image-1', type: 'image' }]);
		assert.deepEqual(report.images, [
			{ id: 'Image-1', fileName: 'plan.png', center: [40, 15], width: 100, height: 50, opacity: 0.5, pixels: [1000, 500] },
		]);
		assert.equal(report.notes, undefined);
		assert.equal(sketch.images.get('Image-1')?.objectUrl, 'blob:1');
		assert.deepEqual(discarded, []);
		sketch.undo();
		assert.equal(sketch.images.size, 0);
	});

	it('takes pixels of a smaller picture, and a slanted pair of places', async () => {
		const { sketch, edit } = setup();
		await edit([
			{ op: 'place_image', file: file(), pixelsOf: [500, 250], match: pair([50, 200], [0, 0], [450, 50], [80, 30]) },
		]);
		const { x, y, width, height } = sketch.images.get('Image-1')!;
		[[x, 40], [y, 15], [width, 100], [height, 50]].forEach(([a, b]) => close(a, b));
	});

	it('keeps to its angle, and says when another one fits', async () => {
		const { sketch, edit } = setup();
		const match = pair([0, 250], [0, 0], [1000, 250], [0, 100]);
		const { notes } = await edit([{ op: 'place_image', file: file(), match }]);
		assert.equal(sketch.images.get('Image-1')!.angle, 0);
		assert.match(notes[0], /Image-1: At an angle of 0 .* An angle of 90 makes them fit/);
		const turned = await edit([{ op: 'set_image', id: 'Image-1', match, angle: 90 }]);
		assert.equal(turned.notes, undefined);
		assert.deepEqual(turned.moved, ['Image-1']);
		const { x, y, width, angle } = sketch.images.get('Image-1')!;
		[[x, 0], [y, 50], [width, 100], [angle, 90]].forEach(([a, b]) => close(a, b));
	});

	it('is placed by its middle and width too, and changes only as asked', async () => {
		const { sketch, edit } = setup();
		await edit([{ op: 'place_image', file: file(), at: [10, 20], width: 200, opacity: 1 }]);
		const { images, moved } = await edit([{ op: 'set_image', id: 'Image-1', opacity: 0.2 }]);
		assert.equal(moved, undefined);
		assert.deepEqual(
			images.map(({ center, width, height, opacity }: any) => [center, width, height, opacity]),
			[[[10, 20], 200, 100, 0.2]]
		);
		await edit([{ op: 'set_image', id: 'Image-1', width: 50 }]);
		const { x, height } = sketch.images.get('Image-1')!;
		assert.deepEqual([x, height], [10, 25]);
	});

	it('gets another file, or the missing one back as it was', async () => {
		const { sketch, run, edit } = setup();
		await edit([{ op: 'place_image', file: file(), width: 100 }]);
		await edit([{ op: 'set_image', id: 'Image-1', file: file('square.png') }]);
		assert.equal(sketch.images.get('Image-1')!.height, 100);
		sketch.updateImage('Image-1', { objectUrl: undefined, height: 70 });
		assert.equal((await run('sketch')).images[0].fileMissing, true);
		const { images } = await edit([{ op: 'set_image', id: 'Image-1', file: file('square.png') }]);
		assert.deepEqual([images[0].height, images[0].fileMissing], [70, undefined]);
	});

	it('is removed by its ID', async () => {
		const { sketch, edit } = setup();
		await edit([{ op: 'place_image', file: file(), width: 100 }]);
		assert.deepEqual((await edit([{ op: 'remove', ids: ['Image-1'] }])).removed, ['Image-1']);
		assert.equal(sketch.images.size, 0);
	});

	it('is let go when nothing comes of the edit', async () => {
		const { sketch, edit, discarded, shown } = setup();
		const operation = { op: 'place_image', file: file(), width: 100 };
		const tried = await edit([operation], { dryRun: true, picture: { images: false } });
		assert.deepEqual([tried.dryRun, sketch.images.size, discarded], [true, 0, ['blob:1']]);
		assert.deepEqual([shown[0].options.images, shown[0].images.length], [false, 1]);
		await assert.rejects(edit([operation, { op: 'remove', ids: ['nothing'] }]), /There is no nothing/);
		await assert.rejects(edit([operation, { ...operation, file: file('broken.png') }]), /could not be read/);
		assert.deepEqual([sketch.images.size, discarded], [0, ['blob:1', 'blob:2', 'blob:3']]);
	});

	it('refuses what makes no sense', async () => {
		const { edit } = setup();
		const place = (more: object) => edit([{ op: 'place_image', file: file(), ...more }]);
		const good = pair([0, 0], [0, 0], [10, 0], [10, 0]);
		await assert.rejects(place({}), /how large the image is/);
		await assert.rejects(place({ match: good, width: 5 }), /leave out at and width/);
		await assert.rejects(place({ width: 5, pixelsOf: [10, 10] }), /pixelsOf goes with match/);
		await assert.rejects(place({ match: good.slice(1) }), /two places of the image/);
		await assert.rejects(place({ match: pair([0, 0], [0, 0], [1001, 0], [10, 0]) }), /is not in the image, which has 1000 × 500/);
		await assert.rejects(place({ match: pair([5, 5], [0, 0], [5, 5], [10, 0]) }), /two different places/);
		await assert.rejects(place({ width: 5, opacity: 2 }), /from 0 to 1/);
		await assert.rejects(place({ width: 5, angle: '45' }), /number of degrees/);
		await assert.rejects(place({ width: 5, file: file('a\\b.png') }), /cannot be placed/);
		await assert.rejects(edit([{ op: 'set_image', id: 'Image-9', width: 5 }]), /There is no image Image-9/);
	});

	it('needs a browser for the file, and nothing else', async () => {
		const { sketch, edit, run } = setup(false);
		await assert.rejects(edit([{ op: 'place_image', file: file(), width: 5 }]), /only in a browser/);
		const { objectUrl: _, ...image } = { fileName: 'a.png', x: 0, y: 0, width: 10, height: 5, angle: 0, opacity: 1, objectUrl: '' };
		sketch.addImage(image);
		await edit([{ op: 'set_image', id: 'Image-1', at: [5, 5] }]);
		assert.equal(sketch.images.get('Image-1')!.x, 5);
		assert.deepEqual((await run('saveCopy')).imagesByName, ['a.png']);
		await assert.rejects(
			edit([{ op: 'set_image', id: 'Image-1', match: pair([0, 0], [0, 0], [10, 0], [10, 0]) }]),
			/size of this image is not known/
		);
	});

	it('does not change what the check takes for near', async () => {
		const { edit, run } = setup();
		await edit([{ op: 'draw', geometry: [{ rect: { from: [0, 0], to: [30, 40] } }] }]);
		const { near } = await run('check');
		await edit([{ op: 'place_image', file: file(), width: 5000 }]);
		assert.equal((await run('check')).near, near);
	});
});
