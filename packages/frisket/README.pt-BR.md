<!-- source: 11bd8e07e0cb440e8aea40b8045b7ae52c549052 -->

# frisket

Um redutor de CSS para um site que entrega uma folha de estilos que ele não escreveu, como a do Bootstrap ou a do Bulma, ou cuja própria folha de estilos cresceu demais. Ele lê os arquivos do seu projeto do jeito que cada linguagem os escreve e descarta cada regra que precise de uma classe, um elemento, um id ou um atributo que nenhum deles usa, mantendo qualquer regra da qual não tenha certeza.

Em [vinte e cinco projetos pequenos](docs/comparison.md#what-each-breaks), cada um escrito do jeito que uma stack escreve classes, o `frisket` 0.8.1 mantém todos os 399 seletores de que as páginas precisam. O PurgeCSS 9.1.0 perde 86, entre eles as classes de transição do Vue e do Nuxt, as do React Transition Group, a classe que um router põe no link atual e a que um framework põe nos erros de um formulário, o `<tbody>` que um navegador adiciona a uma tabela, a marcação que um script ou um renderizador de Markdown constrói e as regras de elemento escritas para o que `<Link>`, o `{{ form }}` do Django e outros componentes e templates renderizam. Ele roda como comando (`frisket build`), que também pode empacotar os imports e os recursos de uma folha de estilos, como plugin de Vite (`frisket/vite`), como plugin de PostCSS (`frisket/postcss`) e a partir de código (`build()` e `frisket/browser`). Um pacote pode dar a ele um _preset_, a partir do qual ele gera só as classes que um projeto nomeia. O `frisket why` explica cada regra que ele manteve ou descartou, e o `frisket check` testa uma redução contra as páginas que o seu site gerou.

O nome vem da frasqueta (_frisket_, em inglês) de uma prensa tipográfica, a folha recortada só onde a página deve ser impressa: a tinta chega só a essas partes, e só o CSS que as suas classes usam chega à sua folha de estilos. Mesma ideia, com bem mais parsing.

> [!WARNING]
>
> O `frisket` é experimental: está abaixo da 1.0, e os únicos projetos em produção com ele são os sites deste repositório. Uma versão minor ainda pode mudar as opções e os valores padrão dele, as mensagens que ele imprime e o CSS que ele escreve, e o `frisket/preset`, sobre o qual os presets são construídos, continua experimental também depois da 1.0.

## Instalação

```sh
pnpm add -D frisket lightningcss
npm install -D frisket lightningcss
```

Instale-o no projeto que faz o build, ao lado dos pacotes cujos presets ele lista. O `lightningcss` é opcional: o comando minifica com ele a folha de estilos que escreve, enquanto o plugin de Vite deixa a minificação para o Vite, e o plugin de PostCSS para o que rodar depois dele, como o `cssnano` ou um bundler.

## Uso

Nomeie uma folha de estilos e onde escrever a cópia reduzida. Para a página de uma loja com uma barra de navegação, um menu suspenso e um card, usando o Bootstrap 5.3.9:

```sh
npx frisket build node_modules/bootstrap/dist/css/bootstrap.css -o static/app.css
```

```text
/home/me/shop/static/app.css 10095 bytes
node_modules/bootstrap/dist/css/bootstrap.css: kept 12245 of 280620 bytes, 95% trimmed
```

Ele lê todos os arquivos do projeto, menos as folhas de estilos, os arquivos binários, a própria saída, o que o `.gitignore` exclui e o `node_modules`. `static/app.css` guarda as regras cujas classes, elementos, ids e atributos esses arquivos mostram; vincule-o a partir do seu layout no lugar do original. O script do Bootstrap adiciona `.show` a um menu suspenso aberto, que nenhum arquivo nomeia, então nomeie-a no `keep`. Para rodá-lo sem opções, liste-as em `frisket.config.mjs` na raiz do projeto e depois rode `npx frisket build`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./node_modules/bootstrap/dist/css/bootstrap.css"],
  output: "static/app.css",
  keep: [".show"],
};
```

[Frameworks CSS](docs/frameworks/index.md) lista cada classe que os scripts do Bootstrap e do Bulma adicionam. Com um bundler, passe a mesma configuração ao `frisket/vite` ou ao `frisket/postcss`, que substituem o import da folha de estilos pela cópia reduzida dela.

O comando se recusa a sobrescrever um arquivo que ele não escreveu, e todas as rotas falham numa entrada de `content` que não corresponde a nenhum arquivo, em vez de entregar uma folha de estilos sem as classes dela.

## Documentação

A documentação deste pacote está em inglês.

- [Visão geral da documentação](docs/index.md): o que o `frisket` faz, as evidências e a ordem de leitura.
- [Primeiros passos](docs/getting-started.md): uma loja, reduzida com o comando, com o Vite e com o PostCSS.
- [Como o frisket decide](docs/finding-classes.md): o que ele lê em cada linguagem, quando uma regra fica, `keep` e `dropUnreferenced`.
- [Configuração](docs/configuration.md): cada chave, o valor padrão dela e as rotas que a leem.
- [O comando](docs/command.md): `frisket build`, as opções e os erros dele.
- [Why e check](docs/why-and-check.md): por que uma regra ficou ou saiu, e uma redução testada contra as páginas geradas.
- [Plugin de Vite](docs/vite.md) e [plugin de PostCSS](docs/postcss.md): configuração, regras de import e atualização ao vivo.
- [`build()` e `frisket/browser`](docs/api.md): o mesmo build a partir de um script ou numa página web.
- [Ferramentas de build](docs/build-tools/index.md): a configuração para Astro, SvelteKit, Nuxt, React Router, Qwik City, Next.js, webpack, Rspack, Rsbuild, Parcel, Angular, `postcss-cli`, Django, Eleventy e WordPress.
- [Frameworks CSS](docs/frameworks/index.md): a lista de `keep` para o Bootstrap e o Bulma, cujos scripts adicionam classes que nenhum template nomeia.
- [Comparado ao PurgeCSS](docs/comparison.md): o que cada um mantém e descarta nas mesmas folhas de estilos, quanto tempo cada um leva e onde o PurgeCSS é a melhor escolha.
- [Migrando do PurgeCSS](docs/moving-from-purgecss.md): o que cada opção do PurgeCSS vira e o que não tem equivalente.
- [Compondo classes](docs/composing.md): `@compose`, para uma classe sua construída a partir das classes que os seus presets e as suas folhas de estilos escrevem.
- [Escrevendo um preset](docs/writing-a-preset.md): o tipo `Preset` e os helpers, para autores de pacotes.
- [Solução de problemas](docs/troubleshooting.md): uma regra que falta, uma regra que deveria ter saído e cada mensagem de erro.
- [Atualizando a partir da 0.7](docs/upgrading.md): cada mudança que pode quebrar um projeto da 0.7.
- [Referência da API](docs/reference/index.md): cada export de `frisket`, `frisket/preset`, `frisket/vite`, `frisket/postcss` e `frisket/browser`.
- [Changelog](docs/changelog/index.md): o que mudou em cada versão.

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
- Uma folha de estilos de `stylesheets` é reduzida, nunca ampliada: ela não escreve nenhuma variante que a folha de estilos já não compile, e avalia uma regra aninhada com o seletor da regra-mãe, como o navegador a lê.
- O `frisket` não encontra presets sozinho. Instalar um pacote não faz nada até a configuração listar o preset dele em `presets`.

## Licença

Este pacote é licenciado sob a licença [Apache-2.0](LICENSE).
