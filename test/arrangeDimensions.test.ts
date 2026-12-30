import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crowdedLabels, dimensionPlacement, placeDimension } from '../src/automation/dimensionLayout';
import { Viewport } from '../src/canvas/viewport';
import { SketchDocument } from '../src/model/sketch';
import { arrangeForUser } from '../src/ui/arrangeDimensions';

/** A plate of 80 × 40 with the labels of its dimensions on each other. */
function setup() {
	const sketch = new SketchDocument();
	const points = [
		[0, 0],
		[80, 0],
		[80, 40],
		[0, 40],
	].map(([x, y]) => sketch.addPoint({ x, y }).id);
	points.forEach((point, index) => sketch.addLine(point, points[(index + 1) % 4]));
	const hole = sketch.addPoint({ x: 25, y: 20 }).id;
	const dimensions = [
		sketch.addDistanceConstraint(points[0], points[1], 80, 0)!,
		sketch.addDistanceConstraint(points[1], points[2], 40, 0)!,
		sketch.addDistanceConstraint(points[0], hole, 25, 0, 'horizontal')!,
	];
	for (const dimension of dimensions) placeDimension(sketch, dimension, [30, 22]);
	const canvas = new Viewport(630, 690);
	const places = () => dimensions.map(({ id }) => dimensionPlacement(sketch.constraints.get(id)!));
	/** How far apart the lines of the two horizontal dimensions are, in pixels, with the whole sketch in view. */
	const rowGap = (view: Viewport) => {
		view.fitToBounds(sketch.getBoundingBox()!);
		const [wide, short] = [dimensions[0], dimensions[2]].map(({ id }) => {
			const { span } = sketch.constraints.get(id)!.getFootprint!(sketch, view)!;
			return span![0].y;
		});
		return Math.abs(wide - short);
	};
	return { sketch, dimensions, canvas, places, rowGap };
}

describe('Arrange Dimensions', () => {
	it('clears the labels of all dimensions, as one step to undo', () => {
		const { sketch, canvas, places } = setup();
		const before = places();
		const points = JSON.stringify([...sketch.points.values()].map(({ x, y }) => [x, y]));
		assert.ok(crowdedLabels(sketch).length);
		assert.equal(arrangeForUser(sketch, canvas), 'Arranged: 3 labels');
		assert.deepEqual(crowdedLabels(sketch), []);
		assert.equal(JSON.stringify([...sketch.points.values()].map(({ x, y }) => [x, y])), points);
		sketch.undo();
		assert.deepEqual(places(), before);
		assert.equal(sketch.lines.size, 4);
	});

	it('leaves nothing to undo when all is well', () => {
		const { sketch, canvas, places } = setup();
		arrangeForUser(sketch, canvas);
		const arranged = places();
		assert.equal(arrangeForUser(sketch, canvas), 'All dimensions are in the best places');
		assert.deepEqual(places(), arranged);
		sketch.undo();
		assert.notDeepEqual(places(), arranged);
	});

	it('moves only the selected dimensions, and keeps them selected', () => {
		const { sketch, dimensions, canvas, places } = setup();
		const before = places();
		sketch.selectEntity(dimensions[1].id, 'constraint', false);
		assert.equal(arrangeForUser(sketch, canvas), 'Arranged: 1 label');
		const after = places();
		assert.deepEqual([after[0], after[2]], [before[0], before[2]]);
		assert.notEqual(after[1], before[1]);
		assert.match(arrangeForUser(sketch, canvas), /^The selected dimensions/);
		assert.deepEqual([...sketch.selection.constraintIds], [dimensions[1].id]);
	});

	it('keeps the rows apart in a small window too, whatever its zoom is now', () => {
		const { sketch, canvas, places, rowGap } = setup();
		canvas.zoom = 90;
		arrangeForUser(sketch, canvas);
		assert.ok(rowGap(new Viewport(630, 690)) > 20);
		const arranged = places();
		canvas.zoom = 0.5;
		arrangeForUser(sketch, canvas);
		assert.deepEqual(places(), arranged);
	});
});
