import fixedRaw from '../assets/icons/fixed.svg?raw';
import collinearRaw from '../assets/icons/badge-collinear.svg?raw';
import symmetryRaw from '../assets/icons/badge-symmetry.svg?raw';
import circularPatternRaw from '../assets/icons/badge-circular-pattern.svg?raw';
import rectangularPatternRaw from '../assets/icons/badge-rectangular-pattern.svg?raw';
import badgeTangentRaw from '../assets/icons/badge-tangent.svg?raw';
import coincidentRaw from '../assets/icons/badge-coincident.svg?raw';
import concentricRaw from '../assets/icons/badge-concentric.svg?raw';
import midpointRaw from '../assets/icons/badge-midpoint.svg?raw';
import pointOnLineRaw from '../assets/icons/badge-point-on-line.svg?raw';
import horizontalRaw from '../assets/icons/badge-horizontal.svg?raw';
import verticalRaw from '../assets/icons/badge-vertical.svg?raw';
import equalRaw from '../assets/icons/equal.svg?raw';
import parallelRaw from '../assets/icons/badge-parallel.svg?raw';
import perpendicularRaw from '../assets/icons/badge-perpendicular.svg?raw';
import { Vec2 } from '../math/vector';
import type { SketchDocument } from '../model/sketch';
import type { Viewport } from './viewport';
import { createSvgElement, createSvgRect, createSvgText, getArcSweep } from './svg';
import { COLORS, STROKE_WIDTH } from './styles';

const BADGE_SIZE = 18;
const ICON_SIZE = 14;

interface BadgeIconDef {
	viewBox: string;
	d: string;
}

function parseSvgIcon(raw: string): BadgeIconDef {
	const vbMatch = raw.match(/viewBox="([^"]+)"/);
	const dMatch = raw.match(/d="([^"]+)"/);
	return {
		viewBox: vbMatch ? vbMatch[1] : '0 0 24 24',
		d: dMatch ? dMatch[1] : '',
	};
}

const pointOnLineIcon = parseSvgIcon(pointOnLineRaw);

const BADGE_ICONS: Record<string, BadgeIconDef> = {
	coincident: parseSvgIcon(coincidentRaw),
	concentric: parseSvgIcon(concentricRaw),
	midpoint: parseSvgIcon(midpointRaw),
	point_on_line: pointOnLineIcon,
	point_on_circle: pointOnLineIcon,
	point_on_ellipse: pointOnLineIcon,
	point_on_spline: pointOnLineIcon,
	horizontal: parseSvgIcon(horizontalRaw),
	vertical: parseSvgIcon(verticalRaw),
	equal: parseSvgIcon(equalRaw),
	parallel: parseSvgIcon(parallelRaw),
	perpendicular: parseSvgIcon(perpendicularRaw),
	fixed: parseSvgIcon(fixedRaw),
	collinear: parseSvgIcon(collinearRaw),
	symmetry: parseSvgIcon(symmetryRaw),
	circular_pattern: parseSvgIcon(circularPatternRaw),
	rectangular_pattern: parseSvgIcon(rectangularPatternRaw),
	tangent: parseSvgIcon(badgeTangentRaw),
};

export function getBadgeIcon(name: string, position: Vec2, color: string): SVGElement | null {
	const def = BADGE_ICONS[name];
	if (!def || !def.d) return null;

	const svg = createSvgElement('svg', {
		x: (position.x - ICON_SIZE / 2).toFixed(1),
		y: (position.y - ICON_SIZE / 2).toFixed(1),
		width: ICON_SIZE,
		height: ICON_SIZE,
		viewBox: def.viewBox,
	});
	createSvgElement('path', { d: def.d, fill: color }, svg);
	return svg;
}

export function renderConstraintBadge(
	targetGroup: SVGElement,
	id: string,
	position: Vec2,
	label: string,
	isHighlighted: boolean,
	visible = true
): void {
	const g = createSvgElement(
		'g',
		{
			class: 'constraint-badge',
			'data-id': id,
			'data-type': 'constraint',
			'data-badge': label,
		},
		targetGroup
	);
	g.style.display = visible ? '' : 'none';

	const color = label === 'fixed' ? COLORS.fixed : isHighlighted ? COLORS.primary : COLORS.badgeText;
	const icon = getBadgeIcon(label, position, color);

	createSvgRect(
		position.clone().subScalar(BADGE_SIZE / 2),
		new Vec2(BADGE_SIZE, BADGE_SIZE),
		{
			rx: 3,
			fill: isHighlighted ? COLORS.selectedBg : COLORS.background,
			stroke: isHighlighted ? COLORS.primary : COLORS.badgeBorder,
			'stroke-width': STROKE_WIDTH.thin,
		},
		g
	);

	if (icon) {
		g.appendChild(icon);
	} else {
		createSvgText(
			new Vec2(position.x, position.y + 4),
			label,
			{
				'text-anchor': 'middle',
				fill: color,
				'font-size': 10,
				'font-weight': 700,
				'font-family': 'sans-serif',
			},
			g
		);
	}
}

export function getCircleBadgePosition(sketch: SketchDocument, viewport: Viewport, circleId: string): Vec2 | null {
	const circle = sketch.circles.get(circleId);
	const arc = sketch.arcs.get(circleId);
	const entity = circle ?? arc;
	if (!entity) return null;
	const center = sketch.points.get(entity.centerId);
	if (!center) return null;

	const sc = viewport.worldToScreen(center);
	const rScreen = entity.radius * viewport.zoom;
	let bx = sc.x + rScreen * 0.7071;
	let by = sc.y - rScreen * 0.7071;

	if (arc) {
		const start = sketch.points.get(arc.startPointId);
		const end = sketch.points.get(arc.endPointId);
		if (start && end) {
			const ss = viewport.worldToScreen(start);
			const se = viewport.worldToScreen(end);
			const as = sc.angleToPoint(ss);
			const clockwise = !!arc.clockwise;
			const sweepAngle = getArcSweep(as, sc.angleToPoint(se), clockwise);
			const midAngle = as + (clockwise ? 0.5 : -0.5) * sweepAngle;
			bx = sc.x + Math.cos(midAngle) * rScreen;
			by = sc.y + Math.sin(midAngle) * rScreen;
		}
	}

	return new Vec2(bx, by);
}
