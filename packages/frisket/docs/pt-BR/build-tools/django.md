---
title: Django
description: Gere uma folha de estilos reduzida para um projeto Django com o frisket build, sirva-a pelo app de arquivos estáticos, e refaça-a ao lado do runserver.
order: 13
source: c4fce72637b0b685834782378b7e434a4f6f657e
---

# Django

Um projeto Django não tem bundler, então o `frisket` entra nele como [o comando](../command.md): o `frisket build` lê os seus templates e escreve uma folha de estilos numa pasta que o Django serve. O Node.js roda o comando, e o Django nem fica sabendo que ele está ali. Testado com o Django 6.1.4, num projeto criado com `django-admin startproject` com uma pasta `templates/` no nível do projeto.

## Configuração

O `frisket` é um pacote Node.js, então o projeto precisa de um `package.json` ao lado do `manage.py`. Ele parece deslocado ali por mais ou menos um dia. Instale o `frisket`, e o `lightningcss` para minificar o que ele escreve:

```sh
npm init -y
npm install -D frisket lightningcss
```

Mantenha a folha de estilos que você reduz fora das pastas que o Django serve, como em `assets/`, e escreva a reduzida em `static/`:

```js
// frisket.config.mjs
export default {
  sources: ["./assets/widgets.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

O glob `.html` pega os templates do Django. Se você usa Jinja e os nomeia `base.html.j2` e `home.html.j2`, inclua `"templates/**/*.j2"` no `content` também. Os dois tipos de template são [lidos como markup](../finding-classes.md#cada-arquivo-pela-linguagem-dele).

Informe as duas pastas ao Django no `settings.py`:

```py
# settings.py
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        # …as opções do template…
    },
]

STATICFILES_DIRS = [BASE_DIR / "static"]
```

Vincule a folha de estilos a partir do layout que toda página estende:

```django
{# templates/base.html #}
{% load static %}
<link rel="stylesheet" href="{% static 'app.css' %}">
{% block content %}{% endblock %}
```

Uma página que o estende usa a classe:

```django
{# templates/home.html #}
{% extends "base.html" %}
{% block content %}
  <p class="widget">Hello</p>
{% endblock %}
```

Templates dentro de um app, como `blog/templates/`, só são lidos quando o `content` também os nomeia, como `"blog/templates/**/*.html"`.

Um formulário que o Django renderiza, como `{{ form }}`, recebe as classes dele dos próprios templates e do código do Django, que o `content` não nomeia: `errorlist` numa lista de erros, com `nonfield` para os erros do formulário inteiro, e `helptext` no texto de ajuda de um campo. Se a sua folha de estilos os estiliza, adicione `keep: [".errorlist", ".nonfield", ".helptext"]`. [Classes que um framework adiciona](../finding-classes.md#classes-que-um-framework-adiciona) lista outras, entre elas as do htmx.

## Confira

Rode `npx frisket build`. Ele imprime o caminho e o tamanho de `static/app.css`, que contém a regra `.widget` e nenhuma `.gadget`. O `python manage.py runserver` o serve em `/static/app.css`.

## Enquanto você trabalha

Rode o comando com `--watch` num segundo terminal, ao lado do servidor:

```sh
npx frisket build --watch
```

```sh
python manage.py runserver
```

Uma classe que você adiciona a um template ganha a regra dela assim que você salva, e o próximo carregamento de página a pega, sem reiniciar nenhum dos dois. [Modo watch](../command.md#modo-watch) explica o que ele acompanha.

## Deploy

Rode `npx frisket build` antes de `python manage.py collectstatic`, para que a cópia que o Django coleta seja a atual. A cópia coletada em `STATIC_ROOT` começa com o comentário que o `frisket` escreve, então um glob de `content` que chega até ela a ignora em vez de manter as classes do último build.

## A seguir

[O comando](../command.md) lista cada opção e cada erro. [Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
