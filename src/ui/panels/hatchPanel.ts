import type { SketchRegion } from '../../math/regions';
import {
	HATCH_STYLE,
	hatchedRegions,
	type HatchStyle,
	isHatchAngle,
	isHatchSpacing,
	setHatch,
} from '../../model/hatching';
import type { SketchDocument } from '../../model/sketch';
import { isAnnotationEnabled } from '../../settings/preferences';

const FIELDS = [
	{ key: 'angle', label: 'Angle', unit: '°', step: 15, fits: isHatchAngle },
	{ key: 'spacing', label: 'Spacing', unit: 'mm', step: 0.5, fits: isHatchSpacing },
] as const;

/** The next region gets the lines of the one before, as parts of one section have. */
let lastStyle: HatchStyle = HATCH_STYLE;

const styleOf = (sketch: SketchDocument, region: SketchRegion): HatchStyle | undefined =>
	hatchedRegions(sketch, [region]).find(each => each.region === region)?.hatch;

/** Rows of the inspector of a region. */
export function renderHatchControls(sketch: SketchDocument, region: SketchRegion): string {
	const style = styleOf(sketch, region);
	if (!style && !isAnnotationEnabled('hatching')) return '';
	const onPaper = sketch.sheet ? ' on the paper' : '';
	return `
		<div class="inspector-divider"></div>
		<label class="inspector-param-row inspector-checkbox-row" title="Draw thin lines across the region, as in a section">
			<span class="inspector-param-label">Hatching:</span>
			<input type="checkbox" id="insp-hatch"${style ? ' checked' : ''} />
		</label>
		${
			style
				? FIELDS.map(
						({ key, label, unit, step }) => `
		<div class="pattern-param-row"${key === 'spacing' ? ` title="From one line to the next${onPaper}"` : ''}>
			<label class="pattern-param-label" for="insp-hatch-${key}">${label}</label>
			<div class="pattern-input-suffix-wrapper">
				<input type="number" id="insp-hatch-${key}" value="${style[key]}" step="${step}" class="pattern-num-input" autocomplete="off" />
				<span class="pattern-input-suffix">${unit}</span>
			</div>
		</div>`
					).join('')
				: ''
		}
	`;
}

export function bindHatchControls(
	container: HTMLElement,
	sketch: SketchDocument,
	region: SketchRegion,
	getRegions: () => readonly SketchRegion[]
): void {
	const box = container.querySelector<HTMLInputElement>('#insp-hatch');
	box?.addEventListener('change', () => {
		// The sidebar is not drawn anew while one of its inputs has the focus.
		box.blur();
		setHatch(sketch, region, getRegions(), box.checked ? lastStyle : null);
	});
	for (const { key, fits } of FIELDS) {
		const input = container.querySelector<HTMLInputElement>(`#insp-hatch-${key}`);
		if (!input) continue;
		input.addEventListener('change', () => {
			const style = styleOf(sketch, region);
			const value = input.valueAsNumber;
			if (!style || !fits(value)) {
				if (style) input.value = String(style[key]);
				return;
			}
			if (value === style[key]) return;
			lastStyle = { angle: style.angle, spacing: style.spacing, [key]: value };
			setHatch(sketch, region, getRegions(), lastStyle);
		});
		input.addEventListener('keydown', e => {
			e.stopPropagation();
			if (e.key === 'Escape') input.value = String(styleOf(sketch, region)?.[key] ?? '');
			if (e.key === 'Escape' || e.key === 'Enter') input.blur();
		});
	}
}
