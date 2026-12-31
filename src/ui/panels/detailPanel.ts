import { type DetailView, findDetail, isDetailLetter, keepOnPaper, withDetail } from '../../model/detailViews';
import { isStandardScale, readScale, SHEET_SCALES } from '../../model/sheet';
import type { SketchDocument } from '../../model/sketch';
import { ICONS } from '../icons';

/** The inspector of a detail view: its letter, its scale and the size of the part. */
export function renderDetailPanel({ sheet }: SketchDocument, letter: string): string {
	const detail = findDetail(sheet, letter);
	if (!sheet || !detail) return '';
	const row = (id: string, label: string, control: string) => `
			<div class="pattern-param-row">
				<label class="pattern-param-label" for="insp-detail-${id}">${label}</label>
				${control}
			</div>`;
	const options = SHEET_SCALES.map(
		scale => `<option value="${scale}"${scale === detail.scale ? ' selected' : ''}>${scale}</option>`
	);
	const isStandard = isStandardScale(detail.scale);
	return `
		<div class="inspector-card">
			<div class="inspector-card-title">
				<span class="panel-card-icon">${ICONS.detailView}</span>
				<span>Detail View</span>
			</div>
			${row('letter', 'Letter', `<input type="text" id="insp-detail-letter" value="${detail.letter}" maxlength="1" autocomplete="off" class="pattern-num-input" />`)}
			${row('scale', 'Scale', `<select id="insp-detail-scale" class="pattern-num-input pattern-text-input">${options.join('')}<option value="custom"${isStandard ? '' : ' selected'}>Custom…</option></select>`)}
			<div id="insp-detail-custom"${isStandard ? ' hidden' : ''}>
				${row('ratio', 'Custom scale', `<input type="text" id="insp-detail-ratio" value="${detail.scale}" autocomplete="off" class="pattern-num-input" />`)}
			</div>
			${row(
				'radius',
				'Radius',
				`<div class="pattern-input-suffix-wrapper">
					<input type="number" id="insp-detail-radius" value="${Number(detail.radius.toPrecision(6))}" min="0" step="any" class="pattern-num-input" autocomplete="off" />
					<span class="pattern-input-suffix">mm</span>
				</div>`
			)}
			<button type="button" class="btn-mirror-cancel" id="insp-detail-remove">Remove</button>
		</div>
	`;
}

export function bindDetailPanel(
	container: HTMLElement,
	sketch: SketchDocument,
	letter: string,
	/** What to show in the inspector next. */
	onPick: (letter: string | null) => void
): void {
	const change = (next: Partial<DetailView>) => {
		const { sheet } = sketch;
		const detail = findDetail(sheet, letter);
		if (!sheet || !detail) return;
		const [changed] = keepOnPaper(sheet, [{ ...detail, ...next }]).details!;
		sketch.setSheet(withDetail(sheet, letter, changed));
	};
	const bind = (id: string, apply: (value: string) => boolean) => {
		const input = container.querySelector<HTMLInputElement>(`#insp-detail-${id}`);
		if (!input) return;
		let old = input.value;
		input.addEventListener('change', () => {
			if (input.value === old) return;
			if (apply(input.value)) old = input.value;
			else input.value = old;
		});
		input.addEventListener('keydown', e => {
			e.stopPropagation();
			if (e.key === 'Escape') input.value = old;
			if (e.key === 'Escape' || e.key === 'Enter') input.blur();
		});
	};
	bind('letter', value => {
		const name = value.trim().toUpperCase();
		if (!isDetailLetter(name) || findDetail(sketch.sheet, name)) return false;
		change({ letter: name });
		onPick(name);
		return true;
	});
	const scale = container.querySelector<HTMLSelectElement>('#insp-detail-scale');
	const custom = container.querySelector<HTMLElement>('#insp-detail-custom');
	scale?.addEventListener('change', () => {
		if (!custom) return;
		custom.hidden = scale.value !== 'custom';
		if (custom.hidden) return;
		const input = custom.querySelector('input')!;
		input.focus();
		input.select();
	});
	bind('scale', value => {
		const standard = readScale(value);
		if (!standard) return true;
		// The sidebar is not drawn anew while one of its inputs has the focus.
		scale?.blur();
		change({ scale: standard });
		return true;
	});
	bind('ratio', value => {
		const written = readScale(value);
		if (written) change({ scale: written });
		return written !== null;
	});
	bind('radius', value => {
		const radius = Number(value);
		if (!(radius > 0) || !Number.isFinite(radius)) return false;
		change({ radius });
		return true;
	});
	container.querySelector('#insp-detail-remove')?.addEventListener('click', () => {
		const { sheet } = sketch;
		onPick(null);
		if (sheet) sketch.setSheet(withDetail(sheet, letter, null));
	});
}
