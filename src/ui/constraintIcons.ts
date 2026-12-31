import type { ConstraintType } from '../solver/types';
import type { ICONS } from './icons';

const constraintIcons: Record<ConstraintType, keyof typeof ICONS> = {
	fixed: 'fixed',
	coincident: 'coincident',
	point_on_line: 'pointOnLine',
	point_on_circle: 'pointOnLine',
	point_on_ellipse: 'pointOnLine',
	point_on_spline: 'pointOnLine',
	horizontal: 'horizontal',
	vertical: 'vertical',
	distance: 'distance',
	radius: 'radius',
	equal_length: 'equal',
	equal_radius: 'equal',
	parallel: 'parallel',
	collinear: 'collinear',
	perpendicular: 'perpendicular',
	concentric: 'concentric',
	tangent_line_circle: 'tangent',
	tangent_circle_circle: 'tangent',
	midpoint: 'midpoint',
	drag_point: 'point',
	angle: 'angle',
	arc_endpoints: 'arc',
	ellipse_axis: 'ellipseAxis',
	elliptical_arc_endpoints: 'elliptical_arc',
	point_to_line_distance: 'distance',
	symmetry: 'symmetry',
	circular_pattern: 'circular_pattern',
	rectangular_pattern: 'rectangular_pattern',
	offset: 'offsetOneSide',
	leader: 'leader',
	surface_finish: 'surfaceFinish',
	geometric_tolerance: 'geometricTolerance',
	datum_feature: 'datumFeature',
	center_mark: 'centerMark',
	centerline: 'centerlineConstraint',
};

export function constraintIconName(c: {
	type: ConstraintType;
	displayMode?: string;
	isReadOnly?: boolean;
}): keyof typeof ICONS {
	if (c.type === 'radius' && c.displayMode === 'diameter') return 'diameter';
	if (c.type === 'circular_pattern' && c.isReadOnly) return 'polygon';
	return constraintIcons[c.type];
}
