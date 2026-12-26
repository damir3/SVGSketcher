import type { SketchOperation } from './protocol';

const example: SketchOperation[] = [
	{ op: 'set_parameter', name: 'width', expression: 60 },
	{
		op: 'draw',
		geometry: [
			{ as: 'plate', rect: { from: [0, 0], to: [60, 40] } },
			{ as: 'hole', circle: { center: [30, 20], diameter: '12' } },
		],
		constraints: [
			{ distance: 'plate.bottom', expression: 'width' },
			{ distance: 'plate.right', expression: 40 },
			{ horizontal_distance: 'hole.center', expression: 'width / 2' },
			{ vertical_distance: 'hole.center', expression: 20 },
		],
	},
];

/** How to write the operations of an edit. */
export const commandGuide = {
	units: 'Lengths are in millimeters and angles in degrees. x goes right and y goes up.',
	operations: {
		draw: '{ "op": "draw", "geometry": [curves], "constraints": [relations] }. Draw things where they belong: constraints move them as little as they can.',
		set_dimension: '{ "op": "set_dimension", "id", "expression" }',
		remove: '{ "op": "remove", "ids": [curves, points, constraints, texts] }. What depends on them goes too.',
		trim: '{ "op": "trim", "curve", "at": [x, y], "as" } removes the part of the curve nearest to at, up to the curves that cross it on both sides.',
		break:
			'{ "op": "break", "curve", "at": [x, y], "as" } splits the curve at the same places and keeps all parts. For both, as names what is left: one piece by the name itself, several as name.1, name.2 from the start of the curve.',
		extend:
			'{ "op": "extend", "curve", "end": "start" or "end", "to": a curve } makes the curve longer until it meets that curve, or the nearest one. An arc that meets none closes into a circle.',
		fillet:
			'{ "op": "fillet", "corners": [ … ], "radius", "as" }. A corner is a point where two curves end, or two curves: ["a", "b"], which need not meet yet. All of them get one radius, as a dimension on the first and equal on the others.',
		chamfer:
			'{ "op": "chamfer", "corners": [ … ], "as" } with "distance"; or "distance" and "angle"; or "distances": [a, b]. In the last two the corner is ["a", "b"], and the first distance and the angle are along and from the first line.',
		offset:
			'{ "op": "offset", "curves": [ … ], "distance", "side", "as" }. side is inside or outside of a closed contour, both, or [x, y], a place on the side to go to. One curve takes along those that go on from it; "chain": false takes it alone. The distance is a dimension.',
		transform:
			'{ "op": "transform", "ids", "move": [dx, dy], "rotate", "scale", "center", "copy": true, "as" } scales and turns around center, then moves. Constraints and dimensions that no longer hold are removed, so prefer changing dimensions where there are any.',
		mirror: '{ "op": "mirror", "ids", "line", "as" }. The copies stay symmetric to the originals.',
		circular_pattern:
			'{ "op": "circular_pattern", "ids", "center", "count", "angle", "symmetric", "skip": [1, 2], "as" }. count is with the original. angle is from the original to the last copy; without it the copies go all the way around.',
		rectangular_pattern:
			'{ "op": "rectangular_pattern", "ids", "first": { "count", "distance", "along", "symmetric" }, "second": { … }, "skip": [[1, 0]], "as" }. distance is from one to the next. along is x, y or a line; without it, first goes along x and second square to first.',
		'about copies':
			'ids are curves and points, and the name of a shape stands for all of its curves. as names the copies of mirror and transform as name.1 and so on in the order of ids; those of a pattern as name.1 for the first copy, or name.1.1 when it has several curves, and the pattern itself as name. Patterns follow their originals; an angle or a distance as text follows parameters.',
		set_line_type:
			'{ "op": "set_line_type", "ids", "type" }: solid, construction, centerline, hidden, phantom, or cutting_plane for lines. Ellipses and splines are solid or construction.',
		set_parameter: '{ "op": "set_parameter", "name", "expression", "comment" } makes the parameter if there is none.',
		rename_parameter: '{ "op": "rename_parameter", "name", "to" }. Expressions follow.',
		delete_parameter: '{ "op": "delete_parameter", "name" }',
	},
	geometry: {
		each: '{ one of the shapes below, "as": a name for it, "construction": true for a helper curve }. Points given at one place are one point, so curves meet there, and [0, 0] is held on the origin.',
		point: '[x, y], or the name of a point',
		line: '{ "from", "to" }',
		polyline: '{ "points": [ … ], "closed": true }. Its lines are name.1, name.2 and so on.',
		rect: '{ "from", "to" } or { "center", "width", "height" }. Its parts are name.bottom, right, top, left, bottomLeft, bottomRight, topRight, topLeft; and center, diagonal1, diagonal2 in the second form.',
		circle: '{ "center", "radius" or "diameter" }. On the center of another circle it becomes concentric with it.',
		arc: '{ "center", "from", "to", "clockwise": false } or { "from", "through": [x, y], "to" }',
		slot: '{ "from", "to", "width" }: from and to are the centers of the round ends. Its parts are name.axis, side1, side2, end1, end2.',
		polygon:
			'{ "center", "radius", "sides", "angle", "to": "vertex" or "side" }. Its lines are name.1 and so on, and name.center.',
		ellipse: '{ "center", "radii": [a, b], "angle" }',
		spline: '{ "points": [ … ], "closed": false }, through its points',
	},
	sizes:
		'Text in place of a number of a size or a coordinate makes a dimension: "80" or "40 * 2" holds it, and "bore" follows the parameter. Plain numbers only place things. Angles of shapes are plain numbers. Fillets, chamfers and offsets keep their sizes as dimensions in any case.',
	names:
		'A curve by its "as", its ends as name.start and name.end, the center of a circle or an arc as name.center; origin, and the axes x and y; or an ID from get_sketch or the answer of an edit. Names last for one edit: a later one takes the IDs.',
	constraints: {
		each: '{ one relation below: [names], "as": a name for it }, and "expression" for a dimension: a number, or text with parameters.',
		'with an expression':
			'distance (a line, two points, a point and a line, parallel lines, circles), horizontal_distance and vertical_distance (a line, two points, or one point from the origin), radius, diameter, angle (two lines)',
		'without one':
			'coincident (two points, or a point and a curve), horizontal, vertical, parallel, perpendicular, collinear, equal, tangent, concentric, midpoint (a point and a line), symmetric (two points or lines, and the line between them), fixed',
		advice:
			'Shapes come with the constraints that keep their form. Add only what is not implied already: the answer has degreesOfFreedom and free, what can still move.',
	},
	answer:
		'The IDs of names, what was created, removed and moved, the bounds of the curves, the closed areas (regions) with a point in each, the degrees of freedom left, and the new version for the next edit.',
	notYet: 'Texts and images cannot be made by an edit yet: ask the user to use the tool.',
	example,
};
