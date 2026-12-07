<!-- source: de960a417b53232d73ecad196f272db10d318b17 -->

# @codenhub/skills

Uma coleção selecionada de skills para agentes e uma CLI que as instala nas pastas certas para suas ferramentas de agente. Escolha os fluxos de trabalho que você quer e instale-os em um projeto, no seu diretório pessoal ou nos dois.

## Instalação

Execute o instalador sem adicioná-lo a um projeto:

```sh
pnpm dlx @codenhub/skills@latest
```

Ou use npm:

```sh
npx @codenhub/skills@latest
```

No Claude, você pode instalar a coleção inteira como o plugin Coden Skills, sem Node.js. No Claude Code:

```sh
claude plugin marketplace add codenhub/codenhub
claude plugin install coden-skills@codenhub
```

No claude.ai, adicione o marketplace `codenhub/codenhub` pela sua página de plugins. A [introdução](docs/pt-BR/index.md#instalar-como-plugin-do-claude) cobre os dois casos.

## Uso

Execute o comando a partir do diretório do seu projeto. Em um terminal interativo, o assistente pergunta onde instalar, se você quer incluir todas as skills ou escolher algumas, quais harnesses de agente usar como destino e se deseja limpar as pastas de skills antes. A limpeza vem desativada por padrão.

Para repetir uma instalação sem perguntas, selecione as skills e os destinos explicitamente:

```sh
pnpm dlx @codenhub/skills@latest --local --skills=brainstorming,test-driven-development --harnesses="Claude Workspace,Codex Workspace"
```

Adicione `--link` para manter uma única cópia em `.agents/skills` e vincular a ela as pastas dos outros harnesses, para que todos leiam os mesmos arquivos. Para compartilhar uma seleção com uma equipe, fixe o pacote como dependência de desenvolvimento e execute o instalador a partir de um script; o [guia da CLI](docs/pt-BR/cli.md#configure-um-repositório-compartilhado) mostra como.

A coleção cobre planejamento e implementação (`brainstorming`, `test-driven-development`, `coding`, `ponytail`), revisão e entrega (`audit`, `babysit-pr`), trabalho criativo (`branding`, `design`, `logo-design`, `motion-graphics`, `naming`), além de orientação para agentes e escrita. Veja todas as skills e quando cada uma se aplica no [catálogo de skills](docs/pt-BR/skills.md).

## Documentação

- [Visão geral da documentação](docs/pt-BR/index.md): documentação completa do pacote.
- [Skills incluídas](docs/pt-BR/skills.md): escolha skills e entenda seu formato e versionamento.
- [Instalador CLI](docs/pt-BR/cli.md): opções, destinos e comportamento por harness.
- [Segurança e falhas](docs/pt-BR/security-and-failures.md): riscos da limpeza, instalações parciais e recuperação.
- [Changelog](docs/changelog/index.md): histórico de versões.

## Requisitos

- Node.js 26 ou mais recente.
- Permissão no sistema de arquivos para ler as skills de origem e modificar os destinos selecionados.
- Um terminal interativo (TTY) para o assistente; opções explícitas da CLI permitem automatizar a instalação.

## Observações

- Por padrão, o conteúdo é mesclado ao existente e os arquivos nos mesmos caminhos são sobrescritos; arquivos obsoletos só são removidos com `--cleanup`.
- `--cleanup` remove recursivamente todo o diretório de skills de cada harness selecionado antes da instalação.
- A instalação grava diretamente no disco, sem rollback. Faça backup das skills personalizadas antes de atualizar; veja o [comportamento em caso de falha](docs/pt-BR/security-and-failures.md).
- O pacote fornece um instalador CLI, sem imports de biblioteca para uso programático com suporte oficial.

## Licença

Licenciado sob [Apache-2.0](LICENSE). As skills incluídas contêm material adaptado de terceiros; veja [NOTICE](NOTICE) e a [origem das skills](docs/pt-BR/provenance.md).
