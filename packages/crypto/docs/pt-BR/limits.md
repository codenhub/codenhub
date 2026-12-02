---
title: Limites
description: Os limites superiores conferidos antes de qualquer trabalho, os valores padrão deles, os limites fixos do salt e da chave, e como aumentá-los junto com o custo.
source: 8c4c1d9daa5d108b78cd50141f2d22c54b5afdf1
---

# Limites

Esta página cobre os limites que um hasher confere antes de fazer qualquer trabalho. Eles importam porque o custo de uma verificação está escrito no hash armazenado, e um hash armazenado vem do seu banco de dados, que não é tão confiável quanto parece. Qualquer pessoa que consiga escrever uma linha, por um bug de injeção, uma ferramenta de administração comprometida ou um backup restaurado de procedência duvidosa, poderia definir `m=4194304` e fazer o próximo login daquele usuário alocar 4 GiB. Os limites recusam um hash desses antes de alocar qualquer coisa.

## Os padrões

| Limite             | Padrão  | Limita                                           |
| ------------------ | ------- | ------------------------------------------------ |
| `maxMemory`        | `65536` | o `m` de um hash armazenado, em KiB: 64 MiB      |
| `maxPasses`        | `10`    | o `t` de um hash armazenado                      |
| `maxParallelism`   | `16`    | o `p` de um hash armazenado                      |
| `maxPasswordBytes` | `1024`  | uma senha, em bytes UTF-8 depois da normalização |

O padrão de memória deixa folga acima de todas as configurações da OWASP, das quais a maior é 46 MiB, e fica bem dentro dos 128 MB por isolate dos Cloudflare Workers. Um hash armazenado acima de um limite dá uma falha `hash_over_limit` que informa a configuração e o limite, como `params: { check: "memory", maximum: 65536 }`.

Mais dois limites são fixos, porque nenhuma opção precisa mexer neles:

- O salt precisa ter de 8 a 64 bytes. A RFC 9106 define os 8; 64 fica muito acima dos 16 que este pacote escreve. Um salt mais curto é `malformed_hash`, um mais longo é `hash_over_limit`.
- A chave precisa ter de 16 a 64 bytes. Uma chave com menos de 16 bytes é recusada como `unsupported_hash`, já que é curta demais para ser segura; uma com mais de 64, como `hash_over_limit`.

E um hash armazenado com mais de 256 caracteres é recusado como `malformed_hash` antes mesmo de ser analisado, já que nenhum hash dentro dos limites acima é tão longo.

## Aumentando os limites

Passe `limits` só com os limites que você quer mudar; os outros mantêm os padrões:

```ts
const passwords = createPasswordHasher({
  memory: 131_072, // 128 MiB por hash
  limits: { maxMemory: 131_072 },
});
```

O custo do próprio hasher precisa caber nos limites dele, ou ele não conseguiria conferir os hashes que gera. `createPasswordHasher({ memory: 131_072 })` sozinho lança um `TypeError` dizendo que `memory` está acima de `limits.maxMemory`. Isso impede que os limites e o custo se desencontrem: aumentar o custo significa aumentar o limite no mesmo lugar, no mesmo commit.

Diminuir um limite também é permitido, até o custo do próprio hasher. Os hashes armazenados acima do novo limite passam a falhar com `hash_over_limit`, então só diminua um limite depois de fazer o rehash de todos os hashes armazenados acima dele.

Todo hasher que confere os seus hashes precisa de limites pelo menos tão altos quanto o custo de cada hasher que os escreve. Se um servidor Node.js escreve hashes de 128 MiB e um Worker os confere, o Worker os recusa, a não ser que o `maxMemory` dele também seja aumentado, e nos Workers ele não pode ser aumentado tanto, como [Runtimes](runtimes.md#cloudflare-workers) explica. Dê as mesmas opções a todos os hashers de uma aplicação e isso se resolve sozinho; um módulo compartilhado que exporta uma única chamada `createPasswordHasher(...)` é o jeito fácil.

Fora do Node.js, o núcleo em WebAssembly precisa de menos de 2 GiB de memória (`2_097_152` KiB) por hash, não importa o que o limite diga: `hash` e `verify` rejeitam com um `Error` para um custo desses, em vez de devolver um resultado.

## O limite da senha

`maxPasswordBytes` limita a senha, contada em bytes UTF-8 depois da normalização NFKC. Acima dele, `hash` devolve `password_too_long` e `verify` responde `isMatch: false`, os dois sem derivar nada.

```ts
const passwords = createPasswordHasher({ limits: { maxPasswordBytes: 4096 } });
```

Aumente-o se os seus usuários gerenciam senhas com algo que cria senhas muito longas. Diminuí-lo abaixo do tamanho de uma senha que alguém já definiu deixa essa pessoa sem acesso, já que o `verify` passa a responder `isMatch: false` para a senha correta dela.

A seguir, [Problemas](errors.md) lista todas as falhas que essas verificações produzem.
