import { projectPointOntoLine, projectPointOntoSegment, type Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import { isAutoConstraintEnabled } from '../settings/preferences';
import { SNAP_EQUAL_LENGTH_DISTANCE_PX, SNAP_EXTENSION_DISTANCE_PX, SNAP_POINT_DISTANCE_PX } from './distances';
import type { SnapResult } from './tools/types';
import type { Viewport } from './viewport';

export type LineSnap = SnapResult & { extensionFrom?: Vec2 };
export type EqualLengthSnap = { lineId: string; length: number };

/** Search visible lines once. Before the first click only extensions are available. */
export function findLineGuides(
	sketch: SketchDocument,
	viewport: Viewport,
	cursor: Vec2,
	start?: Vec2,
	lengthScale = 1
) {
	const { zoom } = viewport;
	const min = viewport.screenToWorld({ x: 0, y: viewport.height });
	const max = viewport.screenToWorld({ x: viewport.width, y: 0 });
	const span = start?.distanceTo(cursor) ?? 0;
	const canMatchLength = start && span * zoom > SNAP_POINT_DISTANCE_PX && isAutoConstraintEnabled('equal');
	let equal: EqualLengthSnap | undefined;
	let extension: LineSnap | undefined;
	let lengthError = Math.min(SNAP_EQUAL_LENGTH_DISTANCE_PX / zoom, span * 0.05);
	let extensionError = SNAP_EXTENSION_DISTANCE_PX / zoom;
	let equalDistance = Infinity;
	let extensionDistance = Infinity;
	for (const lines of [sketch.lines, sketch.lines.references]) {
		for (const line of lines.values()) {
			if (line.isSplineHandle) continue;
			const a = sketch.getPoint(line.p1Id);
			const b = sketch.getPoint(line.p2Id);
			if (!a || !b) continue;
			const length = a.distanceTo(b);
			if (length < 1e-9) continue;
			const error = Math.abs(length / lengthScale - span);
			const matchLength = canMatchLength && error <= lengthError + 1e-9;
			const foot = projectPointOntoLine(cursor, a, b);
			const from = foot.t < 0 ? a : foot.t > 1 ? b : undefined;
			const matchExtension =
				from && foot.dist <= extensionError + 1e-9 && from.distanceTo(cursor) * zoom > SNAP_POINT_DISTANCE_PX;
			if (!(matchLength || matchExtension) || !line.intersectsAABB(min, max, sketch)) continue;
			if (matchLength) {
				const distance = Math.min(
					projectPointOntoSegment(start, a, b).dist,
					projectPointOntoSegment(cursor, a, b).dist
				);
				if (error < lengthError - 1e-9 || distance < equalDistance) {
					equal = { lineId: line.id, length };
					lengthError = error;
					equalDistance = distance;
				}
			}
			if (matchExtension) {
				const distance = from.distanceTo(foot.point);
				if (foot.dist < extensionError - 1e-9 || distance < extensionDistance) {
					extension = {
						type: 'line',
						id: line.id,
						extensionFrom: from,
						worldPos: foot.point,
						screenPos: viewport.worldToScreen(foot.point),
						reference: lines === sketch.lines.references ? true : undefined,
					};
					extensionError = foot.dist;
					extensionDistance = distance;
				}
			}
		}
	}
	return { extension, equal };
}
