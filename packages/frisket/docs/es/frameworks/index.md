---
title: Frameworks de CSS
description: Por qué un framework de CSS recortado puede romper los componentes que manejan sus scripts, y una lista de keep probada para Bootstrap y Bulma.
group: Frameworks de CSS
order: 10
source: d3ca1e73474668d4e09ac29c236ee4f521937aa8
---

# Frameworks de CSS

Los componentes de un framework de CSS se mueven. Un menú desplegable se abre, un modal oscurece la página que tiene detrás, un menú hamburguesa se despliega, y cada una de esas cosas es una clase o un atributo que un script añade mientras la página está en marcha. Tus plantillas escriben `class="dropdown-menu"`, nunca `class="dropdown-menu show"`, así que `frisket` lee tus archivos, no encuentra ningún `show` y elimina `.dropdown-menu.show { display: block }`. La página se genera, el botón está ahí y el menú nunca se abre.

`keep` es la salida: nombra lo que debe tratarse como encontrado aunque ningún archivo lo muestre, como describe [Configuración](../configuration.md#keep). Lo difícil es saber qué nombrar, y eso es lo que contienen estas páginas: los nombres que añaden los scripts de cada framework, leídos del propio código fuente del framework y probados en un navegador en una página que abre cada componente, generada una vez con la lista y otra sin ella. Para un framework que estas páginas no cubren, o un componente que se les escapó, [el servidor de desarrollo de Vite nombra cada uno](../vite.md#captar-lo-que-añade-un-script) la primera vez que un script lo añade.

| Framework | Sus scripts                                                      | Probado con     | Página                    |
| --------- | ---------------------------------------------------------------- | --------------- | ------------------------- |
| Bootstrap | Los suyos, `bootstrap.bundle.js`                                 | Bootstrap 5.3.9 | [Bootstrap](bootstrap.md) |
| Bulma     | Ninguno; los de la documentación de Bulma, que tu proyecto copia | Bulma 1.0.4     | [Bulma](bulma.md)         |

Cada lista se comprobó con la versión que nombra. Una nueva versión menor del framework puede añadir un componente, o una clase de estado a uno antiguo: cuando actualices, abre cada componente una vez y compáralo con la hoja de estilos sin recortar.

## Un script que `frisket` lee

Un nombre que añade un script aparece en un archivo solo cuando `frisket` lee ese script. Tu propio `app.js`, enumerado en `content`, muestra `"is-active"` en `classList.add("is-active")`, ya que [una cadena muestra todos los roles](../finding-classes.md#cada-archivo-según-su-lenguaje), y sus reglas se quedan sin ningún `keep`. Un script que `frisket` no lee no muestra nada: el bundle de un framework en `node_modules`, un script de un CDN o uno que está fuera de `content`. Cada página dice cuál de los dos casos son los scripts de su framework.

## Siguiente

Abre la página de tu framework. Cuando un componente sigue viéndose mal, [Solución de problemas](../troubleshooting.md) va hacia atrás desde la regla que falta hasta el nombre que hay que conservar.
