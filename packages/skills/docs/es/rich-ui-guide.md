---
title: Cómo lograr interfaces más ricas
description: Combina skills con hábitos de flujo de trabajo, referencias visuales reales y comprobaciones visuales automatizadas para entregar interfaces más precisas.
order: 5
source: dfe47afa5a120306d9b331305731f565db5956db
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

Ejecuta el script de inspección incluido en la skill `design` desde el directorio de la skill instalada, como `.claude/skills/design/` (`node scripts/inspect-ui.mjs <url-o-archivo-html>`; si tu proyecto no tiene Playwright, ejecuta antes `npm install --prefix scripts playwright` en ese directorio), para capturar hojas de contacto en modo claro, oscuro y `prefers-contrast: more` junto con comprobaciones automáticas de fuentes cargadas, desbordamiento horizontal, texto pequeño, tamaño de objetivos, nombres accesibles, recorte de foco y contraste compuesto. Inspecciona directamente el `contact-sheet.png` generado, corrige los defectos por orden de gravedad y mantén las aserciones recurrentes de contraste y teclado en tu suite de pruebas.
