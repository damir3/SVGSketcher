import { type DrawingSheet, paperSize } from '../model/sheet';

/** Browsers name the PDF after the title of the page, and remove the frame only when printing is over. */
let frame: HTMLIFrameElement | undefined;

/** The page of a printer: the paper of the sheet, with the drawing up to its edges. */
export function printMarkup(page: string, sheet: Pick<DrawingSheet, 'format' | 'landscape'>, title: string): string {
	const { width, height } = paperSize(sheet);
	const name = title.replace(/&/g, '&amp;').replace(/</g, '&lt;');
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${name}</title>
<style>
	@page { size: ${width}mm ${height}mm; margin: 0; }
	html, body { margin: 0; }
	/* Rounding must not push the end of the drawing to a second page. */
	body { height: ${height - 0.5}mm; overflow: hidden; }
	svg { display: block; width: ${width}mm; height: ${height}mm; }
</style>
</head>
<body>${page.replace(/^<\?xml[^>]*\?>\s*/, '')}</body>
</html>`;
}

/** Opens the print dialog of the browser, which can also save the page as a PDF. */
export function printPage(page: string, sheet: DrawingSheet, title: string): Promise<void> {
	frame?.remove();
	const target = document.createElement('iframe');
	frame = target;
	target.setAttribute('aria-hidden', 'true');
	target.tabIndex = -1;
	// A frame that is not displayed is not printed.
	target.style.cssText = 'position: fixed; right: 100%; bottom: 100%; width: 1px; height: 1px; border: 0;';
	return new Promise((resolve, reject) => {
		target.onload = () => {
			const view = target.contentWindow;
			if (!view) {
				reject(new Error('The browser did not open the page to print.'));
				return;
			}
			view.addEventListener('afterprint', () => {
				// Some browsers still read the page when they say that it is printed.
				setTimeout(() => {
					target.remove();
					if (frame === target) frame = undefined;
				}, 1000);
			});
			try {
				view.focus();
				view.print();
				resolve();
			} catch (error) {
				reject(error);
			}
		};
		target.srcdoc = printMarkup(page, sheet, title);
		document.body.appendChild(target);
	});
}
