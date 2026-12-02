---
title: Problemas
description: O resultado com falha, cada código de problema com a sua mensagem e os seus params, os tipos exportados e quais erros lançam um TypeError em vez disso.
source: 70e6aca0bbd724984b29e72a92c89f41357bdd52
---

# Problemas

Esta página lista todas as formas como uma chamada pode falhar, para você decidir o que fazer com cada uma; deixe-a aberta enquanto escreve os `else`. Falhas causadas pela entrada, uma senha ou um hash armazenado, voltam como um resultado com falha. Erros no seu próprio código, como uma opção inválida, lançam um `TypeError`.

## O resultado com falha

```ts
{
  ok: false,
  error: {
    issues: [{ code: "hash_over_limit", message: "The stored hash's memory is above the limit of 65536.", params: { check: "memory", maximum: 65536 } }],
  },
}
```

`issues` nunca está vazio, então `issues[0]` é sempre um problema, e o tipo dele diz isso. Hoje ele contém exatamente um: as verificações rodam em ordem e param na primeira que falha. Cada problema tem:

- `code`: uma string estável para decidir o que fazer. Um código novo pode ser adicionado em uma versão minor, então dê um caso padrão (`default`) a um `switch` sobre ele.
- `message`: uma frase em inglês para logs. Ela pode ser reescrita em qualquer versão; nunca faça parse dela.
- `params`: os detalhes do código, listados abaixo. Todo valor de `params` vem do vocabulário ou dos limites do próprio pacote, nunca da entrada.

O resultado, o `error` e cada problema são congelados. Nenhum problema jamais contém a senha, o salt ou a chave, então é seguro registrar um resultado com falha em log ou mandá-lo para uma ferramenta de monitoramento de erros.

## Códigos

### `password_too_long`

Vem do `hash`. A senha tem mais de `limits.maxPasswordBytes` bytes UTF-8 depois da normalização.

- `params`: `{ maximum }`, o limite.
- Como tratar: diga ao usuário que a senha é longa demais. O `verify` nunca o devolve; para uma senha assim, ele responde `isMatch: false`.

### `malformed_hash`

Vem do `verify`. O valor armazenado não é uma string PHC Argon2id bem formada. `params.check` informa a primeira verificação que falhou:

| `check`      | O que estava errado                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`       | Não é uma string, como um `null` vindo de uma coluna vazia.                                                                                                                                     |
| `length`     | Tem mais de 256 caracteres.                                                                                                                                                                     |
| `format`     | Não tem os cinco campos separados por `$`, como uma string vazia, um hash cortado ou um com um campo a mais.                                                                                    |
| `algorithm`  | O campo do algoritmo não é um nome de algoritmo PHC, que tem de 1 a 32 letras minúsculas, dígitos e hifens. `Argon2id!` é um exemplo.                                                           |
| `version`    | A string termina depois do algoritmo, ou o campo da versão não é `v=` seguido de um número sem zeros à esquerda, como `version=19`.                                                             |
| `parameters` | O custo não é exatamente `m=<n>,t=<n>,p=<n>`, nessa ordem, com números inteiros e sem zeros à esquerda, ou um número está fora do intervalo da RFC 9106, como `t=0` ou menos de 8 KiB por lane. |
| `salt`       | O salt não está em base64 canônico sem padding, ou tem menos de 8 bytes.                                                                                                                        |
| `hash`       | A chave não está em base64 canônico sem padding, ou está vazia.                                                                                                                                 |

Canônico quer dizer base64 padrão (`+` e `/`, não os `-` e `_` da variante segura para URL), sem padding `=`, sem espaços em branco e sem bits sobrando no último caractere. A implementação de referência, e este pacote em todos os runtimes, escrevem exatamente isso.

- `params`: `{ check }`.
- Como tratar: a linha está corrompida ou foi escrita por outra coisa. Registre o problema em log, já que ele não contém nada da entrada, e mande o usuário para uma redefinição de senha.

### `unsupported_hash`

Vem do `verify`. O valor armazenado é uma string PHC bem formada, mas não uma que este pacote confere. `params.check` diz por quê:

| `check`     | O que é                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `algorithm` | Outro algoritmo, como bcrypt (`$2b$`), scrypt, PBKDF2, Argon2i ou Argon2d.                                         |
| `version`   | Uma versão do Argon2id diferente de 19, como `v=16`, ou um hash sem o campo da versão, o que quer dizer versão 16. |
| `hash`      | Uma chave Argon2id com menos de 16 bytes.                                                                          |

- `params`: `{ check }`.
- Como tratar: são hashes de outro sistema. Se você está migrando, confira-os com a biblioteca que os escreveu e, nesse mesmo login, gere o hash da senha com este pacote.

### `hash_over_limit`

Vem do `verify`. O hash armazenado está bem formado, mas uma das configurações dele está acima de um [limite](limits.md), então conferi-lo poderia custar mais do que você permite.

| `check`       | Limite                  |
| ------------- | ----------------------- |
| `memory`      | `limits.maxMemory`      |
| `passes`      | `limits.maxPasses`      |
| `parallelism` | `limits.maxParallelism` |
| `salt`        | 64 bytes, fixo          |
| `hash`        | 64 bytes, fixo          |

- `params`: `{ check, maximum }`.
- Como tratar: se outro hasher seu o escreveu com um custo mais alto, aumente os limites deste hasher para acompanhar. Caso contrário, trate-o como `malformed_hash`: a linha foi adulterada.

## Tipos para o seu código

Todo tipo que o pacote usa é exportado pelo nome, para anotar o código que você escreve em volta do hasher:

| Tipo                    | O que é                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `PasswordHasher`        | O que `createPasswordHasher` devolve: `hash` e `verify`.                           |
| `PasswordHasherOptions` | As opções dele: `memory`, `passes`, `parallelism` e `limits`.                      |
| `PasswordLimits`        | O objeto `limits`: `maxMemory`, `maxPasses`, `maxParallelism`, `maxPasswordBytes`. |
| `PasswordCheck`         | O que um `verify` bem-sucedido contém: `{ isMatch, needsRehash }`.                 |
| `CryptoResult<T>`       | `CryptoOk<T>` ou `CryptoErr`, como `hash` e `verify` devolvem.                     |
| `CryptoOk<T>`           | `{ ok: true, value: T }`.                                                          |
| `CryptoErr`             | `{ ok: false, error: CryptoFailure }`.                                             |
| `CryptoFailure`         | `{ issues }`, uma lista com pelo menos um `CryptoIssue`.                           |
| `CryptoIssue`           | Um problema: `code`, `message` e `params` quando o código tem detalhes.            |
| `CryptoIssueCode`       | A união dos quatro códigos acima.                                                  |

Por exemplo, uma função que escolhe o status HTTP com que a sua API responde a um login que falhou:

```ts
import type { CryptoIssueCode } from "@codenhub/crypto";

function statusFor(code: CryptoIssueCode): number {
  switch (code) {
    case "password_too_long":
      return 400;
    case "malformed_hash":
    case "unsupported_hash":
    case "hash_over_limit":
      return 500;
    default:
      return 500; // um código adicionado em uma versão minor futura
  }
}
```

Tudo além de `createPasswordHasher` é tipo, então `import type` mantém o import fora do seu bundle.

## O que lança exceção

Um `TypeError` quer dizer que o código que chama está errado, então ele é lançado o mais cedo possível.

`createPasswordHasher` lança quando:

- uma opção é desconhecida, como `memoryKib`, ou `options` ou `options.limits` não é um objeto;
- uma opção ou um limite não é um número inteiro a partir de 1, ou está acima do máximo da RFC 9106;
- `memory` e `passes` não atendem a nenhuma das configurações da OWASP ([Hash de senhas](hashing.md#o-piso-da-owasp));
- `memory` está abaixo de 8 KiB por lane;
- `memory`, `passes` ou `parallelism` está acima do seu limite.

`hash` e `verify` lançam quando a senha não é uma string.

Nada lança exceção por causa do que um hash armazenado diz. Mais duas falhas vêm da plataforma, e não de alguma entrada, e rejeitam a chamada com o `Error` da plataforma ou do núcleo em vez de devolver um resultado:

- A plataforma recusa WebAssembly, como uma página de navegador cuja Content Security Policy o proíbe. A próxima chamada tenta de novo. [Runtimes](runtimes.md#navegadores) diz o que permitir.
- O runtime não consegue dar ao hash a memória de que ele precisa, como um isolate de Worker perto dos seus 128 MB ou um custo de 2 GiB ou mais no núcleo em WebAssembly ([Limites](limits.md#aumentando-os-limites)).

A seguir, [Runtimes](runtimes.md) cobre o que roda onde.
