# SVG Sketcher MCP server

Draw and edit parametric 2D sketches from an MCP client. Open an existing SVG or DXF, change dimensions, check geometry and save an editable SVG or export a DXF.

Use Node.js 20 or newer. To connect Codex to the [live editor](https://damir3.github.io/SVGSketcher/), run:

```sh
codex mcp add svg-sketcher -- npx -y svg-sketcher-mcp
```

Ask the agent for the connection link. Open it in Chrome and click **Connect**. To work on files without a browser instead, append `--headless` to the command. The server includes the geometry kernel. Use `--root /path/to/drawings` to choose a folder for opening and saving files.

Try asking “Draw a 60 × 40 mm plate with a centered Ø12 mm hole. Save an editable plate.svg and export plate.dxf.”

See the [agent guide](https://github.com/damir3/SVGSketcher/blob/main/docs/ai-agents.md) for other clients, file access and limitations. To install the optional SVG Sketcher skill, copy the `dist/skills/svg-sketcher` folder from this package into your agent's skills directory.

## Licensing

The MCP server and bundled agent skill use the [MirCAD Agent Tools License 1.0](https://github.com/damir3/SVGSketcher/blob/main/mcp/LICENSE). The full text is in the package root and alongside the skill.

Personal use, internal business use, paid design work and sales of the resulting designs or products are royalty-free. Commercial redistribution, hosted access for paying customers and paid integrations specifically targeting these tools require a separate written license. This includes paid skills that call a separately installed server, even as an optional dependency. The provider obtains the license. End users need no additional license for otherwise permitted use.

For commercial licensing, contact [Damir Sagidullin](mailto:damir3@gmail.com).

The SVG Sketcher editor remains under Apache 2.0. See `dist/LICENSE-APACHE-2.0` and `dist/THIRD-PARTY-NOTICES.txt` for bundled components. Headless text uses Liberation Sans, Serif and Mono from [@pages-js/fonts](https://www.npmjs.com/package/@pages-js/fonts) under the SIL Open Font License in `dist/headless/fonts/Liberation-OFL.txt`. The browser editor has only Liberation Sans and takes other fonts from the computer, so letter outlines can differ.
