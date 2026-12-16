---
title: Frameworks CSS
description: Por que um framework CSS reduzido pode quebrar os componentes que os scripts dele controlam, e uma lista de keep testada para o Bootstrap e o Bulma.
group: Frameworks CSS
order: 10
source: d3ca1e73474668d4e09ac29c236ee4f521937aa8
---

# Frameworks CSS

Os componentes de um framework CSS se mexem. Um dropdown abre, um modal escurece a página atrás dele, um menu burger se desdobra, e cada uma dessas coisas é uma classe ou um atributo que um script adiciona enquanto a página roda. Os seus templates escrevem `class="dropdown-menu"`, nunca `class="dropdown-menu show"`, então o `frisket` lê os seus arquivos, não encontra nenhum `show` e descarta `.dropdown-menu.show { display: block }`. O build da página passa, o botão está lá, e o menu nunca abre.

O `keep` é a saída: ele nomeia o que tratar como encontrado mesmo que nenhum arquivo o mostre, como descreve [Configuração](../configuration.md#keep). A parte difícil é saber o que nomear, e é isso que estas páginas trazem: os nomes que os scripts de cada framework adicionam, lidos do próprio código-fonte do framework e testados num navegador numa página que abre cada componente, com um build feito com a lista e outro sem. Para um framework que estas páginas não cobrem, ou um componente que elas deixaram passar, [o servidor de desenvolvimento do Vite nomeia cada um](../vite.md#pegando-o-que-um-script-adiciona) na primeira vez que um script o adiciona.

| Framework | Os scripts dele                                              | Testado com     | Página                    |
| --------- | ------------------------------------------------------------ | --------------- | ------------------------- |
| Bootstrap | Os próprios, `bootstrap.bundle.js`                           | Bootstrap 5.3.9 | [Bootstrap](bootstrap.md) |
| Bulma     | Nenhum; os da documentação do Bulma, que o seu projeto copia | Bulma 1.0.4     | [Bulma](bulma.md)         |

Cada lista foi conferida com a versão que ela nomeia. Uma nova versão minor do framework pode adicionar um componente, ou uma classe de estado a um componente antigo: ao atualizar, abra cada componente uma vez e compare com a folha de estilos sem redução.

## Um script que o `frisket` lê

Um nome que um script adiciona só aparece num arquivo quando o `frisket` lê esse script. O seu próprio `app.js`, listado em `content`, mostra `"is-active"` em `classList.add("is-active")`, já que [uma string mostra todos os papéis](../finding-classes.md#cada-arquivo-pela-linguagem-dele), e as regras dele ficam sem nenhum `keep`. Um script que o `frisket` não lê não mostra nada: o bundle de um framework em `node_modules`, um script de um CDN, ou um fora do `content`. Cada página diz qual dos dois são os scripts do framework dela.

## A seguir

Abra a página do seu framework. Quando um componente ainda parecer errado, [Solução de problemas](../troubleshooting.md) volta da regra que falta até o nome a manter.
