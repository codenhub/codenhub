---
title: Runtimes
description: Qual implementação cada runtime recebe, a primeira chamada, a configuração e os limites de CPU dos Cloudflare Workers, navegadores, o event loop, a memória e as versões do Unicode.
source: 0739178787e4e280c263f256f96fc9f43f18b663
---

# Runtimes

Esta página cobre o que de fato roda quando você chama `hash` ou `verify` em cada runtime, e o que cada um pede de você. Em resumo: o import é o mesmo em todo lugar, os bytes são os mesmos em todo lugar, e as diferenças estão na configuração, na velocidade e em qual thread faz o trabalho.

## O que roda onde

O pacote tem três builds, e o seu runtime ou bundler escolhe um deles pelas export conditions do `package.json`. Você nunca os importa pelo caminho.

| Condition | Quem escolhe                                     | O que roda                                                                                                        |
| --------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `workerd` | Bundlers dos Cloudflare Workers, como o Wrangler | O núcleo em WebAssembly, importado como um módulo `argon2.wasm` separado.                                         |
| `node`    | Node.js, Bun, Deno                               | O Argon2id nativo do `node:crypto` quando o runtime tem um que funciona; caso contrário, o núcleo em WebAssembly. |
| default   | Navegadores e os bundlers deles, todo o resto    | O núcleo em WebAssembly, compilado a partir de bytes que o JavaScript carrega.                                    |

O núcleo em WebAssembly tem cerca de 26 KB, foi escrito para este pacote sem dependências e é testado contra os vetores da RFC 9106, os da implementação de referência e a saída do Node.js para entradas aleatórias. Todos os builds dão os mesmos bytes para a mesma senha, o mesmo salt e o mesmo custo, então não importa onde um hash foi gerado, com uma exceção rara para runtimes de idades muito diferentes, coberta em [Versões do Unicode](#versões-do-unicode).

A implementação é carregada na primeira chamada a `hash` ou `verify`, não quando o módulo é importado nem quando o hasher é criado, então essa primeira chamada é um pouco mais lenta que as outras: ela compila o núcleo em WebAssembly ou, no build `node` quando o `node:crypto` tem um `argon2`, roda em vez disso o teste de resposta conhecida descrito abaixo. No Bun e no Deno, que não têm nenhum, o build `node` compila o núcleo em WebAssembly sem esse teste. As chamadas seguintes reaproveitam o que ela preparou.

### Node.js

O Node.js 26 tem Argon2id no `node:crypto`, e o pacote o usa. Ele roda no thread pool do Node.js, então um login não bloqueia outras requisições enquanto o hash dele é calculado. No primeiro uso, o pacote confere a implementação do Node.js com uma resposta conhecida, um hash minúsculo que leva bem menos de um milissegundo, e volta para o núcleo em WebAssembly se a resposta estiver errada, o que nenhuma versão lançada do Node.js faz. Ter uma função chamada `argon2` é só uma promessa; uma resposta conhecida é um jeito barato de pegar uma promessa falsa, mas não prova que todas as outras respostas estejam certas.

### Bun e Deno

Bun e Deno respondem à condition `node`, então recebem o mesmo build que o Node.js, mas nenhum dos dois tem `argon2` no `node:crypto` no momento em que isto foi escrito: o Bun 1.3 e o Deno 2.9 não têm. O pacote detecta isso e usa o núcleo em WebAssembly. Se algum deles ganhar um Argon2id nativo, o pacote passa a usá-lo assim que ele passar no teste de resposta conhecida, sem nenhuma mudança do seu lado.

### Cloudflare Workers

Os Workers não compilam WebAssembly a partir de bytes em tempo de execução; eles só rodam módulos enviados junto com o Worker. Por isso o build `workerd` importa `argon2.wasm` como um módulo, e o seu bundler precisa enviá-lo como um. O Wrangler faz as duas coisas por padrão: ele resolve a condition `workerd`, e as regras padrão dele enviam qualquer arquivo `.wasm` importado como um módulo compilado. Um Worker não precisa de nenhuma configuração além de importar o pacote:

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

export default {
  async fetch(request: Request): Promise<Response> {
    const { password } = await request.json<{ password: string }>();
    const hashed = await passwords.hash(password);
    return Response.json({ ok: hashed.ok });
  },
};
```

Um bundler que ignora a condition `workerd` escolhe o build padrão no lugar dele, e a primeira chamada a `hash` ou `verify` rejeita com um `CompileError` dos Workers. Se você vir isso, configure o bundler para resolver a condition `workerd` e manter os imports de `.wasm` como módulos.

> **Tempo de CPU.** Em um Worker publicado, um hash leva de 50 a 75 ms de tempo de CPU na mediana e de 75 a 155 ms no percentil 95, dependendo da configuração, e a requisição mais lenta observada levou 211 ms, no custo padrão e em todos os outros custos que a OWASP recomenda, já que todos fazem mais ou menos o mesmo trabalho. O plano Free dos Workers permite 10 ms de tempo de CPU por requisição, então não se espera que hash de senha caiba nele, e o pacote não vai mais baixo. Use um plano pago, cujo limite padrão de 30 segundos por requisição deixa folga de sobra. Uma requisição acima do limite de CPU do plano falha com o erro 1102 da Cloudflare, e não com um resultado deste pacote.

A memória também conta. Um isolate de Worker tem 128 MB, WebAssembly incluído. A memória do núcleo cresce para caber o maior hash que ele já calculou e nunca diminui, e é compartilhada por todas as requisições que o isolate atende. Com o `maxMemory` padrão de 64 MiB, isso dá no máximo um pouco mais de 64 MiB para o núcleo, seja qual for o hash armazenado que chegar. Aumentar o `maxMemory` acima disso é possível, mas deixa menos espaço para o resto do seu Worker, e um limite perto de 128 MB deixa um único hash armazenado esgotar a memória do isolate.

### Navegadores

O build padrão compila o núcleo em WebAssembly a partir dos bytes que carrega, então funciona com qualquer bundler, ou sem nenhum, sem arquivo para copiar ou servir. Ele precisa de WebAssembly com SIMD, que o Chrome 91, o Firefox 89 e o Safari 16.4 e versões posteriores têm.

Uma página com Content Security Policy precisa permitir a compilação de WebAssembly com `'wasm-unsafe-eval'` em `script-src`. Sem isso, `hash` e `verify` rejeitam com o `CompileError` do navegador. Uma página mantém a política com que foi carregada, então a correção da política passa a valer quando a página é carregada de novo. O pacote não guarda a falha: a próxima chamada em uma página servida com a política corrigida compila o núcleo.

Gerar hash no navegador é incomum, já que o servidor precisa gerar o hash do que guarda de qualquer jeito; gerar o hash antes no cliente não substitui isso. Faz sentido em aplicações que rodam inteiramente no navegador, como uma aplicação offline que protege dados locais com uma senha.

## O event loop

Fora do Node.js, o núcleo em WebAssembly roda na thread que o chama. No custo padrão, um hash segura essa thread por cerca de um décimo de segundo, durante o qual nada mais roda nela:

- Em um servidor, Bun ou Deno, é um décimo de segundo em que as outras requisições no mesmo processo esperam. Rode mais processos, ou leve o custo em conta ao dimensioná-los.
- Em um Worker, cada requisição já tem o próprio tempo de CPU, então isso é só o custo de CPU visto acima.
- Em uma página de navegador, é um travamento visível, longo o bastante para alguém clicar no botão uma segunda vez. Chame o hasher a partir de um Web Worker em vez da página.

As chamadas nunca se sobrepõem dentro do núcleo: chamadas concorrentes rodam uma depois da outra, cada uma até o fim.

## O que o pacote não consegue apagar

O núcleo em WebAssembly zera a senha, cada bloco da memória de trabalho dele e a pilha que usou antes de cada chamada retornar, e o pacote zera as próprias cópias dos bytes da senha e da chave derivada. Ele não consegue fazer o mesmo com strings JavaScript: a senha que você passa é uma string, strings não podem ser sobrescritas, e o engine as libera quando quiser. O mesmo vale para o corpo da requisição de onde ela veio. Isso vale para toda biblioteca de senhas em JavaScript, e é por isso que a limpeza feita pelo pacote é de melhor esforço, não uma garantia. Se a exposição do conteúdo da memória faz parte do seu modelo de ameaças, mantenha o processo que lida com senhas pequeno e de vida curta.

## Versões do Unicode

As senhas são normalizadas para NFKC com o `String.prototype.normalize` do runtime, que segue a versão do Unicode com que o runtime foi compilado. Caracteres atribuídos em uma versão do Unicode mais nova do que a que o runtime conhece ficam como estão nesse runtime, e um runtime mais novo pode normalizá-los. Na prática, isso envolve caracteres adicionados recentemente ao Unicode que também têm um mapeamento de compatibilidade, quase nunca encontrados em senhas, e só quando dois runtimes de idades muito diferentes conferem o mesmo hash. Se um usuário relatar que uma senha funciona em um dos seus runtimes e não em outro, essa é uma causa a descartar, logo depois de conferir se os dois runtimes leem o mesmo banco de dados.

Este é o fim do caminho de leitura. A [referência da API](../reference/index.md) (em inglês) lista cada export com a sua assinatura, e [Problemas](errors.md) é a página para deixar aberta enquanto você escreve o tratamento de erros.
