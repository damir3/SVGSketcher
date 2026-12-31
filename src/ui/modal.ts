import type {
	DistanceConstraint,
	RadiusConstraint,
	AngleConstraint,
	PointToLineDistanceConstraint,
	OffsetConstraint,
} from '../solver/constraints';
import { allowsDimensionValue, dimensionExpression } from '../model/dimensionValue';
import type { SketchDocument } from '../model/sketch';
import type { Vec2 } from '../math/vector';
import { updateExpressionPreview } from './expression-preview';
import { makePopupDraggable, placeDraggedPopup } from './popup-drag';

export type EditableConstraint =
	| DistanceConstraint
	| RadiusConstraint
	| AngleConstraint
	| PointToLineDistanceConstraint
	| OffsetConstraint;

export class DimensionModal {
	private modalEl: HTMLElement;
	private sketch: SketchDocument;
	private currentConstraint: EditableConstraint | null = null;
	private currentMode: 'radius' | 'diameter' = 'radius';
	private openedTime = 0;
	private pendingCreation = false;

	constructor(sketch: SketchDocument) {
		this.sketch = sketch;

		this.modalEl = document.createElement('div');
		this.modalEl.className = 'dimension-popup hidden';
		document.body.appendChild(this.modalEl);
		makePopupDraggable(this.modalEl, place => {
			this.modalEl.style.transform = 'none';
			placeDraggedPopup(this.modalEl, place);
		});

		this.bindEvents();
	}

	open(constraint: EditableConstraint, screenPos?: Vec2, isNew = false): void {
		if (this.currentConstraint) this.close();
		if ('isReference' in constraint && constraint.isReference) return;
		this.currentConstraint = constraint;
		this.pendingCreation = isNew;
		this.openedTime = performance.now();

		const isDistance = 'targetDistance' in constraint;
		const isAngle = 'targetAngle' in constraint;
		const isRadius = !isDistance && !isAngle;

		if (isRadius) {
			const radConstraint = constraint as RadiusConstraint;
			const isCircle = this.sketch.circles.has(radConstraint.circleId);
			// Default to diameter for circle, radius for arc if not yet set
			this.currentMode = radConstraint.displayMode ?? (isCircle ? 'diameter' : 'radius');
			radConstraint.displayMode = this.currentMode;
		}

		const curVal = isDistance
			? constraint.targetDistance
			: isAngle
				? constraint.targetAngle
				: this.currentMode === 'diameter'
					? (constraint as RadiusConstraint).targetRadius * 2
					: (constraint as RadiusConstraint).targetRadius;

		const unit = isAngle ? '°' : 'mm';
		const displayVal = Number(curVal.toFixed(2)).toString();
		const initialVal = constraint.expression ?? displayVal;

		this.modalEl.innerHTML = `
			<div class="dim-popup-content">
				${
					isRadius
						? `
					<div class="dim-mode-switch-compact" role="group" aria-label="Dimension mode">
						<button type="button" class="btn-dim-mode-compact ${this.currentMode === 'radius' ? 'active' : ''}" id="btn-mode-radius" title="Radius (R)">R</button>
						<button type="button" class="btn-dim-mode-compact ${this.currentMode === 'diameter' ? 'active' : ''}" id="btn-mode-diameter" title="Diameter (Ø)">Ø</button>
					</div>
				`
						: ''
				}
				<div class="dim-input-wrapper">
					<input type="text" autocomplete="off" spellcheck="false" id="dim-input-val" value="${initialVal}" autofocus />
					<span class="dim-unit">${unit}</span>
				</div>
				<div class="dim-eval-preview hidden" id="dim-eval-preview"></div>
			</div>
		`;

		this.modalEl.classList.remove('hidden');

		// Position near click or center
		if (screenPos) {
			const left = Math.min(Math.max(screenPos.x, 20), window.innerWidth - 240);
			const top = Math.min(Math.max(screenPos.y, 20), window.innerHeight - 100);
			this.modalEl.style.left = `${left}px`;
			this.modalEl.style.top = `${top}px`;
			this.modalEl.style.transform = 'none';
		} else {
			this.modalEl.style.left = '50%';
			this.modalEl.style.top = '40%';
			this.modalEl.style.transform = 'translate(-50%, -50%)';
		}

		const input = this.modalEl.querySelector<HTMLInputElement>('#dim-input-val');
		if (input) {
			input.addEventListener('focus', () => {
				setTimeout(() => this.focusAndSelect(), 0);
			});

			input.addEventListener('input', () => {
				this.updateEvalPreview(input.value, unit);
			});

			input.addEventListener('keydown', e => {
				if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
					e.preventDefault();
					const stepVal = isAngle ? 0.5 : 0.1;
					const delta = (e.key === 'ArrowUp' ? 1 : -1) * stepVal;
					const evalRes = this.sketch.evaluateExpression(input.value.trim());
					const cur =
						evalRes.isValid && evalRes.value ? evalRes.value : parseFloat(input.value.trim().replace(',', '.')) || 0;
					const min = isAngle ? 0.1 : 0.01;
					const max = isAngle ? (constraint.name.includes('Arc') ? 359.9 : 179.9) : Infinity;
					const nextVal = Math.min(max, Math.max(min, Number((cur + delta).toFixed(2))));
					input.value = nextVal.toString();
					this.updateEvalPreview(input.value, unit);
					this.focusAndSelect();
				}
			});
		}

		this.updateEvalPreview(initialVal, unit);
		this.focusAndSelect();
		requestAnimationFrame(() => this.focusAndSelect());
		setTimeout(() => this.focusAndSelect(), 25);
		setTimeout(() => this.focusAndSelect(), 80);

		const onMouseUp = () => {
			window.removeEventListener('mouseup', onMouseUp);
			if (!this.modalEl.classList.contains('hidden')) {
				this.focusAndSelect();
			}
		};
		window.addEventListener('mouseup', onMouseUp);

		this.bindInnerButtons(isRadius);
	}

	private updateEvalPreview(text: string, unit: string): void {
		const previewEl = this.modalEl.querySelector<HTMLElement>('#dim-eval-preview');
		const wrapper = this.modalEl.querySelector<HTMLElement>('.dim-input-wrapper');
		updateExpressionPreview(text, unit, previewEl, this.sketch.getParameterValuesMap(), wrapper);
	}

	private focusAndSelect(): void {
		if (this.modalEl.classList.contains('hidden')) return;
		const input = this.modalEl.querySelector<HTMLInputElement>('#dim-input-val');
		if (!input) return;

		input.focus();
		input.select();
		try {
			input.setSelectionRange(0, input.value.length);
		} catch {
			// ignore
		}
	}

	private setMode(newMode: 'radius' | 'diameter'): void {
		if (this.currentMode === newMode) return;
		this.currentMode = newMode;

		const btnRad = this.modalEl.querySelector<HTMLElement>('#btn-mode-radius');
		const btnDia = this.modalEl.querySelector<HTMLElement>('#btn-mode-diameter');
		if (btnRad && btnDia) {
			btnRad.classList.toggle('active', newMode === 'radius');
			btnDia.classList.toggle('active', newMode === 'diameter');
		}

		const input = this.modalEl.querySelector<HTMLInputElement>('#dim-input-val');
		if (input) {
			const evalRes = this.sketch.evaluateExpression(input.value.trim());
			const val = evalRes.isValid && evalRes.value ? evalRes.value : parseFloat(input.value.trim().replace(',', '.'));
			if (!isNaN(val) && val > 0) {
				if (newMode === 'diameter') {
					input.value = Number((val * 2).toFixed(2)).toString();
				} else {
					input.value = Number((val / 2).toFixed(2)).toString();
				}
			}
			this.updateEvalPreview(input.value, 'mm');
			this.focusAndSelect();
		}
	}

	close(): void {
		this.modalEl.classList.add('hidden');
		this.currentConstraint = null;
		if (this.pendingCreation) {
			this.pendingCreation = false;
			this.sketch.commitTransaction();
		}
	}

	private apply(): void {
		if (!this.currentConstraint) return;

		const input = this.modalEl.querySelector<HTMLInputElement>('#dim-input-val');
		if (!input) return;

		const text = input.value.trim();
		const evalRes = this.sketch.evaluateExpression(text);
		const allowed =
			evalRes.value !== undefined &&
			allowsDimensionValue(this.currentConstraint, evalRes.value, dimensionExpression(text, evalRes.referencedVars));
		if (evalRes.isValid && allowed) {
			if (this.sketch.updateDimensionalConstraint(this.currentConstraint.id, text, this.currentMode)) {
				this.close();
			} else {
				const wrapper = this.modalEl.querySelector<HTMLElement>('.dim-input-wrapper');
				wrapper?.classList.add('error');
				const previewEl = this.modalEl.querySelector<HTMLElement>('#dim-eval-preview');
				if (previewEl) {
					previewEl.textContent = 'Failed to solve';
					previewEl.classList.remove('hidden');
					previewEl.classList.add('error');
				}
				this.focusAndSelect();
			}
		} else {
			// Do not close if expression is invalid; show error in UI
			const wrapper = this.modalEl.querySelector<HTMLElement>('.dim-input-wrapper');
			wrapper?.classList.add('error');
			const previewEl = this.modalEl.querySelector<HTMLElement>('#dim-eval-preview');
			if (previewEl) {
				previewEl.textContent = evalRes.error ? `! ${evalRes.error}` : '! Invalid expression';
				previewEl.classList.remove('hidden');
				previewEl.classList.add('error');
			}
			this.focusAndSelect();
		}
	}

	private bindInnerButtons(isRadius: boolean): void {
		if (!isRadius) return;
		for (const [selector, mode] of [
			['#btn-mode-radius', 'radius'],
			['#btn-mode-diameter', 'diameter'],
		] as const) {
			this.modalEl.querySelector(selector)?.addEventListener('click', e => {
				e.preventDefault();
				e.stopPropagation();
				this.setMode(mode);
			});
		}
	}

	private bindEvents(): void {
		window.addEventListener('keydown', e => {
			if (this.modalEl.classList.contains('hidden')) return;

			if (e.key === 'Enter') {
				e.preventDefault();
				this.apply();
			} else if (e.key === 'Escape') {
				this.close();
			}
		});

		window.addEventListener('mousedown', e => {
			if (this.modalEl.classList.contains('hidden')) return;
			// A right click on the canvas cancels the edit as Escape does.
			if (e.button === 2 && e.defaultPrevented) return;
			if (!this.modalEl.contains(e.target as Node)) {
				if (performance.now() - this.openedTime > 150) {
					this.apply();
				}
			}
		});
	}
}
