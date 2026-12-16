---
title: Django
description: Genera una hoja de estilos recortada para un proyecto de Django con frisket build, sírvela a través de la app de archivos estáticos y vuelve a generarla junto a runserver.
order: 13
source: c4fce72637b0b685834782378b7e434a4f6f657e
---

# Django

Un proyecto de Django no tiene bundler, así que `frisket` se une a él como [el comando](../command.md): `frisket build` lee tus plantillas y escribe una hoja de estilos en una carpeta que sirve Django. Node.js ejecuta el comando y Django nunca se entera de que está ahí. Probado con Django 6.1.4, en un proyecto creado con `django-admin startproject` con una carpeta `templates/` a nivel de proyecto.

## Configuración

`frisket` es un paquete de Node.js, así que el proyecto necesita un `package.json` junto a `manage.py`. Parece fuera de lugar durante más o menos un día. Instala `frisket`, y `lightningcss` para minificar lo que escribe:

```sh
npm init -y
npm install -D frisket lightningcss
```

Mantén la hoja de estilos que recortas fuera de las carpetas que sirve Django, como en `assets/`, y escribe la recortada en `static/`:

```js
// frisket.config.mjs
export default {
  sources: ["./assets/widgets.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

El glob `.html` incluye las plantillas de Django. Si usas Jinja y las llamas `base.html.j2` y `home.html.j2`, incluye también `"templates/**/*.j2"` en `content`. Los dos tipos de plantilla [se leen como marcado](../finding-classes.md#cada-archivo-según-su-lenguaje).

Háblale a Django de las dos carpetas en `settings.py`:

```py
# settings.py
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        # …las opciones de la plantilla…
    },
]

STATICFILES_DIRS = [BASE_DIR / "static"]
```

Enlaza la hoja de estilos desde el layout que extiende cada página:

```django
{# templates/base.html #}
{% load static %}
<link rel="stylesheet" href="{% static 'app.css' %}">
{% block content %}{% endblock %}
```

Una página que lo extiende usa la clase:

```django
{# templates/home.html #}
{% extends "base.html" %}
{% block content %}
  <p class="widget">Hello</p>
{% endblock %}
```

Las plantillas dentro de una app, como `blog/templates/`, solo se leen cuando `content` también las nombra, como `"blog/templates/**/*.html"`.

Un formulario que renderiza Django, como `{{ form }}`, toma sus clases de las propias plantillas y del propio código de Django, que `content` no nombra: `errorlist` en una lista de errores, con `nonfield` para los errores del formulario entero, y `helptext` en el texto de ayuda de un campo. Si tu hoja de estilos les da estilos, añade `keep: [".errorlist", ".nonfield", ".helptext"]`. [Clases que añade un framework](../finding-classes.md#clases-que-añade-un-framework) enumera otras, entre ellas las de htmx.

## Comprobarlo

Ejecuta `npx frisket build`. Imprime la ruta y el tamaño de `static/app.css`, que contiene la regla `.widget` y ningún `.gadget`. `python manage.py runserver` la sirve en `/static/app.css`.

## Mientras trabajas

Ejecuta el comando con `--watch` en una segunda terminal, junto al servidor:

```sh
npx frisket build --watch
```

```sh
python manage.py runserver
```

Una clase que añades a una plantilla recibe su regla en cuanto guardas, y la siguiente carga de página la recoge, sin reiniciar ninguno de los dos. [Vigilar los cambios](../command.md#vigilar-los-cambios) explica qué sigue.

## Desplegar

Ejecuta `npx frisket build` antes de `python manage.py collectstatic`, para que la copia que recoge Django sea la actual. La copia recogida en `STATIC_ROOT` empieza con el comentario que escribe `frisket`, así que un glob de `content` que llega a ella se la salta en lugar de conservar las clases del build anterior.

## Siguiente

[El comando](../command.md) enumera cada opción y cada error. [Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
