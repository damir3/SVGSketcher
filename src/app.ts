import { Vec2, type XY } from './math/vector';
import './style.css';
import appIcon from './assets/favicon.svg';
import { DEFAULT_ZOOM } from './constants';
import type { AgentTarget } from './automation/startAgent';
import { SketchDocument } from './model/sketch';
import { SketchRevision } from './model/sketchRevision';
import { paperToSketch, scaleFactor } from './model/sheet';
import { entryText, isSheetField } from './model/titleBlock';
import { getImageBounds } from './model/image';
import { Viewport } from './canvas/viewport';
import { SVGRenderer } from './canvas/renderer';
import { dimensionShapesOnPaper, dimensionsOnPaper, exportPage } from './canvas/paperExport';
import { SHEET_LINE_WIDTH } from './canvas/sheetDrawing';
import { SVG_EXPORT_STYLE } from './canvas/styles';
import { CanvasInteraction, isEditableElement } from './canvas/interaction';
import type { SnapReferences } from './canvas/snapping';
import type { ProjectionHost } from './canvas/tools/types';
import { Toolbar, showToast } from './ui/toolbar';
import { Sidebar } from './ui/sidebar';
import { REFUSAL_TOAST_MS } from './ui/toast';
import { DimensionModal } from './ui/modal';
import { DeleteConstraintDialog, type ConfirmConstraintDelete } from './ui/delete-constraint-dialog';
import { ParametersPopup } from './ui/parameters-popup';
import { CheckPanel } from './ui/check-panel';
import { SettingsDialog } from './ui/settings-dialog';
import { printPage } from './ui/printPage';
import { SheetDialog } from './ui/sheet-dialog';
import { SheetCellEditor } from './ui/sheet-cell-editor';
import { editSheetField } from './ui/panels/sheetPanel';
import { arrangeForUser, hasLabel } from './ui/arrangeDimensions';
import { bindHeaderMenus, headerMenus } from './ui/headerMenus';
import { LinkDialog } from './ui/link-dialog';
import { DxfExportDialog } from './ui/dxf-export-dialog';
import { describeDxfImport } from './ui/dxfImportNotes';
import { fileNameField, type SavedFile, saveFile, toFileName, writeFile } from './ui/fileSave';
import { ICONS } from './ui/icons';
import { setupGridToggle } from './ui/gridToggle';
import { setToolIconProvider } from './ui/panels/tools/iconProvider';
import { findMissingFonts, isLocalFontAccessSupported, preloadFonts, setOnFontLoaded } from './canvas/fonts';
import { initializeGeometryKernel } from './kernel/browser';
import { cycleTheme, getNextTheme, initTheme, onThemeChange } from './theme/themeController';
import { initPreferences, isToolEnabled } from './settings/preferences';

const PIXELS_PER_INCH = 96;
const PIXELS_PER_MILLIMETER = PIXELS_PER_INCH / 25.4;
const SVG_EXPORT_UNITS = [
	{ id: 'px', label: 'Pixels (px)', scale: 1 },
	{ id: 'mm', label: 'Millimeters (mm)', scale: PIXELS_PER_MILLIMETER },
	{ id: 'cm', label: 'Centimeters (cm)', scale: 10 * PIXELS_PER_MILLIMETER },
	{ id: 'm', label: 'Meters (m)', scale: 1000 * PIXELS_PER_MILLIMETER },
	{ id: 'in', label: 'Inches (in)', scale: PIXELS_PER_INCH },
	{ id: 'ft', label: 'Feet (ft)', scale: 12 * PIXELS_PER_INCH },
];
const LINE_TYPE_OPTIONS = [
	{ type: 'construction', label: 'Construction Line' },
	{ type: 'centerline', label: 'Centerline' },
	{ type: 'hidden', label: 'Hidden Line' },
	{ type: 'phantom', label: 'Phantom Line' },
	{ type: 'cutting_plane', label: 'Cutting Plane' },
] as const;

export interface SketcherApp {
	readonly sketch: SketchDocument;
	readonly canvas: SVGSVGElement;
	readonly viewport: Viewport;
	fit(): void;
	setSketchName(name: string): void;
	redraw(): void;
	setGridVisible(visible: boolean): void;
	setReferenceGeometry(references: SnapReferences): void;
	/** Highlights host geometry under the pointer of the Project tool. An empty list hides it. */
	setProjectionCandidate(points: readonly XY[]): void;
	showToast(message: string): void;
	getHoveredId(): string | null;
}

export interface SketcherOptions {
	/** Embedded editors export SVG separately from the host document. */
	svgAction?: 'save' | 'export';
	/** Use the imported or exported filename as the header title. Defaults to true. */
	useFileNameAsSketchName?: boolean;
	onReady?: (editor: SketcherApp) => void;
	/** Called when the grid button is pressed. */
	onGridVisibilityChange?: (visible: boolean) => void;
	/** Adds the Project tool, which picks geometry of the host document. */
	projectionHost?: ProjectionHost;
	/**
	 * Whether the annotations of a drawing, such as leaders and center marks, are on until the user chooses in Settings.
	 * Defaults to true. Sketches for a 3D model seldom need them.
	 */
	annotations?: boolean;
	/** Shown at the end of the header. */
	version?: string;
	/** Lets an agent work in the sketch. Embedded editors leave it out. */
	agent?: (target: AgentTarget) => void;
}

const DEFAULT_SKETCH_NAME = 'Untitled';

function initApp(options: SketcherOptions): void {
	const app = document.getElementById('app');
	if (!app) return;

	const svgAction = options.svgAction ?? 'export';
	const isMac =
		typeof navigator !== 'undefined' &&
		(/Mac|iPhone|iPod|iPad/.test(navigator.platform) || /Macintosh|Mac OS X/.test(navigator.userAgent));

	app.innerHTML = `
		<!-- TOP HEADER -->
		<header class="cad-header">
			<div class="header-start">
				<div class="brand">
					<img class="brand-icon" src="${appIcon}" width="28" height="28" alt="" draggable="false" />
					<div class="brand-title">SVG Sketcher</div>
				</div>
				<div class="header-divider"></div>
				${headerMenus(isMac, svgAction, options.agent !== undefined)}
				<input type="file" id="file-input-image" accept="image/*" hidden />
				<input type="file" id="file-input-sketch" accept=".svg,image/svg+xml,.dxf" hidden />
			</div>

			<div class="sketch-name" id="sketch-name">${DEFAULT_SKETCH_NAME}</div>

			<div class="header-actions">
				${
					options.agent
						? `<button type="button" class="btn-header btn-icon agent-status" id="agent-status" aria-haspopup="dialog" hidden>${ICONS.agent}</button>`
						: ''
				}
				<button class="btn-header btn-icon active" id="btn-snap-header" title="Toggle Grid and Guide Snapping" aria-label="Toggle Grid and Guide Snapping">
					${ICONS.snap}
				</button>
				<div class="construction-control">
					<button class="btn-header btn-icon" id="btn-construction-header" title="Toggle Construction Line (X)" aria-label="Toggle Construction Line" aria-pressed="false">
						${ICONS.construction}
					</button>
					<button class="btn-header btn-icon construction-menu-toggle" id="btn-construction-menu" title="Choose line type" aria-label="Choose line type" aria-controls="construction-menu" aria-expanded="false">
						<svg viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="m3 5 3 3 3-3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
					</button>
					<div class="construction-menu" id="construction-menu" role="group" aria-label="Line type" hidden>
						${LINE_TYPE_OPTIONS.map(
							({ type, label }) =>
								`<button type="button" id="construction-mode-${type}" aria-pressed="false">${ICONS[type]}${label}</button>`
						).join('')}
					</div>
				</div>
				<div class="header-divider"></div>
				<button class="btn-header btn-icon" id="btn-parameters" title="Parameters (${isMac ? 'Cmd+P' : 'Ctrl+P'})" aria-label="Parameters">
					${ICONS.parameters}
				</button>
				<button class="btn-header btn-icon" id="btn-settings-header" title="Settings" aria-label="Settings" aria-haspopup="dialog">
					${ICONS.settings}
				</button>
				<div class="header-divider"></div>
				<a class="btn-header btn-icon" href="https://github.com/damir3/SVGSketcher" target="_blank" rel="noopener" title="GitHub" aria-label="GitHub">
					${ICONS.github}
				</a>
				${options.version ? `<span class="app-version" title="Version">${options.version}</span>` : ''}
			</div>
		</header>

		<!-- MAIN WORKSPACE -->
		<div class="cad-workspace">
			<!-- LEFT TOOLBAR -->
			<aside class="cad-toolbar" id="toolbar"></aside>

			<!-- CANVAS VIEWPORT -->
			<main class="cad-canvas-container">
				<svg id="cad-svg"></svg>
			</main>

			<!-- RIGHT SIDEBAR -->
			<aside class="cad-sidebar" aria-label="Inspector">
				<section class="check-panel" id="check-panel" aria-labelledby="check-title" hidden></section>
				<div class="sidebar-inspector" id="sidebar"></div>
			</aside>
		</div>

		<!-- BOTTOM STATUS BAR -->
		<footer class="cad-footer">
			<div class="footer-coords">
				<span>X: <strong id="coord-x">0.0</strong> mm</span>
				<span>Y: <strong id="coord-y">0.0</strong> mm</span>
				<span>Zoom: <strong id="zoom-level">${Math.round(DEFAULT_ZOOM * 100)}%</strong></span>
			</div>
			<div class="footer-status">
				<span>Constraint Solver: <strong id="solver-time">0.0 ms</strong></span>
				<span>Region Solver: <strong id="region-solver-time" title="Time for the last region calculation">0.0 ms</strong></span>
				<button type="button" class="dof-badge status-fully" id="dof-status-badge" aria-pressed="false">
					<span class="dof-indicator"></span>
					<span id="dof-status-label">Fully Defined (0 DoF)</span>
					<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M8 1v14M1 8h14M5.5 3.5 8 1l2.5 2.5M5.5 12.5 8 15l2.5-2.5M3.5 5.5 1 8l2.5 2.5M12.5 5.5 15 8l-2.5 2.5"/>
					</svg>
				</button>
			</div>
		</footer>

		<dialog class="svg-export-dialog" id="svg-export-dialog" aria-labelledby="svg-export-title">
			<form method="dialog">
				<h2 id="svg-export-title">SVG Options</h2>
				${fileNameField()}
				<label class="svg-export-row">
					Units
					<select name="units" autofocus>
						${SVG_EXPORT_UNITS.map(
							({ id, label }) => `<option value="${id}"${id === 'mm' ? ' selected' : ''}>${label}</option>`
						).join('')}
					</select>
				</label>
				<label class="svg-export-row">
					Line width (mm)
					<input type="number" name="strokeWidth" min="0.001" step="any" value="${SVG_EXPORT_STYLE.strokeWidth}" required />
				</label>
				<fieldset>
					<legend>Include in SVG</legend>
					<label id="sheet-layer" hidden><input type="checkbox" name="layers" value="sheet" checked /> Drawing sheet</label>
					<label><input type="checkbox" name="layers" value="solid" checked /> Solid geometry</label>
					<label><input type="checkbox" name="layers" value="engineeringLines" checked /> Engineering lines</label>
					<label><input type="checkbox" name="layers" value="regions" checked /> Region fills</label>
					<label><input type="checkbox" name="layers" value="images" checked /> Reference images</label>
					<label><input type="checkbox" name="layers" value="dimensions" /> Dimensions and angles</label>
				</fieldset>
				<p id="sheet-export-note" hidden></p>
				<p>The editable Sketcher data is saved with the SVG.</p>
				<div class="svg-export-actions">
					<button type="button" class="btn-header" id="btn-cancel-svg-export">Cancel</button>
					<button type="submit" class="btn-header primary">${svgAction === 'save' ? 'Save…' : 'Export…'}</button>
				</div>
			</form>
		</dialog>
	`;

	// Elements
	const svg = document.getElementById('cad-svg') as unknown as SVGSVGElement;
	const toolbarContainer = document.getElementById('toolbar') as HTMLElement;
	const sidebarContainer = document.getElementById('sidebar') as HTMLElement;
	bindHeaderMenus(app.querySelector<HTMLElement>('.cad-header')!, openExample);
	const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
	const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
	const btnSnapHeader = document.getElementById('btn-snap-header') as HTMLButtonElement;
	const btnRegionsHeader = document.getElementById('btn-regions-header') as HTMLButtonElement;
	const btnConstraintBadgesHeader = document.getElementById('btn-constraint-badges-header') as HTMLButtonElement;
	const btnDimensionsHeader = document.getElementById('btn-dimensions-header') as HTMLButtonElement;
	const btnArrange = document.getElementById('btn-arrange-dimensions') as HTMLButtonElement;
	const btnConstructionHeader = document.getElementById('btn-construction-header') as HTMLButtonElement;
	const btnConstructionMenu = document.querySelector<HTMLButtonElement>('#btn-construction-menu')!;
	const constructionMenu = document.querySelector<HTMLElement>('#construction-menu')!;
	const constructionControl = constructionMenu.parentElement!;
	const constructionOptions = LINE_TYPE_OPTIONS.map(mode => ({
		...mode,
		button: constructionMenu.querySelector<HTMLButtonElement>(`#construction-mode-${mode.type}`)!,
	}));
	const btnFitView = document.getElementById('btn-fit-view') as HTMLButtonElement;
	const btnImport = document.getElementById('btn-import') as HTMLButtonElement;
	const fileInputSketch = document.getElementById('file-input-sketch') as HTMLInputElement;
	const fileInputImage = document.getElementById('file-input-image') as HTMLInputElement;
	const btnSvg = document.getElementById(`btn-${svgAction}`) as HTMLButtonElement;
	const btnSaveAs = document.getElementById('btn-save-as') as HTMLButtonElement | null;
	const btnTheme = document.getElementById('btn-theme') as HTMLButtonElement;
	const canvasContainer = document.querySelector('.cad-canvas-container') as HTMLElement;

	const coordX = document.getElementById('coord-x') as HTMLElement;
	const coordY = document.getElementById('coord-y') as HTMLElement;
	const zoomLevel = document.getElementById('zoom-level') as HTMLElement;
	const solverTime = document.getElementById('solver-time') as HTMLElement;
	const regionSolverTime = document.getElementById('region-solver-time') as HTMLElement;
	const dofStatusBadge = document.getElementById('dof-status-badge') as HTMLButtonElement;
	const dofStatusLabel = document.getElementById('dof-status-label') as HTMLElement;

	// Initialization of Architecture
	const sketch = new SketchDocument();
	sketch.solverCoordinator.onConstraintRejected(() => {
		queueMicrotask(() => showToast('Failed to solve', REFUSAL_TOAST_MS));
	});
	sketch.solverCoordinator.onReferenceCreated(() => {
		queueMicrotask(() => showToast('Reference dimension created'));
	});
	const canvasRect = svg.getBoundingClientRect();
	const viewport = new Viewport(canvasRect.width || 800, canvasRect.height || 600);
	const renderer = new SVGRenderer(svg);
	renderer.onRegionSolve = elapsedMs => {
		regionSolverTime.textContent = `${elapsedMs.toFixed(2)} ms`;
	};
	const interaction = new CanvasInteraction(svg, sketch, viewport, renderer);
	if (options.projectionHost) interaction.setProjectionHost(options.projectionHost);
	const toolbar = new Toolbar(toolbarContainer, sketch, interaction);
	const sidebar = new Sidebar(sidebarContainer, sketch, interaction);
	const dimModal = new DimensionModal(sketch);
	const deleteConstraintDialog = new DeleteConstraintDialog();
	const paramModal = new ParametersPopup(sketch);

	const confirmConstraintDelete: ConfirmConstraintDelete = constraints => deleteConstraintDialog.open(constraints);
	interaction.onConfirmConstraintDelete = confirmConstraintDelete;
	sidebar.onConfirmConstraintDelete = confirmConstraintDelete;

	const btnParameters = document.getElementById('btn-parameters') as HTMLButtonElement;
	document.getElementById('btn-edit-parameters')!.onclick = () => btnParameters.click();
	btnParameters?.addEventListener('click', () => {
		paramModal.toggle();
	});

	const settingsDialog = new SettingsDialog(() => {
		if (!isToolEnabled(interaction.activeTool)) interaction.setTool('select');
		toolbar.updateAnnotations();
		sidebar.render();
	});
	for (const id of ['btn-settings', 'btn-settings-header']) {
		document.getElementById(id)!.addEventListener('click', () => settingsDialog.open());
	}

	const sheetDialog = new SheetDialog({
		sketch,
		title: () => {
			const name = document.getElementById('sketch-name')!.textContent ?? '';
			return name === DEFAULT_SKETCH_NAME ? undefined : name;
		},
		onLaidOut: isNew => {
			if (isNew) showToast('Double-click a place in the title block to fill it in');
			sketch.clearSelection();
			interaction.fitToView();
		},
	});
	const openSheetDialog = () => {
		if (interaction.hasUnfinishedWork()) interaction.setTool('select');
		sheetDialog.open();
	};
	document.getElementById('btn-drawing-sheet')!.addEventListener('click', openSheetDialog);
	sidebar.onSetUpSheet = openSheetDialog;
	document.getElementById('btn-print')!.addEventListener('click', () => {
		if (interaction.hasUnfinishedWork()) interaction.setTool('select');
		const { sheet } = sketch;
		const page = exportPage(renderer, sketch);
		if (!sheet || !page) {
			showToast('Add a sheet of paper to print the drawing on');
			openSheetDialog();
			return;
		}
		const name = document.getElementById('sketch-name')!.textContent || DEFAULT_SKETCH_NAME;
		printPage(page, sheet, name).catch(error => {
			showToast(`Failed to print: ${error instanceof Error ? error.message : error}`, REFUSAL_TOAST_MS);
		});
	});
	const sheetCellEditor = new SheetCellEditor();
	interaction.onEditSheetCell = ({ entry, x, y, width, height }) => {
		const { sheet } = sketch;
		if (!sheet) return;
		if (!isSheetField(entry)) {
			openSheetDialog();
			return;
		}
		const canvas = svg.getBoundingClientRect();
		const corner = viewport.worldToScreen(paperToSketch(sheet, { x, y }));
		const zoom = viewport.zoom / scaleFactor(sheet.scale);
		sheetCellEditor.open({
			field: entry,
			value: entryText(sheet, entry),
			rect: { left: canvas.left + corner.x, top: canvas.top + corner.y, width: width * zoom, height: height * zoom },
			onCommit: text => editSheetField(sketch, entry, text),
		});
	};

	// Connect callbacks
	interaction.onEditDimension = (constraint, screenPos, isNew) => {
		dimModal.open(constraint, screenPos, isNew);
		return isNew && !constraint.isReference;
	};

	interaction.onToolChange = tool => {
		toolbar.setActiveButton(tool);
		sidebar.render();
	};

	interaction.onViewportChange = () => {
		// The cell that is being written in has moved.
		sheetCellEditor.close(true);
		zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
	};

	interaction.onConstructionChange = (active, lineType) => {
		toolbar.setConstructionActive(active);
		btnConstructionHeader.classList.toggle('active', active);
		btnConstructionHeader.setAttribute('aria-pressed', String(active));
		for (const { type, button } of constructionOptions) {
			button.setAttribute('aria-pressed', String(type === lineType));
		}
		if (btnConstructionHeader.dataset.lineType === lineType) return;
		const { label } = constructionOptions.find(option => option.type === lineType)!;
		btnConstructionHeader.dataset.lineType = lineType;
		btnConstructionHeader.innerHTML = ICONS[lineType];
		btnConstructionHeader.title = `Toggle ${label} (X)`;
		btnConstructionHeader.setAttribute('aria-label', `Toggle ${label}`);
	};
	interaction.updateConstructionState();

	interaction.onSnappingChange = active => {
		toolbar.setSnappingActive(active);
		btnSnapHeader?.classList.toggle('active', active);
	};
	btnSnapHeader?.classList.toggle('active', interaction.isSnappingEnabled);

	// Resize handling
	function handleResize(): void {
		const rect = svg.getBoundingClientRect();
		if (!viewport.resize(rect.width, rect.height)) return;
		interaction.cancelAnimation();
		interaction.render();
		interaction.onViewportChange?.();
	}

	new ResizeObserver(handleResize).observe(svg);

	setOnFontLoaded(() => {
		renderer.render(sketch, viewport);
	});

	// Track cursor coordinates
	svg.addEventListener('mousemove', e => {
		const rect = svg.getBoundingClientRect();
		const screen = new Vec2(e.clientX - rect.left, e.clientY - rect.top);
		const snap = interaction.findSnap(screen);
		const world = snap ? snap.worldPos : viewport.screenToWorld(screen);
		const { subStep } = viewport.getGridStep();
		const decimals = subStep < 0.1 ? 2 : 1;
		coordX.textContent = world.x.toFixed(decimals);
		coordY.textContent = world.y.toFixed(decimals);
		zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
	});

	function updateUndoRedoButtons(): void {
		if (interaction.isDrawingSpline()) {
			btnUndo.disabled = !interaction.canUndoSplinePoint();
			btnRedo.disabled = !interaction.canRedoSplinePoint();
		} else {
			btnUndo.disabled = !sketch.canUndo();
			btnRedo.disabled = !sketch.canRedo();
		}
		btnUndo.title = btnUndo.disabled ? 'Nothing to undo.' : '';
		btnRedo.title = btnRedo.disabled ? 'Nothing to redo.' : '';
	}

	function updateArrangeButton(): void {
		const hidden = btnDimensionsHeader.getAttribute('aria-checked') === 'false';
		btnArrange.disabled = hidden || ![...sketch.constraints.values()].some(hasLabel);
		btnArrange.title = !btnArrange.disabled
			? 'Find clear places for the selected dimensions, or for all'
			: hidden
				? 'Dimensions are hidden. Show them in the View menu.'
				: 'There are no dimensions.';
	}

	function updateDofStatus(): void {
		const res = sketch.lastSolverResult;
		const dof = res ? res.degreesOfFreedom : 0;
		const status = res ? res.status : 'CONVERGED';

		let statusClass = 'status-under';
		let statusLabel = `Under-constrained (${dof} DoF)`;

		if (status === 'OVER_CONSTRAINED') {
			statusClass = 'status-conflict';
			statusLabel = 'Over-constrained / Conflict';
		} else if (status === 'CONVERGED' && dof === 0) {
			statusClass = 'status-fully';
			statusLabel = 'Fully Defined (0 DoF)';
		}

		dofStatusBadge.className = `dof-badge ${statusClass}`;
		dofStatusLabel.textContent = statusLabel;
		dofStatusBadge.setAttribute('aria-pressed', String(renderer.showDegreesOfFreedom));
		dofStatusBadge.setAttribute('aria-label', `${statusLabel}. Show degrees of freedom`);
		dofStatusBadge.title = renderer.showDegreesOfFreedom
			? 'Hide degrees of freedom. Purple arrows show point motion, orange arrows show radius changes. Linked points may move together.'
			: 'Show remaining degrees of freedom';
	}

	dofStatusBadge.addEventListener('click', () => {
		renderer.showDegreesOfFreedom = !renderer.showDegreesOfFreedom;
		updateDofStatus();
		interaction.render();
	});
	updateDofStatus();
	updateArrangeButton();

	sketch.onChange(() => {
		solverTime.textContent = `${sketch.lastSolveTimeMs.toFixed(2)} ms`;
		if (interaction.activeTool === 'transform' || interaction.activeTool === 'image') interaction.render();
		else renderer.render(sketch, viewport);
		zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
		updateUndoRedoButtons();
		updateArrangeButton();
		updateDofStatus();
	});

	// Header Actions
	function undo(): void {
		if (interaction.isDrawingSpline()) {
			if (interaction.undoSplinePoint()) {
				showToast('Spline: Undo point');
			}
			return;
		}
		if (interaction.undoSketch()) {
			showToast('Undo');
		}
	}
	btnUndo.addEventListener('click', undo);

	function redo(): void {
		if (interaction.isDrawingSpline()) {
			if (interaction.redoSplinePoint()) {
				showToast('Spline: Redo point');
			}
			return;
		}
		if (sketch.redo()) {
			renderer.render(sketch, viewport);
			showToast('Redo');
		}
	}

	btnRedo.addEventListener('click', redo);

	function fitToView(smooth = true): void {
		interaction.fitToView(smooth);
	}

	btnFitView.addEventListener('click', () => fitToView(true));

	const gridToggle = setupGridToggle(document.getElementById('grid-toggle') as HTMLButtonElement, visible => {
		updateGridVisibility(visible);
		options.onGridVisibilityChange?.(visible);
	});

	function setGridVisible(visible: boolean): void {
		gridToggle.setVisible(visible);
		updateGridVisibility(visible);
	}

	function updateGridVisibility(visible: boolean): void {
		renderer.setGridVisible(visible);
		interaction.render();
	}

	btnSnapHeader?.addEventListener('click', () => {
		interaction.toggleSnapping();
	});

	// The button shows the theme it switches to.
	function updateThemeButton(): void {
		const next = getNextTheme();
		const label = `Switch to ${next.label} Theme`;
		const icon = ICONS[`theme_${next.id}` as keyof typeof ICONS] ?? ICONS.theme_light;
		btnTheme.innerHTML = `<span>${icon}</span>${next.label} Theme`;
		btnTheme.title = label;
		btnTheme.setAttribute('aria-label', label);
	}
	onThemeChange(updateThemeButton);
	updateThemeButton();
	btnTheme.addEventListener('click', () => {
		cycleTheme();
	});

	for (const [btn, setVisible] of [
		[btnRegionsHeader, (v: boolean) => renderer.setRegionsVisible(v)],
		[btnConstraintBadgesHeader, (v: boolean) => renderer.setConstraintBadgesVisible(v)],
		[btnDimensionsHeader, (v: boolean) => renderer.setDimensionsVisible(v)],
	] as const) {
		btn?.addEventListener('click', () => {
			const visible = btn.getAttribute('aria-checked') !== 'true';
			btn.setAttribute('aria-checked', String(visible));
			setVisible(visible);
			updateArrangeButton();
		});
	}

	btnConstructionHeader.addEventListener('click', () => {
		setConstructionMenuOpen(false);
		interaction.toggleConstructionMode();
	});
	function setConstructionMenuOpen(open: boolean): void {
		constructionMenu.hidden = !open;
		btnConstructionMenu.setAttribute('aria-expanded', String(open));
	}
	btnConstructionMenu.addEventListener('click', () => {
		const open = constructionMenu.hidden;
		setConstructionMenuOpen(open);
		if (open) {
			const lineType = btnConstructionHeader.dataset.lineType;
			const option = constructionOptions.find(option => option.type === lineType) ?? constructionOptions[0];
			option.button.focus();
		}
	});
	for (const { type, button } of constructionOptions) {
		button.addEventListener('click', () => {
			interaction.setConstructionLineType(type);
			setConstructionMenuOpen(false);
			btnConstructionMenu.focus();
		});
	}
	constructionControl.addEventListener('keydown', e => {
		if (constructionMenu.hidden) return;
		e.stopPropagation();
		if (e.key === 'Escape') {
			setConstructionMenuOpen(false);
			btnConstructionMenu.focus();
		}
	});
	constructionControl.addEventListener('focusout', e => {
		if (!constructionControl.contains(e.relatedTarget as Node | null)) setConstructionMenuOpen(false);
	});
	document.addEventListener('pointerdown', e => {
		if (!constructionControl.contains(e.target as Node)) setConstructionMenuOpen(false);
	});

	const linkDialog = new LinkDialog();
	let imageRequest = 0;
	let replaceImageId: string | null = null;
	function pickImage(id: string | null, byLink = false): void {
		imageRequest++;
		replaceImageId = id;
		if (byLink) {
			linkDialog.open(
				{
					kind: 'image',
					title: id ? 'Replace Image from Link' : 'Add Image from Link',
					action: id ? 'Replace' : 'Add',
				},
				// An image is known by its bytes, but for an SVG, which the browser has to be told.
				({ name, data }) =>
					loadImage(new Blob([data as BlobPart], /\.svg$/i.test(name) ? { type: 'image/svg+xml' } : {}), name)
			);
			return;
		}
		fileInputImage.value = '';
		fileInputImage.click();
	}

	document.getElementById('btn-add-image')?.addEventListener('click', () => pickImage(null));
	document.getElementById('btn-add-image-link')!.addEventListener('click', () => pickImage(null, true));
	interaction.onReplaceImage = pickImage;
	fileInputImage.addEventListener('change', async () => {
		const file = fileInputImage.files?.[0];
		if (!file) return;
		if (/[\\/]/.test(file.name) || file.name === '.' || file.name === '..') {
			showToast('Choose an image with a valid local file name.');
			return;
		}
		const error = await loadImage(file, file.name);
		if (error) showToast(error);
	});

	/** Puts an image in the sketch, or in place of the one it was picked for. Gives why it could not. */
	async function loadImage(file: Blob, fileName: string): Promise<string | undefined> {
		const request = imageRequest;
		const replacement = replaceImageId ? sketch.images.get(replaceImageId) : undefined;
		if (replaceImageId && !replacement) return;
		const objectUrl = URL.createObjectURL(file);
		const decoded = new Image();
		const loaded = await new Promise<boolean>(resolve => {
			decoded.onload = () => resolve(true);
			decoded.onerror = () => resolve(false);
			decoded.src = objectUrl;
		});
		const { naturalWidth, naturalHeight } = decoded;
		const outdated = request !== imageRequest || (replacement && sketch.images.get(replacement.id) !== replacement);
		if (outdated || !loaded || !naturalWidth || !naturalHeight) {
			URL.revokeObjectURL(objectUrl);
			if (outdated) return;
			return loaded ? 'The selected image has no dimensions.' : 'Could not open the selected image.';
		}
		const source = { fileName, objectUrl, naturalWidth, naturalHeight };
		if (replacement) {
			const relinking = !replacement.objectUrl && fileName === replacement.fileName;
			sketch.updateImage(replacement.id, {
				...source,
				height: relinking ? replacement.height : (replacement.width * naturalHeight) / naturalWidth,
			});
			interaction.selectImage(replacement.id);
			return;
		}
		interaction.cancelAnimation();
		const center = viewport.screenToWorld(new Vec2(viewport.width / 2, viewport.height / 2));
		const image = sketch.addImage({
			...center,
			...source,
			width: naturalWidth / viewport.zoom,
			height: naturalHeight / viewport.zoom,
			angle: 0,
			opacity: 1,
		});
		interaction.selectImage(image.id);
		if (naturalWidth > viewport.width || naturalHeight > viewport.height) {
			const target = viewport.getTargetFit(getImageBounds(image), undefined, 0);
			interaction.animateViewportTo(target.panX, target.panY, target.zoom);
		}
	}

	const exportDialog = document.getElementById('svg-export-dialog') as HTMLDialogElement;
	const exportForm = exportDialog.querySelector('form')!;
	const exportSettingsKey = 'sketcher.svgExportSettings';
	const exportFileName = exportForm.querySelector<HTMLInputElement>('[name="fileName"]');
	const exportUnits = exportForm.querySelector<HTMLSelectElement>('[name="units"]')!;
	const exportStrokeWidth = exportForm.querySelector<HTMLInputElement>('[name="strokeWidth"]')!;
	const exportLayers = exportForm.querySelectorAll<HTMLInputElement>('[name="layers"]');
	const readExportLayers = (): Record<string, boolean> =>
		Object.fromEntries(Array.from(exportLayers, input => [input.value, input.checked]));
	/** What to include is remembered apart for sketches and for drawings on a sheet, which are of little use without dimensions. */
	const layerChoices: Record<'layers' | 'sheetLayers', Record<string, boolean>> = {
		layers: readExportLayers(),
		sheetLayers: { ...readExportLayers(), dimensions: true, regions: false, images: false },
	};
	let layerChoice: keyof typeof layerChoices = 'layers';
	let loadRequest = 0;
	const revision = new SketchRevision(sketch);
	const checkPanel = new CheckPanel(document.getElementById('check-panel')!, {
		sketch,
		revision,
		isBusy: () => interaction.hasUnfinishedWork(),
		show: problem => interaction.reveal(problem.entities, problem),
	});
	btnArrange.addEventListener('click', () => {
		if (interaction.hasUnfinishedWork()) interaction.setTool('select');
		const message = arrangeForUser(sketch, viewport);
		interaction.sketchChangedOutside();
		showToast(message);
	});
	document.getElementById('btn-check-sketch')!.addEventListener('click', () => {
		if (interaction.hasUnfinishedWork()) interaction.setTool('select');
		checkPanel.open();
	});
	/** The file that Save writes to. An opened file is not one: it may hold what the sketch does not. */
	let savedFile: FileSystemFileHandle | undefined;
	/** The sketch is that of a file now, or a new one. */
	function setFile(name?: string, handle?: FileSystemFileHandle): void {
		savedFile = handle;
		revision.markSaved();
		if (options.useFileNameAsSketchName !== false) setSketchName(name?.replace(/\.svg$/i, '') ?? DEFAULT_SKETCH_NAME);
	}

	function newSketch(): void {
		const hasContent =
			sketch.getPrimitiveCollections().some(({ map }) => map.size) ||
			sketch.texts.size ||
			sketch.images.size ||
			sketch.parameters.size ||
			sketch.constraints.size ||
			sketch.sheet ||
			sketch.canUndo();
		if (hasContent && !window.confirm('Start a new sketch? Unsaved changes will be lost.')) return;
		resetSketch();
	}

	function resetSketch(): void {
		loadRequest++;
		imageRequest++;
		interaction.setTool('select');
		viewport.cancelAnimation();
		viewport.zoom = DEFAULT_ZOOM;
		viewport.centerOrigin();
		sketch.clear();
		sketch.clearHistory();
		updateUndoRedoButtons();
		setFile();
	}

	const btnNew = document.getElementById('btn-new') as HTMLButtonElement;
	btnNew.onclick = newSketch;

	const sketchName = document.getElementById('sketch-name')!;
	function setSketchName(name: string): void {
		sketchName.textContent = name;
		sketchName.title = name;
	}
	try {
		const saved = JSON.parse(localStorage.getItem(exportSettingsKey) ?? 'null');
		if (saved && typeof saved === 'object') {
			if (SVG_EXPORT_UNITS.some(({ id }) => id === saved.units)) exportUnits.value = saved.units;
			if (Number.isFinite(saved.strokeWidth) && saved.strokeWidth >= Number(exportStrokeWidth.min)) {
				exportStrokeWidth.value = String(saved.strokeWidth);
			}
			for (const choice of ['layers', 'sheetLayers'] as const) {
				for (const layer of Object.keys(layerChoices[choice])) {
					const checked = saved[choice]?.[layer];
					if (typeof checked === 'boolean') layerChoices[choice][layer] = checked;
				}
			}
			showLayerChoice();
		}
	} catch {
		// Keep the defaults when stored settings are invalid or storage is unavailable.
	}
	function showLayerChoice(): void {
		exportLayers.forEach(input => {
			input.checked = layerChoices[layerChoice][input.value];
		});
	}
	/** Fits the options to the sketch, which may have got a sheet or lost it. */
	function updateExportForm(): void {
		const { sheet } = sketch;
		const choice = sheet ? 'sheetLayers' : 'layers';
		if (choice !== layerChoice) {
			layerChoice = choice;
			showLayerChoice();
		}
		document.getElementById('sheet-layer')!.hidden = !sheet;
		// The size of the paper decides these.
		const onPaper = !!sheet && layerChoices.sheetLayers.sheet;
		exportUnits.disabled = exportStrokeWidth.disabled = onPaper;
		const note = document.getElementById('sheet-export-note')!;
		note.hidden = !onPaper;
		if (onPaper) {
			note.textContent = `The page is ${sheet.format} in its real size, at ${sheet.scale}. Lines are ${SHEET_LINE_WIDTH} and ${SHEET_LINE_WIDTH / 2} mm wide, and dimension text is 3.5 mm high.`;
		}
	}
	function saveExportSettings(): void {
		if (!exportStrokeWidth.validity.valid) return;
		layerChoices[layerChoice] = readExportLayers();
		try {
			localStorage.setItem(
				exportSettingsKey,
				JSON.stringify({ units: exportUnits.value, strokeWidth: exportStrokeWidth.valueAsNumber, ...layerChoices })
			);
		} catch {
			// Export remains available when browser storage is unavailable.
		}
	}
	function showSaveError(error: unknown): void {
		showToast(`Failed to save the file: ${error instanceof Error ? error.message : error}`, REFUSAL_TOAST_MS);
	}

	/** Takes the name of the sketch unless another was typed. Returns nothing if the file was not saved. */
	async function askAndSave(
		content: string,
		extension: string,
		type: string,
		typedName?: string
	): Promise<SavedFile | undefined> {
		try {
			return await saveFile(content, toFileName(typedName ?? sketchName.textContent ?? '', extension), type);
		} catch (error) {
			showSaveError(error);
			return undefined;
		}
	}
	exportForm.addEventListener('change', () => {
		saveExportSettings();
		updateExportForm();
	});
	function openExportDialog(): void {
		if (exportDialog.open) return;
		updateExportForm();
		if (exportFileName) exportFileName.value = toFileName(sketchName.textContent ?? '', 'svg');
		exportDialog.showModal();
	}

	let writing = false;
	/** Writes to the file chosen before, with the same options. */
	async function saveAgain(handle: FileSystemFileHandle): Promise<void> {
		if (writing) return;
		// Finish typing a value, as opening the dialog does.
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		writing = true;
		const { version } = revision;
		try {
			await writeFile(handle, exportSVG());
			// The browser may have asked for permission, and an agent may have worked meanwhile.
			if (revision.version === version) revision.markSaved();
			showToast(`Saved: ${handle.name}`);
		} catch (error) {
			showSaveError(error);
			// The file may be gone or read-only. Offer another place, unless the sketch is a different one now.
			if (savedFile === handle && !document.querySelector('dialog[open]')) openExportDialog();
		} finally {
			writing = false;
		}
	}

	btnSvg.addEventListener('click', () => {
		updateExportForm();
		// The dialog shows what is wrong with its values.
		if (savedFile && svgAction === 'save' && exportForm.checkValidity()) void saveAgain(savedFile);
		else openExportDialog();
	});
	btnSaveAs?.addEventListener('click', openExportDialog);
	exportDialog.querySelector('#btn-cancel-svg-export')?.addEventListener('click', () => exportDialog.close());
	exportDialog.addEventListener('keydown', e => e.stopPropagation());

	function exportSVG(): string {
		const settings = new FormData(exportForm);
		const unit = settings.get('units');
		const scale = SVG_EXPORT_UNITS.find(({ id }) => id === unit)?.scale ?? PIXELS_PER_MILLIMETER;
		const layers = settings.getAll('layers');
		const strokeWidth = exportStrokeWidth.valueAsNumber;
		const sheet = layers.includes('sheet') ? sketch.sheet : null;
		const exportDimensions = () =>
			sheet
				? dimensionsOnPaper(renderer, sketch, sheet.scale)
				: renderer.exportDimensions(sketch, viewport, strokeWidth);
		return sketch.exportSVG(
			viewport.getState(),
			scale,
			{
				strokeWidth,
				sheet: sheet !== null,
				regions: layers.includes('regions'),
				solid: layers.includes('solid'),
				engineeringLines: layers.includes('engineeringLines'),
				images: layers.includes('images'),
				dimensions: layers.includes('dimensions'),
			},
			layers.includes('dimensions') ? exportDimensions() : undefined
		);
	}

	exportForm.addEventListener('submit', async e => {
		e.preventDefault();
		// The dialog stays open until the file is saved: Cancel leads back to it, and agents wait.
		const saved = await askAndSave(exportSVG(), 'svg', 'image/svg+xml', exportFileName?.value);
		if (!saved) return;
		setFile(saved.name, saved.handle);
		exportDialog.close();
		if (svgAction === 'export') showToast('SVG exported successfully');
		else showToast(saved.handle ? `Saved: ${saved.name}` : 'SVG download started');
	});

	const btnDxf = document.getElementById('btn-export-dxf') as HTMLButtonElement;
	const dxfExportDialog = new DxfExportDialog();
	btnDxf.addEventListener('click', () => {
		dxfExportDialog.open(toFileName(sketchName.textContent ?? '', 'dxf'), sketch.sheet);
	});
	dxfExportDialog.onExport = async (exportOptions, typedName) => {
		const { sheet } = sketch;
		const { content, skippedTexts } = sketch.exportDXF({
			...exportOptions,
			dimensions: sheet && exportOptions.dimensions ? dimensionShapesOnPaper(renderer, sketch, sheet.scale) : undefined,
		});
		if (!(await askAndSave(content, 'dxf', 'application/dxf', typedName))) return;
		dxfExportDialog.close();
		if (skippedTexts) {
			showToast(`DXF exported without ${skippedTexts} text(s): the font is not loaded.`, REFUSAL_TOAST_MS);
		} else {
			showToast('DXF exported successfully');
		}
	};

	type OpenResult = { error?: string; notes: string[] };

	function openDxf(fileName: string, content: string): OpenResult {
		const result = sketch.importDXF(content);
		if (!result.success) return { error: result.error || 'Unknown error', notes: [] };
		// The sketch is saved as SVG from here on.
		setFile(fileName.replace(/\.dxf$/i, '.svg'));
		updateUndoRedoButtons();
		imageRequest++;
		if (interaction.activeTool === 'image') interaction.setTool('select');
		fitToView(false);
		const notes = describeDxfImport(result);
		showToast([`Opened: ${fileName}.`, ...notes].join(' '), notes.length ? REFUSAL_TOAST_MS : undefined);
		return { notes };
	}

	function openSvg(fileName: string, content: string, imageUrls?: Record<string, string>): OpenResult {
		const result = sketch.importSVG(content);
		if (!result.success) return { error: result.error || 'Unknown error', notes: [] };
		for (const image of sketch.images.values()) {
			if (imageUrls) image.objectUrl = imageUrls[`../samples/${image.fileName}`];
		}
		setFile(fileName);
		updateUndoRedoButtons();
		if (result.exportSettings) {
			exportStrokeWidth.value = String(result.exportSettings.strokeWidth);
			saveExportSettings();
		}
		imageRequest++;
		if (interaction.activeTool === 'image') interaction.setTool('select');
		if (result.viewport && viewport.restoreState(result.viewport)) {
			renderer.render(sketch, viewport);
			zoomLevel.textContent = `${Math.round(viewport.zoom * 100)}%`;
		} else {
			fitToView(false);
		}
		const notes = Array.from(sketch.images.values()).some(image => !image.objectUrl)
			? ['Use Replace Image to relink its images.']
			: [];
		const message = notes.length ? `Opened: ${fileName}. ${notes[0]}` : `Opened: ${fileName}`;
		showToast(message);
		void reportMissingFonts(message);
		return { notes };
	}

	/** Adds to the message about an opened file which fonts its texts are shown without. */
	async function reportMissingFonts(message: string): Promise<void> {
		const request = loadRequest;
		const missing = await findMissingFonts(sketch.texts.values());
		if (!missing.length || request !== loadRequest) return;
		const where = isLocalFontAccessSupported() ? 'scan the system fonts or load a font file' : 'load a font file';
		showToast(
			`${message.replace(/\.$/, '')}. Not loaded: ${missing.join(', ')}. To use the font, select the text and ${where}.`,
			REFUSAL_TOAST_MS
		);
	}

	function openContent(fileName: string, content: string): OpenResult {
		loadRequest++;
		return (/\.dxf$/i.test(fileName) ? openDxf : openSvg)(fileName, content);
	}

	async function openExample(name: string, load: () => Promise<string>): Promise<void> {
		const request = ++loadRequest;
		let content: string;
		try {
			content = await load();
		} catch {
			if (request === loadRequest) showToast(`Failed to load ${name}`);
			return;
		}
		if (request !== loadRequest) return;
		const images = import.meta.glob<string>('../samples/*.{png,jpg,jpeg,webp}', {
			query: '?url',
			import: 'default',
			eager: true,
		});
		const { error } = openSvg(name, content, images);
		if (error) alert(`Failed to load ${name}: ${error}`);
	}

	function loadSketchFile(file: File): void {
		const isDxf = /\.dxf$/i.test(file.name);
		if (!isDxf && !file.name.toLowerCase().endsWith('.svg') && file.type !== 'image/svg+xml') {
			showToast('Please select a valid .svg or .dxf file');
			return;
		}

		const request = ++loadRequest;
		const reader = new FileReader();
		reader.onload = e => {
			if (request !== loadRequest) return;
			const content = e.target?.result;
			if (typeof content !== 'string') return;
			const { error } = openContent(file.name, content);
			if (error) alert(`Failed to load ${isDxf ? 'DXF' : 'SVG'}: ${error}`);
		};
		reader.onerror = () => {
			showToast('Failed to read file');
		};
		reader.readAsText(file);
	}

	btnImport.addEventListener('click', () => {
		fileInputSketch.value = '';
		fileInputSketch.click();
	});

	document.getElementById('btn-import-link')!.addEventListener('click', () => {
		linkDialog.open({ kind: 'drawing', title: 'Open from Link', action: 'Open' }, ({ name, data }) => {
			const { error } = openContent(name, new TextDecoder().decode(data));
			return error && `Failed to load ${name}: ${error}`;
		});
	});

	fileInputSketch.addEventListener('change', () => {
		const file = fileInputSketch.files?.[0];
		if (file) {
			loadSketchFile(file);
		}
	});

	if (canvasContainer) {
		canvasContainer.addEventListener('dragover', e => {
			e.preventDefault();
			if (e.dataTransfer) {
				e.dataTransfer.dropEffect = 'copy';
			}
			canvasContainer.classList.add('drag-over');
		});

		canvasContainer.addEventListener('dragleave', e => {
			e.preventDefault();
			canvasContainer.classList.remove('drag-over');
		});

		canvasContainer.addEventListener('drop', e => {
			e.preventDefault();
			canvasContainer.classList.remove('drag-over');
			const file = e.dataTransfer?.files?.[0];
			if (file) {
				loadSketchFile(file);
			}
		});
	}

	const fileCommands = new Map<string, HTMLButtonElement | null>([
		['KeyN', btnNew],
		['KeyO', btnImport],
		[svgAction === 'save' ? 'KeyS' : 'KeyE', btnSvg],
		['Shift+KeyS', btnSaveAs],
		[svgAction === 'save' ? 'KeyE' : 'Shift+KeyE', btnDxf],
	]);
	// Capture file commands before the canvas handles single-letter tool shortcuts.
	window.addEventListener(
		'keydown',
		e => {
			if (
				!(e.ctrlKey || e.metaKey) ||
				e.altKey ||
				e.isComposing ||
				e.defaultPrevented ||
				document.querySelector('dialog[open]')
			)
				return;
			const command = fileCommands.get(e.shiftKey ? `Shift+${e.code}` : e.code);
			if (!command) return;
			e.preventDefault();
			e.stopPropagation();
			if (!e.repeat) command.click();
		},
		true
	);

	const viewCommands = new Map([
		['KeyC', btnConstraintBadgesHeader],
		['KeyD', btnDimensionsHeader],
		['KeyG', document.getElementById('grid-toggle') as HTMLButtonElement],
	]);
	// Capture view commands too: the canvas would switch to the tool with the same letter.
	window.addEventListener(
		'keydown',
		e => {
			if (
				!e.shiftKey ||
				e.ctrlKey ||
				e.metaKey ||
				e.altKey ||
				e.isComposing ||
				e.defaultPrevented ||
				isEditableElement(e.target as HTMLElement | null) ||
				isEditableElement(document.activeElement as HTMLElement | null) ||
				document.querySelector('dialog[open]')
			)
				return;
			const command = viewCommands.get(e.code);
			if (!command) return;
			e.preventDefault();
			e.stopPropagation();
			if (!e.repeat) command.click();
		},
		true
	);

	// Keyboard Shortcuts
	window.addEventListener('keydown', e => {
		const target = e.target as HTMLElement | null;
		const isCtrlOrCmd = e.ctrlKey || e.metaKey;
		const isUndo = isCtrlOrCmd && !e.shiftKey && (e.key.toLowerCase() === 'z' || e.code === 'KeyZ');
		if (
			isUndo &&
			((interaction.activeTool === 'fillet' && target?.closest?.('.fillet-popup')) ||
				(interaction.activeTool === 'chamfer' && target?.closest?.('.chamfer-popup')))
		) {
			e.preventDefault();
			undo();
			return;
		}
		const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
		if (isEditableElement(target) || isEditableElement(activeEl)) {
			return;
		}

		if (isCtrlOrCmd) {
			// Undo: Ctrl+Z / Cmd+Z (without Shift)
			if (isUndo) {
				e.preventDefault();
				undo();
				return;
			}

			// Redo: Ctrl+Y / Cmd+Y OR Ctrl+Shift+Z / Cmd+Shift+Z
			const isRedoZ = (e.key === 'z' || e.key === 'Z' || e.code === 'KeyZ') && e.shiftKey;
			const isRedoY = e.key === 'y' || e.key === 'Y' || e.code === 'KeyY';
			if (isRedoZ || isRedoY) {
				e.preventDefault();
				redo();
				return;
			}
		}

		if (e.code === 'F2' && !busyReason()) {
			e.preventDefault();
			sidebar.editName();
			return;
		}

		if (e.code === 'KeyZ') {
			if (!isCtrlOrCmd) {
				fitToView();
			}
		}

		if (e.code === 'KeyP' && (isMac ? e.metaKey : e.ctrlKey)) {
			e.preventDefault();
			paramModal.toggle();
		}
	});

	/** Why an agent has to wait with its changes. */
	function busyReason(): string | undefined {
		if (document.querySelector('dialog[open]')) return 'A dialog is open in SVG Sketcher.';
		if (
			document.querySelector(
				'.dimension-popup:not(.hidden), .inspector-inline-editor:not(.hidden), .sheet-cell-editor:not(.hidden)'
			)
		)
			return 'The user is typing a value in SVG Sketcher.';
		if (interaction.hasUnfinishedWork())
			return `The user is in the middle of something in SVG Sketcher (tool: ${interaction.activeTool}).`;
		return undefined;
	}

	updateUndoRedoButtons();
	renderer.render(sketch, viewport);
	options.agent?.({
		sketch,
		revision,
		viewport,
		name: () => document.getElementById('sketch-name')!.textContent ?? '',
		busy: busyReason,
		changed: (label, first) => {
			interaction.sketchChangedOutside();
			if (first) fitToView(false);
			showToast(`Agent: ${label}`);
		},
		restore: direction => {
			if (direction === 'undo') return interaction.undoSketch();
			if (!sketch.redo()) return false;
			interaction.sketchChangedOutside();
			return true;
		},
		newSketch: resetSketch,
		openFile: openContent,
		exportDimensions: strokeWidth => renderer.exportDimensions(sketch, viewport, strokeWidth),
		paperDimensions: scale => dimensionsOnPaper(renderer, sketch, scale),
		dimensionShapes: scale => dimensionShapesOnPaper(renderer, sketch, scale),
		showToast,
	});
	options.onReady?.({
		sketch,
		canvas: svg,
		viewport,
		fit: () => fitToView(false),
		setSketchName,
		redraw: () => interaction.render(),
		setGridVisible,
		setReferenceGeometry: references => {
			renderer.externalRegionCurves = references.curves;
			renderer.externalReferenceVertices = references.vertices;
			interaction.snapReferences = references;
		},
		setProjectionCandidate: points => {
			interaction.projectTool.setCandidate(points);
			if (interaction.activeTool === 'project') interaction.updateToolPreview();
		},
		showToast,
		getHoveredId: () => interaction.highlightManager.getHoveredId(),
	});
}

export async function startSketcher(options: SketcherOptions = {}): Promise<void> {
	setToolIconProvider(name => ICONS[name] ?? '');
	preloadFonts();
	// Apply the saved theme before rendering the canvas.
	initTheme();
	initPreferences({ annotations: options.annotations });
	try {
		await initializeGeometryKernel();
	} catch (error) {
		console.error('Failed to initialize Rust/WASM geometry kernel.', error);
		const app = document.getElementById('app');
		if (app) {
			app.textContent = `Failed to load Rust/WASM geometry kernel: ${error instanceof Error ? error.message : String(error)}`;
		}
		return;
	}
	initApp(options);
}
