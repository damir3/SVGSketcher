export * from './types';
export * from './base';
export * from './primitives';
export * from './modify';
export * from './constraints';
export * from './selection';

import { CONSTRAINT_TOOLS, type ITool, type ToolType } from './types';
import {
	PointTool,
	LineTool,
	CircleTool,
	RectangleTool,
	SlotTool,
	ArcTool,
	PolygonTool,
	EllipseTool,
	SplineTool,
	TextTool,
} from './primitives';
import {
	TrimTool,
	ExtendTool,
	BreakTool,
	DeleteTool,
	ProjectTool,
	FilletTool,
	ChamferTool,
	OffsetTool,
	TransformTool,
	ImageTool,
	MirrorTool,
	CircularPatternTool,
	RectangularPatternTool,
} from './modify';
import {
	ConstraintTool,
	DatumFeatureTool,
	DetailViewTool,
	DimensionTool,
	GeometricToleranceTool,
	LeaderTool,
	SurfaceFinishTool,
	TurnMarksTool,
} from './constraints';
import { SelectTool, PanTool } from './selection';

export function createToolMap(onReplaceImage?: (id: string, byLink: boolean) => void): Map<ToolType, ITool> {
	const tools = new Map<ToolType, ITool>([
		// Primitives
		['point', new PointTool()],
		['line', new LineTool()],
		['circle', new CircleTool()],
		['rectangle', new RectangleTool()],
		['slot', new SlotTool('center_to_center')],
		['arc', new ArcTool('center')],
		['polygon', new PolygonTool()],
		['ellipse', new EllipseTool('ellipse')],
		['spline', new SplineTool('fit')],
		['text', new TextTool()],

		// Modify
		['trim', new TrimTool()],
		['extend', new ExtendTool()],
		['break', new BreakTool()],
		['delete', new DeleteTool()],
		['project', new ProjectTool()],
		['fillet', new FilletTool()],
		['chamfer', new ChamferTool()],
		['offset', new OffsetTool()],
		['transform', new TransformTool()],
		['image', new ImageTool((id, byLink) => onReplaceImage?.(id, byLink))],
		['mirror', new MirrorTool()],
		['circular_pattern', new CircularPatternTool()],
		['rectangular_pattern', new RectangularPatternTool()],

		// Constraints
		['dimension', new DimensionTool()],
		['leader', new LeaderTool()],
		['surface_finish', new SurfaceFinishTool()],
		['geometric_tolerance', new GeometricToleranceTool()],
		['datum_feature', new DatumFeatureTool()],
		['detail_view', new DetailViewTool()],
		['turn_marks', new TurnMarksTool()],

		// Selection & Pan
		['select', new SelectTool()],
		['pan', new PanTool()],
	]);

	for (const cTool of CONSTRAINT_TOOLS) {
		if (cTool !== 'dimension') {
			tools.set(cTool, new ConstraintTool(cTool));
		}
	}

	return tools;
}
