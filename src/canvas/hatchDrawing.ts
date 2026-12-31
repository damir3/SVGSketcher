import type { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { type LabelBox, partInLabel } from './dimensionGeometry';
import type { Viewport } from './viewport';

/** The places of the texts of dimensions and symbols, in the sketch. */
export function labelBoxes(sketch: SketchDocument, viewport: Viewport): LabelBox[] {
	return [...sketch.constraints.values()].flatMap(constraint => {
		if (!constraint.isDimensional || sketch.isSplineInternalConstraint(constraint)) return [];
		const label = constraint.getFootprint?.(sketch, viewport)?.label;
		if (!label) return [];
		const { center, angle, size } = label;
		return [
			{
				center: viewport.screenToWorld(center),
				angle: -angle,
				size: size.clone().divideScalar(viewport.zoom),
			},
		];
	});
}

/** Lines of hatching without what would go through a text. */
export function aroundLabels(lines: [Vec2, Vec2][], labels: readonly LabelBox[]): [Vec2, Vec2][] {
	for (const label of labels) {
		lines = lines.flatMap((line): [Vec2, Vec2][] => {
			const part = partInLabel(label, line);
			if (!part) return [line];
			const [from, to] = line;
			const [enter, leave] = part.map(at => from.clone().lerp(to, at));
			return [
				...(part[0] > 0 ? [[from, enter] as [Vec2, Vec2]] : []),
				...(part[1] < 1 ? [[leave, to] as [Vec2, Vec2]] : []),
			];
		});
	}
	return lines;
}
