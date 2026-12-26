import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateFilletGeometry, commitFilletsToSketch, getConnectedPrimitivesForPoint } from '../src/math/fillet';
import { calculateOffsetGeometry, commitOffsetToSketch, toggleOrExtendChain, type ChainItem } from '../src/math/offset';
import { SketchDocument } from '../src/model/sketch';
import { ArcEndpointsConstraint, OffsetConstraint, RadiusConstraint } from '../src/solver/constraints';

function offsetCurve(sketch: SketchDocument, id: string, type: ChainItem['type'], distance: number, flip: boolean) {
	const chain = toggleOrExtendChain(sketch, null, id, type, true)!;
	const geometry = calculateOffsetGeometry(sketch, chain, 'one_side', distance, distance, flip);
	const created = commitOffsetToSketch(sketch, chain, geometry, 'one_side', distance, distance, flip)!;
	return sketch.constraints.get(created.constraintIds[0]) as OffsetConstraint;
}

/** An 80 by 50 rectangle held on the origin, with radius-8 fillets at the given corners. */
function roundedRectangle(corners: number[]) {
	const sketch = new SketchDocument();
	sketch.addParameter('width', '80');
	const points = [
		[0, 0],
		[80, 0],
		[80, 50],
		[0, 50],
	].map(([x, y], i) => sketch.addPoint({ x, y }, i === 0));
	const lines = points.map((p, i) => sketch.addLine(p.id, points[(i + 1) % 4].id));
	const [a, b, c, d] = points.map(p => p.id);
	sketch.addHorizontalConstraint(a, b);
	sketch.addVerticalConstraint(b, c);
	sketch.addHorizontalConstraint(c, d);
	sketch.addVerticalConstraint(d, a);
	const width = sketch.addDistanceConstraint(a, b, 80, 0, 'horizontal')!;
	assert.ok(sketch.updateDimensionalConstraint(width.id, 'width'));
	sketch.addDistanceConstraint(b, c, 50, 0, 'vertical');
	commitFilletsToSketch(
		sketch,
		corners.map(i => {
			const [p1, p2] = getConnectedPrimitivesForPoint(sketch, points[i].id).primitives;
			const options = {
				cornerVertex: points[i].clone(),
				endPointId1: p1.endPointId,
				endPointId2: p2.endPointId,
			};
			const curves = [p1, p2].map(p => sketch.toGeoCurve(p.id, p.type)!);
			return {
				id: points[i].id,
				vertexPointId: points[i].id,
				primitive1: { type: p1.type, id: p1.id },
				primitive2: { type: p2.type, id: p2.id },
				...options,
				result: calculateFilletGeometry(curves[0], curves[1], 8, options)!,
			};
		})
	);
	assert.equal(sketch.solve().degreesOfFreedom, 0);
	const radius = [...sketch.constraints.values()].find(c => c instanceof RadiusConstraint)!;
	return { sketch, lines, radius };
}

/** The sketch is fully defined and every arc of the offset ends exactly at the end of its source, moved radially. */
function assertDefined(sketch: SketchDocument, offset: OffsetConstraint, message: string) {
	const result = sketch.lastSolverResult!;
	assert.equal(result.degreesOfFreedom, 0, message);
	assert.equal(result.status, 'CONVERGED', message);
	for (const pair of offset.pairs) {
		if (pair.kind !== 'circle') continue;
		const source = sketch.arcs.get(pair.origId)!;
		const child = sketch.arcs.get(pair.offId)!;
		const center = sketch.points.get(source.centerId)!;
		const scale = 1 + (pair.side * offset.targetDistance) / source.radius;
		const expected = [source.startPointId, source.endPointId].map(id =>
			sketch.points.get(id)!.clone().sub(center).multiplyScalar(scale).add(center)
		);
		for (const id of [child.startPointId, child.endPointId]) {
			const point = sketch.points.get(id)!;
			const error = Math.min(...expected.map(p => p.distanceTo(point)));
			assert.ok(error < 1e-5, `${message}: ${id} is ${error} off the junction`);
		}
	}
}

for (const corners of [
	[0, 3],
	[0, 1, 2, 3],
])
	for (const flip of [false, true]) {
		const name = `corners=${corners}, flip=${flip}`;
		test(`the offset of a fully defined rounded contour is fully defined: ${name}`, () => {
			const { sketch, lines, radius } = roundedRectangle(corners);
			const before = new Set(sketch.constraints.keys());
			const offset = offsetCurve(sketch, lines[0].id, 'line', 3, flip);
			assertDefined(sketch, offset, 'created');
			// Only the offset itself and the internal equations of its arcs.
			const added = [...sketch.constraints.values()].filter(c => !before.has(c.id) && c !== offset);
			assert.equal(added.length, corners.length);
			assert.ok(added.every(c => c instanceof ArcEndpointsConstraint));

			sketch.solve();
			assertDefined(sketch, offset, 'solved again');
			for (const width of ['90', '80', '100']) {
				assert.ok(sketch.updateParameter('width', 'width', width).success);
				assertDefined(sketch, offset, `width ${width}`);
			}
			for (const value of [10, 5, 8]) {
				assert.ok(sketch.updateDimensionalConstraint(radius.id, value));
				assertDefined(sketch, offset, `radius ${value}`);
			}
			sketch.restoreSnapshot(JSON.parse(JSON.stringify(sketch.takeSnapshot())));
			sketch.solve();
			assertDefined(sketch, sketch.constraints.get(offset.id) as OffsetConstraint, 'restored');
		});

		test(`a rounded offset stays fully defined when its arcs vanish and return: ${name}`, () => {
			const { sketch, lines } = roundedRectangle(corners);
			const offset = offsetCurve(sketch, lines[0].id, 'line', 3, flip);
			assert.ok(sketch.updateParameter('width', 'width', '100').success);
			for (const distance of [7.99, 8, 10, 3]) {
				assert.ok(sketch.updateDimensionalConstraint(offset.id, distance));
				assertDefined(sketch, offset, `distance ${distance}`);
				assert.equal(offset.pairs.length, flip && distance >= 8 ? 4 : 4 + corners.length);
			}
		});
	}

test('dragging a smooth junction of a fully defined offset does not move it', () => {
	const { sketch, lines } = roundedRectangle([0, 3]);
	const offset = offsetCurve(sketch, lines[0].id, 'line', 3, false);
	const pair = offset.pairs.find(p => p.kind === 'circle')!;
	assert.ok(pair.kind === 'circle');
	const point = sketch.points.get(sketch.arcs.get(pair.offId)!.startPointId)!;
	const start = point.clone();
	for (let i = 1; i <= 10; i++) {
		sketch.dragPoint(point.id, start.x + i, start.y + i);
		assert.ok(point.distanceTo(start) < 0.01, `moved by ${point.distanceTo(start)}`);
	}
	sketch.solve();
	assertDefined(sketch, offset, 'released');
});

test('an offset of a rounded offset is fully defined', () => {
	const { sketch, lines } = roundedRectangle([0, 1, 2, 3]);
	const inner = offsetCurve(sketch, lines[0].id, 'line', 3, false);
	const line = inner.pairs.find(p => p.kind === 'line')!;
	assert.ok(line.kind === 'line');
	const outer = offsetCurve(sketch, line.offLineId, 'line', 2, false);
	assertDefined(sketch, inner, 'inner');
	assertDefined(sketch, outer, 'outer');
	assert.ok(sketch.updateDimensionalConstraint(inner.id, 5));
	assertDefined(sketch, outer, 'after the first distance');
});

test('a dimension across smooth junctions of a fully defined offset is only a reference', () => {
	const { sketch, lines } = roundedRectangle([0, 1]);
	const offset = offsetCurve(sketch, lines[0].id, 'line', 3, false);
	const pair = offset.pairs.find(p => p.kind === 'line' && p.origLineId === lines[0].id)!;
	assert.ok(pair.kind === 'line');
	const distance = sketch.addDistanceConstraint(pair.offP1Id, pair.offP2Id, 64, 0, 'horizontal')!;
	assert.equal(distance.isReference, true);
	assert.equal(sketch.lastSolverResult!.degreesOfFreedom, 0);
});

for (const internal of [false, true])
	for (const flip of [false, true])
		test(`the junction of offset tangent arcs is held: internal=${internal}, flip=${flip}`, () => {
			const sketch = new SketchDocument();
			const point = (x: number, y: number, fixed = true) => sketch.addPoint({ x, y }, fixed).id;
			const junction = point(10, 0, false);
			const x = internal ? 4 : 16;
			const first = sketch.addArc(point(0, 0), point(0, 10), junction, 10, true);
			const second = sketch.addArc(point(x, 0), junction, point(x, -6), 6, internal);
			assert.ok(sketch.addTangentConstraint(first.id, second.id));
			assert.equal(sketch.solve().degreesOfFreedom, 0);

			const offset = offsetCurve(sketch, first.id, 'arc', 2, flip);
			const [a, b] = offset.pairs.map(p => sketch.arcs.get((p as { offId: string }).offId)!);
			const shared = [a.startPointId, a.endPointId].find(id => id === b.startPointId || id === b.endPointId)!;
			// Only the two loose ends of the open chain slide along their arcs.
			const { degreesOfFreedom, constrainedParams } = sketch.solve();
			assert.equal(degreesOfFreedom, 2);
			assert.ok(constrainedParams.has(`${shared}.x`) && constrainedParams.has(`${shared}.y`));
			assert.ok(Math.abs(sketch.points.get(shared)!.y) < 1e-9);
			assert.ok(Math.abs(Math.abs(sketch.points.get(shared)!.x - 10) - 2) < 1e-9);
		});

test('an offset follows a source that merely looks tangent into an ordinary corner', () => {
	const sketch = new SketchDocument();
	const start = sketch.addPoint({ x: 0, y: 0 });
	const corner = sketch.addPoint({ x: 10, y: 0 }, true);
	const line = sketch.addLine(start.id, corner.id);
	const center = sketch.addPoint({ x: 10, y: 5 }, true);
	sketch.addArc(center.id, corner.id, sketch.addPoint({ x: 15, y: 5 }, true).id, 5);
	const offset = offsetCurve(sketch, line.id, 'line', 1, false);
	start.y = 4;
	sketch.solve();
	const values = sketch.paramManager.getCurrentValues();
	for (const c of sketch.constraints.values())
		for (const error of c.evaluate(values)) assert.ok(Math.abs(error) < 1e-5, `${c.type}: ${error}`);
	assert.ok(offset.pairs.length >= 2);
});
