/** How far the pointer goes before a press on the popup is a drag, and no click on a label. */
const DRAG_THRESHOLD_PX = 4;

export interface PopupPlace {
	left: number;
	top: number;
}

/** Lets a popup be dragged by whatever in it is not a field or a button. `moveTo` gets the place of its corner in the window. */
export function makePopupDraggable(popup: HTMLElement, moveTo: (place: PopupPlace) => void): void {
	let press:
		| {
				pointer: number;
				x: number;
				y: number;
				left: number;
				top: number;
				dragging: boolean;
				listening: AbortController;
		  }
		| undefined;
	let dragged = false;

	const isHandle = (e: MouseEvent) => !(e.target as Element).closest('input, button, select');

	const end = () => {
		press?.listening.abort();
		press = undefined;
		popup.classList.remove('popup-pressed', 'popup-dragging');
	};

	const move = (e: PointerEvent) => {
		if (!press || e.pointerId !== press.pointer) return;
		// The button was let go out of the window.
		if (!(e.buttons & 1)) return end();
		const x = e.clientX - press.x;
		const y = e.clientY - press.y;
		if (!press.dragging) {
			if (Math.hypot(x, y) < DRAG_THRESHOLD_PX) return;
			press.dragging = dragged = true;
			popup.setPointerCapture(e.pointerId);
			popup.classList.add('popup-dragging');
		}
		moveTo({ left: press.left + x, top: press.top + y });
	};

	popup.classList.add('popup-draggable');
	popup.addEventListener('pointerdown', e => {
		if (!e.isPrimary) return;
		end();
		dragged = false;
		if (e.button !== 0 || !isHandle(e)) return;
		const { left, top } = popup.getBoundingClientRect();
		const listening = new AbortController();
		press = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left, top, dragging: false, listening };
		popup.classList.add('popup-pressed');
		// A quick pointer is off the popup by its first move.
		const { signal } = listening;
		const release = (e: PointerEvent) => {
			if (e.pointerId === press?.pointer) end();
		};
		popup.ownerDocument.addEventListener('pointermove', move, { signal });
		popup.ownerDocument.addEventListener('pointerup', release, { signal });
		popup.ownerDocument.addEventListener('pointercancel', release, { signal });
	});
	// The field being edited keeps the focus.
	popup.addEventListener('mousedown', e => {
		if (isHandle(e)) e.preventDefault();
	});
	// A drag by a label must not go on to its field.
	popup.addEventListener(
		'click',
		e => {
			if (!dragged) return;
			dragged = false;
			e.preventDefault();
			e.stopPropagation();
		},
		{ capture: true }
	);
}

/** Puts a dragged popup where the user left it, but within the window. Returns where it got to. */
export function placeDraggedPopup(popup: HTMLElement, { left, top }: PopupPlace): PopupPlace {
	const margin = 16;
	const within = (value: number, size: number, room: number) => Math.max(margin, Math.min(value, room - size - margin));
	const place = {
		left: within(left, popup.offsetWidth, window.innerWidth),
		top: within(top, popup.offsetHeight, window.innerHeight),
	};
	popup.style.left = `${place.left}px`;
	popup.style.top = `${place.top}px`;
	return place;
}
