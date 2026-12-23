---
title: Django
description: Build a trimmed stylesheet for a Django project with frisket build, serve it through the static files app, and rebuild it beside runserver.
order: 13
---

# Django

A Django project has no bundler, so `frisket` joins it as [the command](../command.md): `frisket build` reads your templates and writes one stylesheet into a folder Django serves. Node.js runs the command and Django never knows it is there. Tried with Django 6.1.4, on a project from `django-admin startproject` with a project-level `templates/` folder.

## Setup

`frisket` is a Node.js package, so the project needs a `package.json` beside `manage.py`. It looks out of place for about a day. Install `frisket`, and `lightningcss` to minify what it writes:

```sh
npm init -y
npm install -D frisket lightningcss
```

Keep the stylesheet you trim out of the folders Django serves, such as `assets/`, and write the trimmed one into `static/`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./assets/widgets.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

The `.html` glob picks up Django templates. If you use Jinja and name them `base.html.j2` and `home.html.j2`, include `"templates/**/*.j2"` in `content` too. Both kinds of template are [read as markup](../finding-classes.md#each-file-by-its-language).

Tell Django about both folders in `settings.py`:

```py
# settings.py
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        # …the template's options…
    },
]

STATICFILES_DIRS = [BASE_DIR / "static"]
```

Link the stylesheet from the layout every page extends:

```django
{# templates/base.html #}
{% load static %}
<link rel="stylesheet" href="{% static 'app.css' %}">
{% block content %}{% endblock %}
```

A page that extends it uses the class:

```django
{# templates/home.html #}
{% extends "base.html" %}
{% block content %}
  <p class="widget">Hello</p>
{% endblock %}
```

Templates inside an app, such as `blog/templates/`, are read only when `content` names them too, such as `"blog/templates/**/*.html"`.

A form Django renders, such as `{{ form }}`, holds elements no template of yours writes, so your own stylesheet keeps its rules for `input`, `label`, and the rest, as [Components and template output](../finding-classes.md#components-and-template-output) explains. Its classes need naming: they come from Django's own templates and code, which `content` does not name: `errorlist` on a list of errors, with `nonfield` for the errors of the whole form, and `helptext` on a field's help text. If your stylesheet styles them, add `keep: [".errorlist", ".nonfield", ".helptext"]`. [Classes a framework adds](../finding-classes.md#classes-a-framework-adds) lists others, htmx's among them.

## Check it

Run `npx frisket build`. It prints the path and size of `static/app.css`, which holds the `.widget` rule and no `.gadget`. `python manage.py runserver` serves it at `/static/app.css`.

## While you work

Run the command with `--watch` in a second terminal, beside the server:

```sh
npx frisket build --watch
```

```sh
python manage.py runserver
```

A class you add to a template gets its rule as soon as you save, and the next page load picks it up, with no restart of either. [Watching](../command.md#watching) explains what it follows.

## Deploying

Run `npx frisket build` before `python manage.py collectstatic`, so the copy Django collects is the current one. The collected copy in `STATIC_ROOT` starts with the comment `frisket` writes, so a `content` glob that reaches it skips it rather than keeping last build's classes.

## Next

[The command](../command.md) lists every option and error. [Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
