---
title: Cómo lograr interfaces más ricas
description: Crea un sitio web o una aplicación a partir de una petición breve, usa referencias visuales si quieres y comprueba el resultado.
order: 5
source: d61281f5760652976250b43c77d931dc828aa738
---

# Cómo lograr interfaces más ricas

Si el producto ya funciona y los objetivos están claros, el propio proyecto puede aportar gran parte del contexto. Prueba con una petición directa.

> Crea una página de presentación para este proyecto. Consulta el repositorio, pregunta si necesitas algo y haz que quede genial.

La skill `design` cubre la investigación, las decisiones visuales y la comprobación del resultado. Para una página nueva, estudia trabajos publicados de la misma categoría, planifica la página en torno a una idea, termina la primera vista antes que el resto y hace que una mirada nueva critique el resultado, así que el trabajo tarda más que una sola pasada. La skill `coding` se ocupa de la implementación y el comportamiento. Usa `brainstorming` cuando necesites ayuda para decidir qué construir, por ejemplo, si los clientes deberían comprar en línea o pedir un presupuesto.

## Lo que el agente puede averiguar en el proyecto

Una ruta que ya funciona puede indicar qué acción ofrecer. Un archivo generado por el producto puede ser el elemento visual principal. Una biblioteca de componentes puede definir la tipografía, el espaciado y los estados. Si el README promete una prueba gratuita, pero el producto solo ofrece una lista de espera, es de esperar que el agente pregunte antes de hacer esa promesa en la página.

Cuando el producto no puede ejecutarse donde trabaja el agente, como ocurre con una aplicación de escritorio, el agente reconstruye la pantalla para la página a partir de los estilos, los componentes y los textos de la interfaz del propio proyecto. Con archivos fuente actualizados, el resultado es fiel. Una captura o una grabación que tú aportes es aún mejor.

En el **sitio de una empresa**, busca un ejemplo de trabajo real, la decisión que tomó el equipo y por qué le importa a quien piensa contratarlo. Un proyecto propio puede demostrarlo con honestidad. En una **página de producto**, busca el momento en que queda claro qué aporta el producto al trabajo diario de quien lo usa. En una **interfaz de trabajo**, realiza la tarea habitual con contenido realista, sal y vuelve a entrar. La selección, la posición en la pantalla y el trabajo en curso deberían seguir teniendo sentido.

## Referencias opcionales

Puedes enviar una captura de pantalla, indicar un producto o pedir que el resultado siga de cerca una referencia. Si ya sabes qué rasgos importan, menciónalos. Por ejemplo, «Usa la alineación a la izquierda y el ritmo de esta página. Conserva nuestra paleta clara y evita los degradados». El agente puede buscar ejemplos pertinentes aunque no le envíes ninguno. Si el aspecto exacto importa y no se puede acceder a la fuente, una captura de pantalla ayuda.

Compara a dos escalas. A primera vista, fíjate en qué atrae la atención y cómo cambia la página al desplazarte. Al tamaño de lectura, compara la tipografía, el encuadre, la alineación, los controles y los estados. Una paleta idéntica puede ocultar una composición completamente distinta.

## Crea y revisa en dos pasadas

Una sola petición puede cubrir ambas pasadas. Primero, implementa el flujo principal con contenido real e incluye los estados de carga, vacío y error cuando correspondan. Para una interacción poco habitual, un pequeño prototipo puede ayudar a elegir entre alternativas. Usa los componentes accesibles del proyecto para controles complejos como menús y cuadros de diálogo.

Después, revisa lo que las personas realmente ven y usan. Corrige el problema más importante, vuelve a renderizar y comprueba que la corrección funciona con otros tamaños.

Revisa la primera pantalla y recorre toda la página en el móvil y en el ordenador. ¿Se puede leer la parte de la captura del producto que demuestra lo que afirma el texto? ¿Aporta algo la sección siguiente? Prueba la acción principal, la navegación con teclado, las pantallas estrechas, la recuperación de errores y los temas disponibles. Un informe automático sin errores no responde por sí solo a estas preguntas.

La skill `design` incluye un script de inspección en el navegador. Con Playwright y Chromium disponibles en el proyecto, ejecútalo desde la raíz del proyecto con la ruta de la skill instalada. Este ejemplo presupone que el sitio ya se ejecuta en el puerto 3000 y que la instalación en el espacio de trabajo está en `.agents/skills`. Para una instalación en el espacio de trabajo de Claude, usa `.claude/skills`.

```sh
node .agents/skills/design/scripts/inspect-ui.mjs http://localhost:3000 --out ui-check
```

Abre `ui-check/contact-sheet.png` y `ui-check/report.json`. Usa `--themes light` o `--themes dark` para un solo tema y `--full-page` para una página larga, que primero recorre la página para capturar las secciones que aparecen al desplazarse. Una página que se desplaza dentro de un elemento interno, o que vuelve a ocultar el contenido cuando sale de la ventana, necesita en su lugar capturas de la ventana en varias posiciones de desplazamiento. El script puede detectar desbordamientos, imágenes ausentes, texto pequeño y problemas de contraste, tamaño de las zonas pulsables y foco. Examina cada captura al tamaño de lectura y comprueba las correcciones en los estados afectados.

## Conserva las decisiones importantes

En un proyecto existente, reutiliza su sistema de diseño. Si tomas las mismas decisiones a menudo, documenta los motivos junto a los componentes pertinentes o en una breve guía de diseño del proyecto. Incluye la tarea principal, las restricciones, los patrones recurrentes y los ejemplos que los definen. Así, la próxima persona que contribuya sabrá qué detalles son intencionados.
