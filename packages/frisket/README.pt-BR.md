<!-- source: a8d57e3cf2397b74f8772bb18df998f5abd0adce -->

# frisket

Um redutor de CSS que não quebra as suas páginas. Dê a ele qualquer folha de estilos, a do Bootstrap, a do Bulma ou a sua, e o `frisket` lê os arquivos do seu projeto, encontra as classes, os elementos, os ids e os atributos que eles usam e descarta cada regra que precise de algum que eles não usam. Ele lê cada arquivo pela linguagem dele e avalia nomes escapados como `.md\:grid`, regras aninhadas, `:has()` e seletores que nunca podem casar, e mantém uma regra sempre que não consegue decidir. Ele roda como comando (`frisket build`), como plugin de Vite (`frisket/vite`) ou como plugin de PostCSS (`frisket/postcss`), e o `frisket/browser` faz a mesma redução a partir de texto, numa página web.

Um pacote também pode se conectar como um _source_ que escreve o CSS dele sob demanda, só para as classes que um projeto nomeia, como fazem `@codenhub/styles` e `@codenhub/icons`. [Comparado ao PurgeCSS](docs/pt-BR/comparison.md) mostra o que cada ferramenta mantém e descarta nas mesmas folhas de estilos, e [Ferramentas de build](docs/pt-BR/build-tools/index.md) traz a configuração para cada ferramenta de build comum.

O nome vem da frasqueta (_frisket_, em inglês) de uma prensa tipográfica, a folha recortada só onde a página deve ser impressa: a tinta chega só a essas partes, e só o CSS que as suas classes usam chega à sua folha de estilos. Mesma ideia, com bem mais parsing.

> [!WARNING] Este pacote é experimental. Só o plugin de Vite roda num projeto em produção: os sites deste repositório fazem build com ele, reduzindo os sources de `@codenhub/styles` e `@codenhub/icons` e lendo arquivos extras por meio de `content`. O comando, o plugin de PostCSS e o plugin de Vite reduzindo uma folha de estilos listada com `css(file)` foram testados à mão, num projeto novo para cada [página de ferramenta de build](docs/pt-BR/build-tools/index.md), com a versão que a página indica. Nenhum projeto em produção usa `build()`, `frisket/browser`, `frisket check`, `@compose` ou as opções que os sites nunca definem, `keep`, `languages`, `dropUnreferenced`, `report`, `pages`, e entradas com `!` em `content`: os testes os cobrem, e as páginas registram um teste à mão apenas do `keep`, [na comparação](docs/pt-BR/comparison.md), e do `report`, com webpack. Uma versão minor ainda pode mudar como todos eles são configurados e como entregam CSS. O `frisket/source`, a interface e os helpers com que o source de um pacote escreve as regras dele, continua experimental também depois da 1.0.

## Instalação

```sh
pnpm add -D frisket lightningcss
npm install -D frisket lightningcss
```

Instale-o no projeto que faz o build, ao lado dos pacotes que ele lista como sources. O `lightningcss` é opcional: o comando minifica com ele a folha de estilos que escreve, enquanto o plugin de Vite deixa a minificação para o Vite, e o plugin de PostCSS para o que rodar depois dele, como o `cssnano` ou um bundler.

## Uso

Nomeie uma folha de estilos, os arquivos que a usam e onde escrever a cópia reduzida:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -c "templates/**/*.html" -o static/app.css
```

```text
/home/me/site/static/app.css 14766 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 14751 of 228949 bytes, 93% trimmed
```

`static/app.css` guarda as regras cujas classes, elementos, ids e atributos os templates mostram; vincule-o a partir do seu layout no lugar do original. Sem o `-c`, ele lê todos os arquivos do projeto, menos o que o `.gitignore` exclui e o `node_modules`. Para rodá-lo sem opções, e parar de digitá-las de novo, liste-as em `frisket.config.mjs` na raiz do projeto e depois rode `npx frisket build`:

```js
// frisket.config.mjs
export default {
  sources: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  content: ["templates/**/*.html"],
  output: "static/app.css",
};
```

Os scripts do Bootstrap e do Bulma adicionam classes que nenhum template nomeia, e [Frameworks CSS](docs/pt-BR/frameworks/index.md) as lista para o `keep`. Com um bundler, passe a mesma configuração ao `frisket/vite` ou ao `frisket/postcss`, que leem todos os arquivos do projeto e substituem o import da folha de estilos pela cópia reduzida dela.

O comando se recusa a sobrescrever um arquivo que ele não escreveu, e todas as rotas falham numa entrada de `content` que não corresponde a nenhum arquivo, em vez de entregar uma folha de estilos sem as classes dela.

## Documentação

- [Visão geral da documentação](docs/pt-BR/index.md): o que o `frisket` faz e a ordem de leitura.
- [Configuração](docs/pt-BR/configuration.md): o arquivo de configuração, `sources`, `content`, `keep` e `css(file)`.
- [Encontrando classes](docs/pt-BR/finding-classes.md): como cada arquivo é lido pela linguagem dele e quais arquivos cada rota lê.
- [O comando](docs/pt-BR/command.md): o `frisket build`, as opções e os erros dele, com o `build()` a partir de código e o `frisket/browser` numa página web.
- [Plugin de Vite](docs/pt-BR/vite.md) e [plugin de PostCSS](docs/postcss.md) (em inglês): configuração, regras de import e atualização ao vivo.
- [Ferramentas de build](docs/pt-BR/build-tools/index.md): a configuração para Astro, SvelteKit, Nuxt, React Router, Qwik City, Next.js, webpack, Rspack, Rsbuild, Parcel, Angular, `postcss-cli`, Django e Eleventy.
- [Frameworks CSS](docs/pt-BR/frameworks/index.md): a lista de `keep` para o Bootstrap e o Bulma, cujos scripts adicionam classes que nenhum template nomeia.
- [Comparado ao PurgeCSS](docs/pt-BR/comparison.md): o que cada um mantém e descarta nas mesmas folhas de estilos, quanto tempo cada um leva e onde o PurgeCSS é a melhor escolha.
- [Compondo classes](docs/composing.md) (em inglês): `@compose`, para uma classe sua montada a partir das classes dos seus sources.
- [Escrevendo um source](docs/pt-BR/writing-a-source.md): a interface `Source` e os helpers, para autores de pacotes.
- [Solução de problemas](docs/pt-BR/troubleshooting.md): uma regra que falta, uma regra que deveria ter sumido e cada mensagem de erro.
- [Referência da API](docs/reference/index.md) (em inglês): cada export de `frisket`, `frisket/source`, `frisket/vite`, `frisket/postcss` e `frisket/browser`.
- [Changelog](docs/changelog/index.md) (em inglês): o que mudou em cada versão.

## Requisitos

| Requisito               | Detalhes                                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js                 | 24 ou mais recente, para o comando e os dois plugins.                                                                                                 |
| Check                   | `htmlparser2` ^12.0.0 e `css-select` ^7.0.0, peers opcionais só para o `frisket check`.                                                               |
| Vite                    | `vite` >= 5.0.0, um peer opcional, só para o `frisket/vite`.                                                                                          |
| PostCSS                 | `postcss` >= 8.1.0, um peer opcional, só para o `frisket/postcss`, que vem antes do `postcss-import`.                                                 |
| Minificador             | `lightningcss` >= 1.0.0, um peer opcional, só para o comando minificar a saída dele.                                                                  |
| Arquivo de configuração | Um módulo ES: `frisket.config.mjs`, `frisket.config.js` onde o `package.json` define `"type": "module"`, `frisket.config.ts` ou `frisket.config.mts`. |

## Observações

- Classes, elementos, ids e atributos são encontrados lendo cada arquivo pela linguagem dele, nunca executando-o. Um nome de classe montado em tempo de execução, como `"btn-" + kind`, nunca é encontrado; escreva o nome inteiro em algum lugar que os arquivos do projeto guardem, ou nomeie-o no `keep`. O build avisa quando um código assim fez uma folha de estilos perder regras, e dá a entrada de `keep`.
- Uma folha de estilos passada para `css(file)` é reduzida, nunca ampliada: ela não escreve nenhuma variante que a folha de estilos já não compile, e avalia uma regra aninhada com o seletor da regra-mãe, como o navegador a lê.
- O `frisket` não encontra sources sozinho. Instalar um pacote não faz nada até a configuração listar o source dele.

## Licença

Este pacote é licenciado sob a licença [Apache-2.0](LICENSE).
