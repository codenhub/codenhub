---
title: Receitas
description: Exemplos completos para fetch e códigos de status HTTP, chamadas ao Supabase, os seus próprios códigos de erro, novas tentativas seguras, traduções, envio para um error tracker e testes.
source: 83216ecad08a4b0974d96bb5dbf4537ce63e8fe8
order: 7
---

# Receitas

Cada receita aqui resolve um problema do começo ao fim, usando as peças das páginas anteriores. São as perguntas que aparecem na primeira semana de uso do ErrorKit, geralmente nesta ordem. Copie as partes de que precisar; nenhuma depende de outra.

## Classificar respostas HTTP

O `fetch` só rejeita quando nenhuma resposta chegou. Uma resposta com status `404` ou `500` resolve normalmente: o servidor respondeu, e o `fetch` considera o trabalho dele feito. Então `createAppError(response)` não tem nada para reconhecer e devolve um erro `"unknown"`. Códigos de status precisam de um mapeamento próprio.

Passe o status como `code` e classifique-o contra o preset de HTTP. Mantenha esse preset fora do registro global: códigos de status são números curtos que poderiam colidir com os códigos de outros serviços, e só significam algo para respostas.

```ts
import { attemptAsync, err, type Result } from "@codenhub/error";
import { httpErrorRegistry } from "@codenhub/error/registries/http";

export async function getJson<T>(url: string): Promise<Result<T>> {
  const sent = await attemptAsync(() => fetch(url));

  if (!sent.ok) {
    return sent; // A requisição nunca terminou; o registro global a classificou.
  }

  const response = sent.value;

  if (!response.ok) {
    return err({ code: response.status }, { registry: httpErrorRegistry });
  }

  return attemptAsync(() => response.json() as Promise<T>);
}
```

Nenhuma resposta pode significar uma falha de rede, um bloqueio de CORS ou um abort, e em qualquer um desses casos a requisição pode ter chegado ao servidor mesmo assim. Toda resposta que chegou resolve, então conferir o status é com você.

O corpo fica de fora de propósito: ele iria parar em `originalError` e, de lá, no seu error tracker, então acrescente como `body` só quando for seguro logá-lo. Nunca passe o corpo como `cause`: o `createAppError` procura dentro de `cause`, e um `code` no corpo poderia vencer o status. Um status que o preset não mapeia, como `418`, resulta na mensagem de fallback. [Presets](presets.md#http) lista o que ele mapeia. Para dar um texto próprio a um status em um endpoint, como um `401` de um formulário de login, monte um registro a partir do preset e acrescente o seu: `createErrorRegistry([httpErrorRegistry])`, depois `.codes.add("401", …)`.

Quando o servidor é seu e manda `{ error: error.toJSON() }`, reconstrua o erro dele: `appErrorFromJSON(body.error)`. Quando o corpo inteiro é o erro serializado, passe `appErrorFromJSON(body)`. Veja [O AppError](app-error.md#mandando-um-erro-para-o-outro-lado).

Escolha um dos dois por endpoint, não os dois. O `appErrorFromJSON` não tem como te dizer se reconheceu o formato: um valor que ele não reconhece é classificado como entrada crua e vai parar em `originalError` do jeito que está, que é justamente o que a chamada só com o status, acima, mantém longe do seu tracker. Use `appErrorFromJSON` em endpoints que sempre mandam um erro serializado, e o status em todo o resto.

## Lidar com chamadas ao Supabase

O cliente do Supabase devolve as falhas em vez de lançá-las, como `{ data, error }`. Passe o `error` para `err` e o preset do Supabase faz o resto:

```ts
import { err, ok, type Result } from "@codenhub/error";

export async function signIn(email: string, password: string): Promise<Result<Session>> {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  return error ? err(error) : ok(data.session);
}
```

Isso supõe que o preset do Supabase está no merge do registro global, como em [Primeiros passos](getting-started.md). O `code` do resultado diz qual foi a falha quando você precisa agir sobre ela:

```ts
const result = await signIn(email, password);

if (!result.ok && result.error.code === "email_not_confirmed") {
  redirectTo("/confirm-email");
}
```

Erros de banco funcionam do mesmo jeito: `supabase.from("projects").insert(row)` devolve um `error` cujo `code` é um código do PostgreSQL, como `"23505"`.

## Lançar os seus próprios erros

Um erro que você lança com um código é tão bom quanto o registro dele. `err({ code: "project.name_mising" })`, com um erro de digitação ou com um mapeamento que ninguém adicionou, é um erro `"unknown"` cujo `code` é `null`, e uma checagem `error.code === "project.name_missing"` nunca dispara. Nada te avisa, e um erro de digitação de uma letra passa batido pelo code review.

Defina os seus códigos e o feedback deles num só lugar com `defineErrors`, e lance e confira os erros pelo que ele devolve. Um código que a definição não tem é um erro de tipo:

```ts
// src/project-errors.ts
import { defineErrors } from "@codenhub/error";

export const projectErrors = defineErrors({
  "project.name_missing": { messageKey: "error.project.nameMissing", message: "Dê um nome ao projeto e salve de novo.", source: "my-app.projects" },
  "project.not_found": { messageKey: "error.project.notFound", message: "Não encontramos esse projeto.", source: "my-app.projects" },
  "project.save_failed": { messageKey: "error.project.saveFailed", message: "Não conseguimos salvar o projeto. As suas alterações continuam aqui, então tente salvar de novo.", source: "my-app.projects" },
});
```

```ts
const failed = projectErrors.err("project.name_missing", { details: { field: "name" } }); // um Result com falha
const error = projectErrors.create("project.not_found"); // um AppError

if (projectErrors.is(error, "project.not_found")) {
  // Aqui, error.code tem o tipo "project.not_found".
}
```

`create` e `err` tiram as palavras do erro da própria definição, então ele mantém o código e as palavras mesmo onde o registro global nunca foi configurado, como num teste unitário ou num módulo que roda antes da sua configuração. Para quem chama sem que os tipos alcancem, como JavaScript sem tipos, eles lançam `TypeError` para um código que a definição não tem.

Faça o merge da definição na função `setUpErrors` de [Primeiros passos](getting-started.md#2-crie-um-módulo-que-configura-os-erros), com `registry.merge(projectErrors.registry)`. Os erros que você lança não precisam disso, mas um `{ code: "project.not_found" }` cru vindo de outro lugar, como o corpo de uma resposta do servidor, ganha as mesmas palavras por ele.

`is` confere o código, não quem lançou o erro, então um erro com o mesmo código classificado pelo registro global também conta. Um `error.code === "project.not_fund"` solto continua compilando, então compare por `is`.

Quando o seu erro representa uma falha que você capturou, passe essa falha como `cause`, para que os seus logs e o seu error tracker continuem vendo a verdadeira:

```ts
try {
  await db.insert(project);
} catch (caught) {
  return projectErrors.err("project.save_failed", { cause: caught });
}
```

O erro capturado vira o `cause` e o `originalError` do seu, e nunca decide o código nem as palavras dele: uma camada que classifica o seu erro de novo com o próprio registro, como `attemptAsync(run, { registry })`, lê `project.save_failed`, não o `23505` do banco de dados. Sem um `cause`, o `originalError` é um objeto simples `{ code }`, sem stack.

## Tentar de novo com segurança

`isRetryable` diz que uma chamada que falhou pode ser repetida sem o risco de rodar duas vezes. Use-a para tentar de novo só em volta da chamada que falhou, não em volta de uma operação maior que a contém:

```ts
import { attemptAsync, type Result } from "@codenhub/error";

export async function withRetry<T>(call: () => Promise<T>, attempts = 3): Promise<Result<T>> {
  for (let attempt = 1; ; attempt += 1) {
    const result = await attemptAsync(call);

    if (result.ok || !result.error.isRetryable || attempt >= attempts) {
      return result;
    }

    await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
  }
}

const users = await withRetry(() => db.query("select * from users"));
```

Embrulhe a consulta única ao banco ou o `fetch` único, não uma função `publish()` que faz upload de um arquivo e depois salva um registro. Se o salvamento falhar com um `ECONNREFUSED` retryable, repetir `publish()` faz o upload do arquivo uma segunda vez. [O AppError](app-error.md#isretryable) explica por que a flag é tão rígida.

O loop espera 500 ms e depois 1 s entre as tentativas. Acrescente jitter se muitos clientes puderem falhar no mesmo instante, para que eles não voltem todos no mesmo instante também.

## Traduzir mensagens

Todo mapeamento de preset, e qualquer mapeamento que você registre com um, traz um `messageKey`. Procure a chave no seu catálogo e use a mensagem em inglês como fallback quando o catálogo não tiver a entrada:

```ts
import type { AppError } from "@codenhub/error";

export function errorText(error: AppError, translate: (key: string) => string | undefined): string {
  return (error.messageKey === null ? undefined : translate(error.messageKey)) ?? error.message;
}
```

As chaves são estáveis entre versões, e cada uma mantém o significado mesmo quando o texto em inglês muda. [Presets](presets.md) lista todas as chaves nativas. Para montar um catálogo em código, leia-as dos mapeamentos crus:

```ts
import { browserErrorNames, browserErrorPatterns } from "@codenhub/error/registries/browser";

const browserKeys = new Set([...Object.values(browserErrorNames).map((feedback) => feedback.messageKey), ...browserErrorPatterns.map(([, feedback]) => feedback.messageKey)]);
```

Um erro `"unknown"` não tem chave: nada correspondeu, então nada deu nome a ele. Traduza esse erro pela mensagem que você passa, para que a falha mais comum não seja justamente a que fica em inglês:

```ts
import { createAppError, DEFAULT_APP_ERROR_MESSAGE } from "@codenhub/error";

const error = createAppError(caught, { fallbackMessage: translate("error.unexpected") || DEFAULT_APP_ERROR_MESSAGE });
```

Isso cobre só os erros `"unknown"`. Um mapeamento que você registrou sem `messageKey` já tem mensagem, então o `fallbackMessage` o deixa em inglês. Dê uma chave a cada mapeamento que você registrar. Além disso, o fallback só dá texto a um erro `"unknown"` que nenhuma camada ainda redigiu, então toda camada que passa um `fallbackMessage` deveria passar um traduzido.

O ErrorKit não vem com traduções. As chaves são o contrato; as palavras são suas.

## Reportar para um error tracker

Reporte o que ninguém descreveu ainda, mais as falhas que você já descreveu mas que continuam sendo bugs:

```ts
import type { AppError } from "@codenhub/error";

// Falhas que só um desenvolvedor consegue resolver. As chaves nomeiam o preset, então o "500" de outro serviço não conta.
const BUG_KEYS = new Set(["error.supabase.database.undefinedTable", "error.supabase.database.undefinedColumn", "error.supabase.auth.unexpectedFailure", "error.browser.invalidState", "error.http.serverError"]);

export function shouldReport(error: AppError): boolean {
  return error.type === "unknown" || (error.messageKey !== null && BUG_KEYS.has(error.messageKey));
}

if (shouldReport(error)) {
  errorTracker.captureException(error.originalError, { tags: { source: error.source ?? "none" } });
}
```

Reporte o `originalError`, não o `AppError`: o original carrega a mensagem e a stack de verdade. A maioria dos trackers também segue o `cause` de um erro, e o `cause` de um `AppError` é esse mesmo valor original, então reportar o próprio `AppError` também funciona. As exceções são a [receita de HTTP](#classificar-respostas-http) e um erro que [você mesmo lançou](#lançar-os-seus-próprios-erros) sem um `cause`: o `originalError` deles é um objeto simples `{ code }`, sem stack.

Não reporte só por `type === "heuristic"`. Uma correspondência heurística geralmente é uma falha de rede do lado de quem está usando, e nenhum deploy seu vai consertar o 4G de quem acabou de entrar no túnel do metrô.

## Ignorar requisições canceladas

Cancelar uma requisição com um `AbortController` faz ela falhar com um `AbortError`, que o preset de navegador transforma em "The request was cancelled before it finished." (a requisição foi cancelada antes de terminar). Quando foi o seu próprio código que cancelou, como faz o cleanup de um effect ou uma busca mais nova substituindo uma mais antiga, ninguém deveria ver isso:

```ts
const result = await attemptAsync(() => fetch(url, { signal }));

if (!result.ok && signal.aborted) {
  return; // Fomos nós que cancelamos.
}
```

Aqui o `signal` precisa vir de um `AbortController` que este código controla. Aí checar `signal.aborted` funciona com ou sem o preset de navegador, e não esconde um abort que veio de outro lugar.

## Configurar erros nos testes

O registro global é compartilhado por todos os testes do mesmo arquivo. Substitua-o em um hook de setup para que cada teste comece com os mesmos mapeamentos, e depois rode a sua configuração de novo no registro novo:

```ts
import { createErrorRegistry, setErrorRegistry } from "@codenhub/error";
import { beforeEach } from "vitest";

import { setUpErrors } from "../src/errors";

beforeEach(() => {
  setErrorRegistry(createErrorRegistry());
  setUpErrors();
});
```

A segunda linha é a que todo mundo esquece. Um registro novo começa vazio, então sem ela todo código que a sua aplicação registra vira `"unknown"`, e testes que passam no navegador falham no test runner sem nenhum motivo aparente. Se a sua `setUpErrors` recebe um preset de runtime, passe o do lugar onde os seus testes rodam.

Faça as asserções sobre `code`, `messageKey` ou `type`, e não sobre `message`. Mensagens são escritas para pessoas e acabam sendo reescritas; códigos e chaves são a parte estável. Um teste que quebra porque alguém corrigiu uma vírgula é um teste que o time aprende a ignorar.

Para pegar uma definição que a sua configuração esquece de juntar, confira os códigos dela contra o registro que a sua configuração monta. Com o hook acima no lugar, os códigos de [Lançar os seus próprios erros](#lançar-os-seus-próprios-erros) estão no próprio registro da definição:

```ts
import { getErrorRegistry } from "@codenhub/error";
import { expect, it } from "vitest";

import { projectErrors } from "../src/project-errors";

it.each(projectErrors.registry.codes.values().map(([code]) => code))("registers %s", (code) => {
  expect(getErrorRegistry().codes.get(code)).toBeDefined();
});
```

Os erros que você lança por `projectErrors` mantêm o código sem o merge, então este teste protege só os códigos que chegam de outro lugar, como uma resposta do servidor.

## Próximos passos

As receitas cobrem os caminhos comuns. [Ressalvas e limitações](caveats.md) cobre os incomuns: cada surpresa que o pacote pode causar, por que funciona assim e o que fazer em vez disso. Leia uma vez agora, e ela vai te poupar uma sessão de depuração mais tarde.
