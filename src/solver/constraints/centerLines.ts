import { applyDrawingLineStyle, getPrimitiveStrokeAttrs, COLORS } from '../../canvas/styles';
import { createSvgElement, createSvgLine } from '../../canvas/svg';
import type { Viewport } from '../../canvas/viewport';
import { distanceToSegment } from '../../math/hitTest';
import { Vec2, type XY } from '../../math/vector';
import type { SketchDocument } from '../../model/sketch';
import { ConstraintPanel } from '../../ui/panels/constraints/constraintPanel';
import type { ConstraintType, JacobianEntry } from '../types';
import { BaseConstraint } from './base';
import type { ConstraintRenderContext } from './renderContext';

const near = 1e-6;
/** What lies on a curve is drawn over it, but the curve is easier to pick. */
const PICK_PENALTY_PX = 1;

/** One stroke, drawn from the first point to the second. */
export type CenterStroke = [from: Vec2, to: Vec2];

interface Round {
	center: Vec2;
	/** Along the main axis, and square to it. */
	radii: [number, number];
	/** Of the main axis. */
	angle: number;
	/** Whether the curve is there in a direction from its center. */
	covers(angle: number): boolean;
}

function readRound(sketch: SketchDocument, id: string): Round | null {
	const point = (pointId: string) => {
		const found = sketch.getPoint(pointId);
		return found ? Vec2.from(found) : null;
	};
	const whole = () => true;
	const circle = sketch.circles.get(id);
	if (circle) {
		const center = point(circle.centerId);
		return center && { center, radii: [circle.radius, circle.radius], angle: 0, covers: whole };
	}
	const arc = sketch.arcs.get(id);
	if (arc) {
		const [center, start, end] = [arc.centerId, arc.startPointId, arc.endPointId].map(point);
		if (!center || !start || !end) return null;
		const [from, to] = arc.clockwise ? [end, start] : [start, end];
		const turn = (angle: number) => {
			const part = (angle - center.angleToPoint(from)) % (2 * Math.PI);
			return part < -near ? part + 2 * Math.PI : part;
		};
		return {
			center,
			radii: [arc.radius, arc.radius],
			angle: 0,
			covers: angle => turn(angle) <= turn(center.angleToPoint(to)) + near,
		};
	}
	const ellipse = sketch.ellipses.get(id) ?? sketch.ellipticalArcs.get(id);
	if (ellipse) {
		const [center, major, minor] = [ellipse.centerId, ellipse.majorAxisPointId, ellipse.minorAxisPointId].map(point);
		if (!center || !major || !minor) return null;
		const radii: [number, number] = [center.distanceTo(major), center.distanceTo(minor)];
		return { center, radii, angle: center.angleToPoint(major), covers: whole };
	}
	const center = point(id);
	return center && { center, radii: [0, 0], angle: 0, covers: whole };
}

/** Thin dash-dot lines of a drawing. They go along with the curves and hold nothing. */
export abstract class CenterLinesConstraint extends BaseConstraint {
	/** How far the lines go past the curves, in sketch units (mm). */
	extend: number;

	constructor(id: string, type: ConstraintType, name: string, entityIds: string[], extend: number) {
		super(id, type, name, entityIds);
		// Drawn, but never solved.
		this.isReference = true;
		this.extend = extend;
	}

	abstract getStrokes(sketch: SketchDocument): CenterStroke[];

	override getEquationsCount(): number {
		return 0;
	}

	override evaluate(): number[] {
		return [];
	}

	override jacobian(): JacobianEntry[] {
		return [];
	}

	override render({ sketch, viewport, targetGroup, isSelected }: ConstraintRenderContext): void {
		const strokes = this.getStrokes(sketch);
		if (!strokes.length) return;
		const g = createSvgElement(
			'g',
			{ class: 'center-line-item', 'data-id': this.id, 'data-type': 'constraint' },
			targetGroup
		);
		const attrs = applyDrawingLineStyle(getPrimitiveStrokeAttrs(isSelected, true, COLORS.construction), 'centerline');
		for (const [from, to] of strokes) {
			createSvgLine(viewport.worldToScreen(from), viewport.worldToScreen(to), attrs, g);
		}
	}

	override distanceTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): number | null {
		const distances = this.getStrokes(sketch).map(([from, to]) =>
			distanceToSegment(screen, viewport.worldToScreen(from), viewport.worldToScreen(to))
		);
		return distances.length ? Math.min(...distances) + PICK_PENALTY_PX : null;
	}

	protected override createSidebarPanel(): ConstraintPanel {
		return new ConstraintPanel({
			constraint: this,
			title: this.name,
			fields: [
				{
					id: `insp-center-extend-${this.id}`,
					label: 'Extend',
					unit: 'mm',
					min: 0,
					step: 0.5,
					getValue: () => this.extend,
					onChange: (value, { sketch }) => {
						const extend = Number(value);
						if (!Number.isFinite(extend) || extend < 0 || extend === this.extend) return;
						sketch.pushHistory();
						this.extend = extend;
						sketch.notify();
					},
				},
			],
		});
	}
}

/** A cross at the center of a circle, an arc or an ellipse, or at a point. */
export class CenterMarkConstraint extends CenterLinesConstraint {
	readonly targetId: string;
	/** The center of a ring of holes: the cross turns towards it. */
	declare readonly aroundId?: string;

	constructor(id: string, targetId: string, extend: number, aroundId?: string) {
		super(id, 'center_mark', 'Center Mark', aroundId ? [targetId, aroundId] : [targetId], extend);
		this.targetId = targetId;
		if (aroundId) this.aroundId = aroundId;
	}

	override getStrokes(sketch: SketchDocument): CenterStroke[] {
		const round = readRound(sketch, this.targetId);
		if (!round) return [];
		const { center, radii } = round;
		const around = this.aroundId === undefined ? undefined : sketch.getPoint(this.aroundId);
		const turned = around && center.distanceTo(around) > near ? around : undefined;
		const angle = turned ? center.angleToPoint(turned) : round.angle;
		// Strokes that start at the center have a long dash there, and not a gap.
		return [0, 1].flatMap(axis => {
			const reach = radii[axis] + this.extend;
			if (reach <= near || (axis === 1 && turned && hasRing(sketch, turned, center))) return [];
			const step = Vec2.fromPolar(reach, angle + (axis * Math.PI) / 2);
			return [step, step.clone().multiplyScalar(-1)].map(
				(side): CenterStroke => [center.clone(), center.clone().add(side)]
			);
		});
	}
}

/** Whether a centerline circle goes through the hole already. */
function hasRing(sketch: SketchDocument, around: XY, hole: Vec2): boolean {
	const distance = hole.distanceTo(around);
	const tolerance = 1e-4 * Math.max(1, distance);
	return [...sketch.circles.values()].some(({ lineType, centerId, radius }) => {
		if (lineType !== 'centerline' || Math.abs(radius - distance) > tolerance) return false;
		const center = sketch.getPoint(centerId);
		return !!center && Vec2.from(center).distanceTo(around) <= tolerance;
	});
}

/** An axis through two centers, or midway between two lines. */
export class CenterlineConstraint extends CenterLinesConstraint {
	readonly firstId: string;
	readonly secondId: string;

	constructor(id: string, firstId: string, secondId: string, extend: number) {
		super(id, 'centerline', 'Centerline', [firstId, secondId], extend);
		this.firstId = firstId;
		this.secondId = secondId;
	}

	override getStrokes(sketch: SketchDocument): CenterStroke[] {
		const ids = [this.firstId, this.secondId];
		const lines = ids.map(id => {
			const line = sketch.lines.get(id);
			const ends = line && [sketch.getPoint(line.p1Id), sketch.getPoint(line.p2Id)];
			return ends?.[0] && ends[1] ? ([Vec2.from(ends[0]), Vec2.from(ends[1])] as CenterStroke) : null;
		});
		if (lines[0] && lines[1]) return this.between(lines[0], lines[1]);
		const [first, second] = ids.map(id => readRound(sketch, id));
		if (!first || !second || first.center.distanceTo(second.center) <= near) return [];
		const end = (round: Round, angle: number) => {
			const [a, b] = round.radii;
			const own = angle - round.angle;
			// The distance from the center of an ellipse to its edge in this direction.
			const radius = a > 0 && b > 0 ? 1 / Math.hypot(Math.cos(own) / a, Math.sin(own) / b) : 0;
			const reach = (round.covers(angle) ? radius : 0) + this.extend;
			return round.center.clone().add(Vec2.fromPolar(reach, angle));
		};
		return [
			[end(first, second.center.angleToPoint(first.center)), end(second, first.center.angleToPoint(second.center))],
		];
	}

	private between([a, b]: CenterStroke, [c, d]: CenterStroke): CenterStroke[] {
		const u = b.clone().sub(a);
		const v = d.clone().sub(c);
		if (u.length() <= near || v.length() <= near) return [];
		u.divideScalar(u.length());
		v.divideScalar(v.length());
		if (u.dot(v) < 0) v.multiplyScalar(-1);
		const direction = u.clone().add(v);
		direction.divideScalar(direction.length());
		const turn = u.cross(v);
		const base =
			Math.abs(turn) < near
				? a.clone().add(c).multiplyScalar(0.5)
				: a.clone().addScaledVector(u, c.clone().sub(a).cross(v) / turn);
		const along = [a, b, c, d].map(point => point.clone().sub(base).dot(direction));
		return [
			[
				base.clone().addScaledVector(direction, Math.min(...along) - this.extend),
				base.clone().addScaledVector(direction, Math.max(...along) + this.extend),
			],
		];
	}
}
