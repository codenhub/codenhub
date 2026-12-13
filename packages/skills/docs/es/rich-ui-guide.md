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

> Usa `brainstorming`, `design` y `coding`. Antes de escribir código, define 4 criterios de producto (usuario diario, densidad objetivo, qué permanece oculto hasta hacer falta y flujo principal) y comprométete con los rasgos visuales de la(s) captura(s) de referencia adjunta(s) sin copiar su acento de marca. Construye la interfaz funcional local-first con primer pintado síncrono y estados vacío, de carga, de error, con desbordamiento y solo teclado.

### Pasada 2 — Sesión de calidad y pequeños roces

> Haz una pasada dedicada exclusivamente al acabado de interfaz en esta pantalla usando `design` y `coding`. Verifica y corrige cada punto sin añadir nuevas funciones:
>
> 1. Los estados hover y seleccionado nunca cambian `font-weight` ni el grosor del borde; los elementos adyacentes en menús o listas no tienen zonas muertas de clic.
> 2. La interfaz de control usa `user-select: none` y `touch-action: manipulation`; las capas decorativas e iconos de entrada usan `pointer-events: none`; los paneles desplazables mantienen `scrollbar-gutter: stable`.
> 3. Pulsar `Escape` cierra solo la capa activa superior (tooltip/popover → edición en línea → menú anidado → diálogo).
> 4. Los tooltips esperan ~500ms al inicio con calentamiento de `0ms` entre controles hermanos y pistas `<kbd>`; los selectores múltiples agrupan los elementos elegidos solo al abrir y mantienen su posición al alternarlos.
> 5. Las cabeceras fijas muestran líneas de `1px` o translucidez solo cuando el contenido se desplaza por debajo; el modo oscuro usa elevación en tonos obsidiana con reflejos superiores `inset 0 1px 0`; el modo claro usa anillos ópticos y sombras de contacto.
> 6. Los metadatos estáticos nunca parecen píldoras clicables; los totales filtrados indican con honestidad el ruido excluido; los borradores sin guardar y las preferencias de vista persisten entre recargas.

### Pasada 3 — Renderizar, inspeccionar y corregir

> Ejecuta `node scripts/inspect-ui.mjs <url-o-archivo>` desde el directorio instalado de la skill `design`, abre `contact-sheet.png` y `report.json`, enumera cada defecto visual, de contraste, de tamaño de objetivo, de foco y de desbordamiento de mayor a menor gravedad, corrígelos y vuelve a ejecutar `inspect-ui.mjs` hasta llegar a cero errores.
