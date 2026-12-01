# Arct

A browser-based 3D architecture planner. Choose a plot of land, draw walls and rooms,
cut doors and windows into them, lay floors and place furniture, all in a live 3D view
with a top-down plan mode.

## Run it

```bash
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. `npm run build:single` also folds
the code into one `dist/standalone.html`; textures stay in `dist/textures/` (without
them, surfaces fall back to flat colours).

## What it does

- **Plot** – start a project by picking the plot width and depth in metres; resize it or
  change the ground later from the Project panel.
- **Walls and rooms** – click corner to corner to chain walls, or drag out a whole room
  (four walls and a floor). Points snap to a 0.25 m grid and to existing wall ends.
  Select a wall to edit its length, height, thickness and colour, or drag its end
  handles; shared corners move together.
- **Levels** – stack storeys with the level switcher beside the view buttons (or PageUp /
  PageDown). Tools draw on the level being edited; Plan shows just that level and Cutaway
  hides everything above it. Level heights are set under Levels in the Project panel.
- **Slabs and roofs** – the Slab tool draws a floor plate or flat roof on top of the
  current level. Make it bigger than the walls below for overhangs and cantilevers; set
  its fascia depth, top finish, soffit (painted, timber boards, concrete) and edge.
- **Columns** – round or square, running up to the slab above; drag to move.
- **Screens** – any wall can be a see-through facade screen instead: vertical slats,
  horizontal louvres or a cobogó lattice, built from real members so they cast patterned
  shadows. Set member size, gap, depth, colour or finish.
- **Doors and windows** – hover a wall and click to cut an opening. Drag it along the
  wall or edit its size and sill height.
- **Finishes** – photo-scanned textures at real-world scale. Walls take separate outside
  and inside finishes (stucco, plaster, render, brick, sandstone, limestone, concrete,
  siding, tile, or plain paint); Arct works out which face of each wall looks outdoors.
  Floors come in indoor (oak, herringbone parquet, marble, travertine, terracotta,
  terrazzo, porcelain, concrete, carpet…), yard (travertine and stone pavers, patio,
  brick, cobbles, gravel, deck, sand, pool water) and garden (lawn, meadow, flower bed,
  soil, mulch) sets, so terraces, pools, paths and beds are drawn with the Floor tool.
  Credits are in `public/textures/CREDITS.md`.
- **Furniture** – 31 pieces across living, bedroom, kitchen, bathroom and outdoor.
  Drag to move, `R` to rotate, recolour from the panel.
- **Views** – orbiting 3D, a top-down plan with wall dimensions, and a cutaway that
  lowers the walls to 1 m.
- **Structure** – the Structure button colours each wall green, amber or red by how close
  it is to failing, with a wall-by-wall report: crushing of piers, slenderness, bending
  under wind or earthquake, wide openings and whole-building racking. Pick the wall
  material (brick, concrete block, reinforced concrete, timber frame, adobe), the roof load
  and a load case (gravity, wind speed and direction, or earthquake shaking in g).
- **Presentation** – *Present* lights the scene from a real sky (HDRI) with soft sun
  shadows and ambient occlusion, and hides the grid and dimensions.
- **Physics test** – *Run physics test* turns the walls into ~1 m blocks glued by breakable
  joints (cannon-es), ties their tops to a roof diaphragm, and applies the load case. Joints
  crack when their force or bending exceeds the material's strength, and you watch the
  house stand, crack or come down. Upper storeys, screens and slabs are carried as weight on
the ground-floor walls; cantilevers themselves are not checked yet. Both models are rules
of thumb, not engineering sign-off.
- Undo/redo, autosave to the browser, JSON export/import and PNG snapshots.

## Keys

`1`–`9` tools · `PageUp`/`PageDown` level · `R` rotate · `Del` delete · `Esc` cancel · `Ctrl+Z` / `Ctrl+Shift+Z`
undo/redo · `Ctrl+D` duplicate

## Code map

| File | Role |
| --- | --- |
| `src/state.js` | Project model, undo history, localStorage, example house |
| `src/scene.js` | Renderer, cameras, ground, dimension labels |
| `src/build.js` | Walls with openings, floors, materials |
| `src/furniture.js` | Furniture catalogue built from primitives |
| `src/tools.js` | Pointer tools and snapping |
| `src/ui.js` | Panels, dialogs, tool rail |
| `src/textures.js` | Texture catalogue, loading, metre-based UVs, wall faces |
| `src/structure.js` | Materials and the static structural checks |
| `src/physics.js` | Rigid-body stress test with breakable joints |
