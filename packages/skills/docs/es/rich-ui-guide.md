---
title: Cómo lograr interfaces más ricas
description: Combina skills con hábitos de flujo de trabajo, referencias visuales reales y comprobaciones visuales automatizadas para entregar interfaces más precisas.
order: 5
source: 6257b3294244502636d6cd0c1978f584114f5ee7
---

# Cómo lograr interfaces más ricas

Las skills establecen valores predeterminados sólidos y evitan errores frecuentes, pero las instrucciones por sí solas no sustituyen el criterio de producto, las referencias visuales ni la inspección de pantallas renderizadas. Combinar las skills adecuadas con unos pocos hábitos repetibles produce interfaces notablemente más nítidas, rápidas y cohesivas.

## Combina las skills adecuadas

Cada etapa del trabajo de interfaz se apoya en una skill distinta:

- **`brainstorming`:** define el criterio de producto antes de construir: quién usa la pantalla a diario, qué flujos debe fomentar la interfaz y qué permanece oculto hasta que hace falta.
- **`design`:** razona sobre jerarquía, densidad, acabado de superficies, ergonomía de teclado, color y movimiento, y después verifica el resultado renderizado.
- **`coding`:** implementa estado optimista, cancelación de peticiones, actualizaciones en vivo sin interrupciones, registros unificados de atajos y comportamiento accesible en el DOM.
- **`audit`:** revisa un cambio terminado en busca de defectos reales de teclado, estado y contraste, separándolos de opiniones estéticas.

## Trabaja en dos pasadas

Pedirle a un agente que invente la arquitectura del producto, implemente la lógica y pula cada detalle de interacción en una sola pasada hace que se pierdan detalles. Divide el trabajo en dos pasadas enfocadas:

1. **Criterio y funcionamiento:** define de tres a cinco decisiones concretas de producto (para quién es, qué queda oculto por defecto, densidad objetivo y flujos principales) y construye la interfaz funcional y local-first con todos sus estados vacíos, de carga y de error.
2. **Sesión de calidad:** dedica una segunda pasada exclusivamente a los pequeños roces: navegación por teclado, retorno del foco, calentamiento de tooltips, estabilidad de selectores, líneas finas en modo oscuro, contención del movimiento e inspección visual.

## Ancla con referencias reales

Adjunta de una a tres capturas de pantalla de productos reales que admires y nombra el rasgo exacto que quieres adoptar o evitar, como "sigue esta jerarquía de superficies en carbón oscuro y píldoras compactas de metadatos, sin copiar su acento púrpura". Las anclas visuales concretas comunican espaciado, contraste y densidad con mucha más fiabilidad que los adjetivos.

## Prototipa interacciones nuevas en código

Cuando una pantalla introduce un flujo poco habitual —como un banco de trabajo multipanel para agentes, un diseño propio de revisión o un editor especializado— construye dos o tres pequeños prototipos interactivos en HTML y pruébalos con clics antes de fijar una arquitectura. Los matices de tiempo, foco y puntero aparecen de inmediato en el código y pasan inadvertidos en maquetas estáticas.

## Automatiza las comprobaciones visuales y de accesibilidad

Ejecuta el script de inspección incluido en la skill `design` desde el directorio de la skill instalada, como `.claude/skills/design/` (`node scripts/inspect-ui.mjs <url-o-archivo-html>`; si tu proyecto no tiene Playwright, ejecuta antes `npm install --prefix scripts playwright` en ese directorio), para capturar hojas de contacto en modo claro, oscuro y `prefers-contrast: more` junto con comprobaciones automáticas de fuentes cargadas, desbordamiento horizontal, texto pequeño, tamaño de objetivos, nombres accesibles, contraste de bordes de controles sin texto, imágenes rotas, recorte y contraste de foco, y adaptación de tema. Inspecciona directamente el `contact-sheet.png` generado, corrige los defectos por orden de gravedad y mantén las aserciones recurrentes de contraste y teclado en tu suite de pruebas.

## Mantén un contrato `DESIGN.md` de una página

Las skills en prosa fijan valores predeterminados sólidos, pero sin un contrato estético a nivel de proyecto el agente elige nuevas opacidades de borde, pesos de sombra y densidades en cada pull request. Mantén un breve `DESIGN.md` en la raíz de tu aplicación (junto a `AGENTS.md`) que fije:

```md
# Design contract

- **Product opinion & density:** Daily-use workbench; compact 32–36px rows; rare fields hidden in menus until set.
- **Tokens (OKLCH):** Light canvas `oklch(0.97 0.004 250)`, raised `#fff` + `0 0 0 1px oklch(0 0 0 / 0.06)`. Dark canvas `oklch(0.14 0.006 250)`, raised `oklch(0.18 0.006 250)` + `1px solid oklch(1 0 0 / 0.09)`. Single accent `oklch(0.62 0.16 255)` for primary actions and focus.
- **Typography:** Variable sans (`...`) for UI + `tabular-nums` for counts/dates; monospace strictly for IDs, branches, and code.
- **Visual anchors:** Match [Product A]'s 4-column split shell and monochrome-first chrome; avoid [Product B]'s saturated sidebar badges.
- **Forbidden patterns:** No gradient hero blobs, no cards nested inside bordered panes, no `font-weight` change on hover, no modal `confirm()`.
```

## Combina las skills con primitivas headless y fuentes variables

No le pidas a un agente que implemente desde cero comboboxes complejos con tabindex itinerante, trampas de foco o submenús anidados con elementos `<div>` cuando ya existe una primitiva accesible probada. Combina las skills `design` y `coding` con primitivas headless sin estilos (como Radix, Base UI, React Aria o `@codenhub/components` cuando corresponda) y fuentes variables reales con soporte para `tabular-nums`, y dedica el presupuesto del agente a la jerarquía, la densidad, el acabado de superficies y los flujos propios del producto.

## Recetas de prompts listas para copiar

### Pasada 1 — Criterio de producto, estructura y ancla

> Use `brainstorming`, `design`, and `coding`. Before writing code, state 4 product opinions (daily user, target density, what stays hidden until needed, and primary flow) and commit to the visual traits from the attached reference screenshot(s) without copying its brand accent. Build the working local-first interface with synchronous first paint and empty, loading, error, overflowing, and keyboard-only states.

### Pasada 2 — Sesión de calidad y pequeños roces

> Run a dedicated UI craft pass on this screen using `design` and `coding`. Check and fix every item below without adding features:
>
> 1. Hover/selected states never shift `font-weight` or border width; adjacent menu/list items have zero dead click zones.
> 2. Interactive chrome uses `user-select: none` and `touch-action: manipulation`; decorative overlays and input icons use `pointer-events: none`; scrollable panes keep `scrollbar-gutter: stable`.
> 3. Pressing `Escape` dismisses only the topmost active layer (tooltip/popover → inline edit → nested menu → dialog).
> 4. Tooltips use ~500ms initial delay with `0ms` sibling warmup and `<kbd>` hints; multi-select pickers group selected items on open only and stay put while toggling.
> 5. Sticky headers reveal `1px` hairlines or translucency only after content scrolls underneath; dark mode uses tinted obsidian elevation with `inset 0 1px 0` top highlights; light mode uses optical rings + contact shadows.
> 6. Static metadata never looks like a clickable pill; filtered totals mark excluded noise honestly; unsaved drafts and view preferences persist across reloads.

### Pasada 3 — Renderizar, inspeccionar y corregir

> Run `node scripts/inspect-ui.mjs <url-or-file>` from the installed `design` skill directory, open `contact-sheet.png` and `report.json`, list every visual, contrast, target-size, focus, and overflow defect most damaging first, fix them, and re-run `inspect-ui.mjs` until errors are zero.
