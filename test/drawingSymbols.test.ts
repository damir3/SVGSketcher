import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arrangeDimensions } from '../src/automation/dimensionLayout';
import { finishSymbol, FRAME_HEIGHT, toleranceFrame } from '../src/canvas/drawingSymbols';
import { findLineNear } from '../src/canvas/hitTesting';
import { DatumFeatureTool, GeometricToleranceTool, SurfaceFinishTool } from '../src/canvas/tools';
import { Viewport } from '../src/canvas/viewport';
import { Vec2 } from '../src/math/vector';
import { readDatums, toleranceKinds } from '../src/model/drawingSymbols';
import { addNote, createDatum, createSurfaceFinish, createTolerance, nextDatumLetter } from '../src/model/notes';
import { SketchDocument } from '../src/model/sketch';
import type {
	DatumFeatureConstraint,
	GeometricToleranceConstraint,
	SurfaceFinishConstraint,
} from '../src/solver/constraints';

/** A plate of 60 × 40 with its sides: bottom, right, top, left. */
function plate() {
	const sketch = new SketchDocument();
	const corners = [
		[0, 0],
		[60, 0],
		[60, 40],
		[0, 40],
	].map(([x, y]) => sketch.addPoint(new Vec2(x, y)));
	const sides = corners.map((corner, i) => sketch.addLine(corner.id, corners[(i + 1) % 4].id).id);
	return { sketch, corners, sides, view: new Viewport(800, 600) };
}
const notes = (sketch: SketchDocument) =>
	[...sketch.constraints.values()].filter(({ type }) => /surface_finish|tolerance|datum/.test(type)) as any[];

describe('symbols of a drawing', () => {
	it('are saved, undone and removed with their curve, and hold nothing', () => {
		const { sketch, sides } = plate();
		const before = sketch.constraints.size;
		sketch.beginTransaction();
		addNote(sketch, createSurfaceFinish(sketch, sides[2], { text: 'Ra 3.2' }, {}, 'n1'));
		const content = {
			kind: 'position',
			tolerance: '0.1',
			diameter: true,
			modifier: 'M',
			datums: ['A', 'B-C'],
		} as const;
		addNote(sketch, createTolerance(sketch, sides[1], content, { at: new Vec2(80, 30) }, 'n2'));
		addNote(sketch, createDatum(sketch, sides[0], 'A', { at: new Vec2(30, -15) }, 'n3'));
		sketch.commitTransaction(false);
		assert.equal(notes(sketch).length, 3);
		assert.equal(
			notes(sketch).reduce((sum, note) => sum + note.getEquationsCount(), 0),
			0
		);
		assert.equal(nextDatumLetter(sketch), 'B');

		const opened = new SketchDocument();
		assert.ok(opened.importSVG(sketch.exportSVG()).success);
		const saved = (each: SketchDocument) => JSON.parse(JSON.stringify(each.takeSnapshot().constraints));
		assert.deepEqual(saved(opened), saved(sketch));

		sketch.undo();
		assert.equal(sketch.constraints.size, before);
	});

	it('go when their curve is deleted', () => {
		const { sketch, sides } = plate();
		addNote(sketch, createDatum(sketch, sides[0], 'A', {}, 'n3'));
		sketch.selectEntity(sides[0], 'line', false);
		sketch.deleteSelected();
		assert.equal(notes(sketch).length, 0);
	});

	it('a surface symbol stands on the curve only where it can be read', () => {
		const { sketch, sides } = plate();
		const [bottom, right, top, left] = sides.map(id => createSurfaceFinish(sketch, id, { text: 'Ra 3.2' })!);
		assert.equal(top.standOn(sketch, new Vec2(30, 60)), true);
		assert.equal(left.standOn(sketch, new Vec2(-20, 20)), true);
		assert.equal(right.standOn(sketch, new Vec2(80, 20)), false, 'it would be read from the left');
		assert.equal(bottom.standOn(sketch, new Vec2(30, -20)), false, 'it would be upside down');
		const view = new Viewport(800, 600);
		const { label, fixed } = top.getFootprint(sketch, view)!;
		assert.ok(fixed && label.center.y < view.worldToScreen(new Vec2(30, 40)).y, 'above the top');
		const side = left.getFootprint(sketch, view)!.label;
		assert.ok(Math.abs(side.angle + Math.PI / 2) < 1e-3);
		assert.ok(side.center.x < view.worldToScreen(new Vec2(0, 20)).x);

		// Dragged away it gets an arrow, and dragged back it stands on the curve again.
		top.moveLabelTo(view.worldToScreen(new Vec2(50, 70)), sketch, view);
		assert.equal(top.standsOn, undefined);
		assert.equal(top.getFootprint(sketch, view)!.lines.length, 2);
		top.moveLabelTo(view.worldToScreen(new Vec2(30, 40)).add(new Vec2(2, -4)), sketch, view);
		assert.ok(top.standsOn);
	});

	it('are arranged clear of the drawing, except those that stand on it', () => {
		const { sketch, sides, view } = plate();
		const frame = addNote(
			sketch,
			createTolerance(sketch, sides[1], { kind: 'flatness', tolerance: '0.05' }, { at: new Vec2(30, 20) }, 'n1')
		)!;
		const finish = createSurfaceFinish(sketch, sides[2], { text: 'Ra 3.2' }, {}, 'n2')!;
		finish.standOn(sketch, new Vec2(30, 60));
		addNote(sketch, finish);
		arrangeDimensions(sketch);
		assert.ok(finish.standsOn);
		assert.ok(view.screenToWorld(frame.getFootprint(sketch, view)!.anchor).x > 60, 'out of the plate');
	});

	it('have the parts that they say', () => {
		const frame = toleranceFrame({ kind: 'position', value: 'Ø0.1', modifier: 'M', datums: ['A', 'B'] });
		assert.deepEqual(
			frame.texts.map(({ text }) => text),
			['Ø0.1', 'M', 'A', 'B']
		);
		assert.ok(frame.width > 4 * FRAME_HEIGHT);
		for (const kind of toleranceKinds) {
			const { paths, circles, width } = toleranceFrame({ kind, value: '1', datums: [] });
			const points = paths.flatMap(path => path.points);
			assert.ok(paths.length + circles.length > 2, kind);
			assert.ok(
				points.every(({ x, y }) => x >= 0 && x <= width && Math.abs(y) <= FRAME_HEIGHT / 2 + 1e-9),
				kind
			);
		}
		assert.doesNotThrow(() => toleranceFrame({ kind: 'toString' as any, value: '1', datums: [] }));
		assert.equal(finishSymbol('any', '').paths.length, 1);
		assert.equal(finishSymbol('machined', 'Ra 1').paths.length, 2);
		assert.equal(finishSymbol('unmachined', '').circles.length, 1);
		assert.deepEqual(readDatums(' a, b-c '), ['A', 'B-C']);
		assert.equal(readDatums('A B C D'), null);
		assert.equal(readDatums('A1'), null);
	});
});

describe('tools for symbols', () => {
	function start(tool: SurfaceFinishTool | GeometricToleranceTool | DatumFeatureTool) {
		const { sketch, view, sides } = plate();
		const ctx: any = {
			sketch,
			viewport: view,
			svg: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
			renderer: { clearPreviews: () => {} },
			requestRender: () => {},
			setCursor: () => {},
			showToast: () => {},
			findPointNear: () => null,
			findLineNear: (screen: Vec2) => findLineNear(sketch, view, screen, 'leader'),
			findCircleNear: () => null,
			findArcNear: () => null,
			findSplineNear: () => null,
			findConstraintNear: () => null,
		};
		tool.activate(ctx);
		const click = (x: number, y: number) => {
			const world = new Vec2(x, y);
			tool.onMouseDown({ world, screen: view.worldToScreen(world), raw: {} } as any);
		};
		return { sketch, sides, click };
	}

	it('a surface finish near its curve stands on it', () => {
		const tool = new SurfaceFinishTool();
		const { sketch, sides, click } = start(tool);
		click(20, 40);
		click(20, 41);
		tool.popup.updateValues({ text: 'Ra 1.6', finish: 'any' });
		tool.popup.onCommit!();
		const [note] = notes(sketch) as SurfaceFinishConstraint[];
		assert.deepEqual([note.targetId, note.text, note.finish, Math.abs(note.standsOn!)], [sides[2], 'Ra 1.6', 'any', 1]);
		sketch.undo();
		assert.equal(notes(sketch).length, 0);
	});

	it('a tolerance needs a value and good letters', () => {
		const tool = new GeometricToleranceTool();
		const { sketch, click } = start(tool);
		click(20, 40);
		click(30, 70);
		tool.popup.onCommit!();
		assert.equal(notes(sketch).length, 0);
		tool.popup.updateValues({ kind: 'parallelism', tolerance: '0.02', datums: '1' });
		tool.popup.onCommit!();
		assert.equal(notes(sketch).length, 0);
		tool.popup.updateValues({ datums: 'a' });
		tool.popup.onCommit!();
		const [note] = notes(sketch) as GeometricToleranceConstraint[];
		assert.deepEqual([note.kind, note.tolerance, note.datums, note.modifier], ['parallelism', '0.02', ['A'], 'none']);
	});

	it('a datum takes the next letter', () => {
		const tool = new DatumFeatureTool();
		const { sketch, click } = start(tool);
		for (const y of [55, 60]) {
			click(20, 40);
			click(20, y);
			tool.popup.onCommit!();
		}
		assert.deepEqual(
			(notes(sketch) as DatumFeatureConstraint[]).map(({ letter }) => letter),
			['A', 'B']
		);
	});
});
