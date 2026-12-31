import { surfaceFinishes, toleranceKinds } from '../model/drawingSymbols';
import { SHEET_FIELDS, SHEET_FORMATS } from '../model/sheetFormats';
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
		place_dimension:
			'{ "op": "place_dimension", "id", "at": [x, y] } puts the text of a dimension or a leader there, and its line along with it. A radius or a diameter turns around the center; an angle only changes how far it is from the vertex, an offset only slides along its line. get_sketch has label, where the text is now.',
		arrange_dimensions:
			'{ "op": "arrange_dimensions", "ids": [dimensions, leaders] } finds places clear of the curves and of each other, for all dimensions and leaders when ids are left out. Use it after drawing, in the same edit or later. Ask before you rearrange what the user has placed.',
		add_surface_finish: `{ "op": "add_surface_finish", "to": a curve, "text": "Ra 3.2", "finish": ${surfaceFinishes.join(', ')}, "touch": [x, y], "at": [x, y], "as" } draws the symbol of ISO 1302 for the roughness of a surface, machined by default. Without at it stands on the curve, outside the part. Under a part and to the right of it the text could not be read so: there, and with at, it is at the end of an arrow. Take the values from the user: never make up a roughness or a tolerance.`,
		add_tolerance: `{ "op": "add_tolerance", "to": a curve or a point, "kind", "value": "0.05", "diameter": true, "modifier": M or L, "datums": ["A", "B"], "touch", "at", "as" } draws a tolerance frame of ISO 1101 with an arrow. kind is one of ${toleranceKinds.join(', ')}. diameter puts Ø before the value, for a round zone.`,
		add_datum:
			'{ "op": "add_datum", "to": a curve, "letter": "A", "touch", "at", "as" } marks the surface that tolerances refer to. The next free letter when letter is left out. To change a symbol, remove it and add another; place_dimension and arrange_dimensions move symbols too.',
		set_hatching:
			'{ "op": "set_hatching", "at": [x, y], "angle": 45, "spacing": 3 } draws thin parallel lines across the closed region around a place, its holes left out, as where a part is cut through in a section. The hatching follows the region when its curves change. Parts that touch get other angles, such as 135. spacing is in millimeters: on the paper with a sheet, in the sketch without one. The regions in the answer tell which are hatched. "remove": true takes it away.',
		set_sheet: `{ "op": "set_sheet", "format": ${Object.keys(SHEET_FORMATS).join(', ')}, "orientation": portrait or landscape, "scale": "auto" or such as "1:2", "at": [x, y], "fields": { … } } puts a sheet of paper with a frame and a title block around the drawing, for an engineering drawing on paper, or changes the one that is there: what is left out stays. The sketch keeps its real size, and the sheet is laid around it enlarged: at 1:2 an A3 sheet covers 840 × 594 mm. scale is auto for a new sheet: the largest one of ISO 5455 at which the drawing fits beside the title block. Others, such as "1:3", are for when the user wants one; ask for auto again after the drawing has grown. at is the lower left corner of the paper, only to put the drawing elsewhere than in the middle. fields are texts for ${SHEET_FIELDS.join(', ')}; "" empties one. Do not make up names, numbers or materials: ask the user, or leave them empty. drawingFits in the answer tells whether the drawing stays clear of the title block. "remove": true takes the sheet away.`,
		set_detail:
			'{ "op": "set_detail", "center": [x, y], "radius", "scale": "5:1", "at": [x, y], "letter" } shows a round part of the drawing larger elsewhere on the sheet, for what is too small to see there: a circle with a letter around the part, and a view such as "A (5:1)" at at, which finds a free place when left out. The view follows the drawing, has no dimensions of its own, and is seen on the page only. It needs a sheet. The next letter and twice the scale of the sheet or more by default. With the letter of a detail that is there, what is given changes; "remove": true takes it away.',
		label_dimension:
			'{ "op": "label_dimension", "id", "before", "after", "below" } writes around the value of a dimension, which goes on following the sketch: before "2×" gives 2×R8, before "H = " gives H = 65, and below is a second line under the dimension line. Never write the value itself. What is left out stays, and "" takes it away.',
		add_leader:
			'{ "op": "add_leader", "to": a curve or a point, "text", "below", "touch": [x, y], "at": [x, y], "as" } is a note with an arrow, such as "5×45°" with "2 chamfers" below. It goes along with its curve, and holds nothing. touch is where on the curve the arrow is, and at where the text starts; without at, it finds a clear place. For the size of a circle or an arc, label its dimension instead. place_dimension and arrange_dimensions move leaders too.',
		add_center_marks:
			'{ "op": "add_center_marks", "ids": [circles, arcs, ellipses, points], "around", "extend", "as" } draws a cross of thin dash-dot lines at each center, extend millimeters past the curve. Where an arc is not drawn, its lines are only extend millimeters long. For holes in a ring, around is the center of the ring or a circle around it: the crosses turn towards it, and where a centerline circle goes through the holes, they are only a line across it. Of concentric circles, mark the largest.',
		add_centerline:
			'{ "op": "add_centerline", "between": [a, b], "extend", "as" } draws an axis through the centers of two circles, arcs, ellipses or points, extend millimeters past them, or midway between two lines. Marks and centerlines follow the curves and hold nothing. Adding one again to the same curves changes it. For the ring itself, draw a circle and give it the line type centerline.',
		set_text:
			'{ "op": "set_text", "id", "text", "height", "align", "vertical", "bold", "italic", "font" } changes a text, and { "op": "set_text", "id", "text", "below" } the text of a leader. transform moves and turns texts.',
		place_image:
			'{ "op": "place_image", "path": an image file, or "url": a link to one, "match": [{ "pixel": [px, py], "at": [x, y] }, { … }], "pixelsOf": [width, height], "angle", "opacity" } puts a picture under the drawing, to draw over it or to compare with it. Only in a browser. match names two places that you know in both, far apart, such as the centers of two holes: pixels count from the top left corner of the image, and at is where they belong in the drawing, in millimeters. When you saw the image smaller than it is, pixelsOf is the size you saw it in. Instead of match, "at" is the middle of the image and "width" its width in millimeters. opacity is 0.5 unless you say so. An image holds nothing.',
		set_image:
			'{ "op": "set_image", "id", "match", "pixelsOf", "at", "width", "angle", "opacity", "path" or "url" } changes an image, by its ID from get_sketch. What is left out stays. path or url shows another file, or links one that is missing: a sketch keeps only the name of the file, so an opened one has fileMissing until then. Ask before you change an image that the user placed.',
		rename:
			'{ "op": "rename", "id", "to" } gives a curve, a point, a constraint or a text another name, and a shape with all of its parts; without "to" the name goes. Names are for the user too: ask before you change one that you did not give.',
		remove:
			'{ "op": "remove", "ids": [curves, points, constraints, texts, images, center marks and lines] }. What depends on them goes too.',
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
		text: '{ "text", "at": [x, y], "height": 5, "align": left, center or right, "vertical": top, middle or bottom, "angle", "bold", "italic", "font" } or { "text", "on": a curve, "side": above or below, … }. at is the corner, the side or the middle of the text that align and vertical name; left and bottom by default. \\n starts a new line. Heights are in millimeters of the drawing, while dimensions and leaders keep their size on the screen: use texts for titles, tables and notes.',
	},
	sizes:
		'Text in place of a number of a size or a coordinate makes a dimension: "80" or "40 * 2" holds it, and "bore" follows the parameter. Plain numbers only place things. Angles of shapes are plain numbers. Fillets, chamfers and offsets keep their sizes as dimensions in any case.',
	names:
		'A curve by its "as", its ends as name.start and name.end, the center of a circle or an arc as name.center; origin, and the axes x and y; or an ID from get_sketch or the answer of an edit. Wherever an ID goes, a name does too. Names stay in the sketch and its file, where the user sees and can change them, and each stands for one thing: a name that is taken is refused. What has a name already keeps it. A curve that is cut keeps its name on the first piece. After the user has changed something, look with get_sketch.',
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
		'The IDs of names, what was created, removed and moved, the bounds of the curves, the closed areas (regions) with a point in each, the degrees of freedom left, not counting where texts are, and the new version for the next edit.',
	'before a large edit':
		'dryRun tries the edit and changes nothing. In a browser, picture with it shows what would come of it.',
	'when done':
		'check_sketch finds open contours, points that only seem to meet, constraints that are redundant or contradict each other, curves on top of each other, and labels that cannot be read.',
	'an engineering drawing':
		'Add dimensions, center marks and set_sheet, then arrange_dimensions: labels get places for the size they have on the paper. export_drawing with sheet writes the page. In a browser, screenshot with view: "sheet" shows it as it is printed.',
	'to redraw a picture':
		'Place it with match, then take a screenshot of an area at a time: lines of yours that lie beside those of the picture show what to correct. images: false in screenshot leaves pictures out. When you are done, ask the user whether the picture should stay.',
	example,
};
