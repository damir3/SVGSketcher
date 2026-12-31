import type { Viewport } from '../../canvas/viewport';
import { pointsAtCurveParameters } from '../../math/curvePath';
import { Vec2, type XY } from '../../math/vector';
import type { SketchDocument } from '../../model/sketch';
import type { ConstraintFieldConfig } from '../../ui/panels/constraints/types';
import type { ConstraintType, JacobianEntry } from '../types';
import { BaseConstraint } from './base';

/** Something written at a point or a curve. It goes along with them and holds nothing. */
export abstract class NoteConstraint extends BaseConstraint {
	readonly targetId: string;
	/** Where on the curve it is, as a parameter of the curve. */
	along: number;
	/** From there to the place of the note, in sketch units (mm). */
	offset: XY;

	constructor(id: string, type: ConstraintType, name: string, targetId: string, along: number, offset: XY) {
		super(id, type, name, [targetId], 1, false, true);
		// Like a measured dimension, it is drawn but never solved.
		this.isReference = true;
		this.targetId = targetId;
		this.along = along;
		this.offset = { x: offset.x, y: offset.y };
	}

	/** The input of the inspector where a double click starts to edit. */
	abstract get editId(): string;

	override getEquationsCount(): number {
		return 0;
	}

	override evaluate(): number[] {
		return [];
	}

	override jacobian(): JacobianEntry[] {
		return [];
	}

	/** The place on the point or the curve. */
	getTip(sketch: SketchDocument): Vec2 | null {
		const point = sketch.points.get(this.targetId);
		if (point) return Vec2.from(point);
		const curve = sketch.toGeoCurve(this.targetId);
		return curve && pointsAtCurveParameters(curve, [this.along])[0];
	}

	/** Square to the curve, on one of its sides. Null at a point. */
	getNormal(sketch: SketchDocument): Vec2 | null {
		const curve = sketch.points.has(this.targetId) ? null : sketch.toGeoCurve(this.targetId);
		if (!curve) return null;
		const step = 1e-4;
		const [a, b] = pointsAtCurveParameters(curve, [this.along - step, this.along + step]);
		const along = b.sub(a).normalizeOrNull(1e-12);
		return along && new Vec2(-along.y, along.x);
	}

	moveLabelTo(screen: Vec2, sketch: SketchDocument, viewport: Viewport): void {
		const tip = this.getTip(sketch);
		if (!tip) return;
		const { x, y } = viewport.screenToWorld(screen);
		this.offset = { x: x - tip.x, y: y - tip.y };
	}

	/** A line of text in the inspector. What cannot be is left as it was. */
	protected textField(
		label: string,
		get: () => string,
		set: (text: string) => boolean | void,
		more: Partial<ConstraintFieldConfig> = {}
	): ConstraintFieldConfig {
		return {
			id: `insp-${this.type.replaceAll('_', '-')}-${label.toLowerCase().replaceAll(' ', '-')}-${this.id}`,
			label,
			type: 'text',
			wide: true,
			getValue: get,
			onChange: (value, { sketch }) => {
				const text = String(value).trim();
				if (text === get()) return;
				const before = get();
				sketch.beginTransaction();
				if (set(text) === false || get() === before) sketch.discardTransaction();
				else sketch.commitTransaction(false);
			},
			...more,
		};
	}
}
