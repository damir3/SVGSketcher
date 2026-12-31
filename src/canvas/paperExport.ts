import type { DrawnShapes } from '../model/drawnShapes';
import type { SvgExportDimensions } from '../model/io/svgIO';
import { type SheetScale, scaleFactor } from '../model/sheet';
import type { SketchDocument } from '../model/sketch';
import { inkTheme } from '../theme/themes';
import type { SVGRenderer } from './renderer';
import { paperViewport, SHEET_LINE_WIDTH } from './sheetDrawing';
import { SVG_EXPORT_STYLE } from './styles';

/** Dimensions at the size they have on a sheet of paper, in black. */
export function dimensionsOnPaper(
	renderer: SVGRenderer,
	sketch: SketchDocument,
	scale: SheetScale
): SvgExportDimensions | undefined {
	const strokeWidth = SHEET_LINE_WIDTH / scaleFactor(scale);
	return renderer.exportDimensions(
		sketch,
		paperViewport(scale),
		strokeWidth,
		inkTheme(SVG_EXPORT_STYLE.geometryStroke)
	);
}

/** The same as lines, arcs and texts in the sketch. */
export function dimensionShapesOnPaper(
	renderer: SVGRenderer,
	sketch: SketchDocument,
	scale: SheetScale
): DrawnShapes | undefined {
	return renderer.exportDimensionShapes(sketch, paperViewport(scale));
}

/** The sheet as it is printed, as an SVG of the size of the paper. Null without a sheet. */
export function exportPage(renderer: SVGRenderer, sketch: SketchDocument): string | null {
	const { sheet } = sketch;
	if (!sheet) return null;
	const layers = { sheet: true, regions: false, images: false, dimensions: true, metadata: false };
	return sketch.exportSVG(undefined, 1, layers, dimensionsOnPaper(renderer, sketch, sheet.scale));
}
