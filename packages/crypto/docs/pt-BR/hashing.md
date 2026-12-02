---
title: Hash de senhas
description: Como gerar um hash no cadastro, as opções de custo e o piso da OWASP, a normalização Unicode e o limite de tamanho da senha.
source: 717bade71c21fc37dd01fc5f64a467e05f1d878b
---

# Hash de senhas

Esta página cobre a metade do cadastro do exemplo que acompanha a documentação: transformar uma senha na string que você guarda. Ela também cobre as três opções de custo, já que elas decidem quanto cada verificação futura vai custar, e as duas coisas feitas com a senha antes do hash: normalizá-la e limitar o tamanho dela.

## Gerando um hash

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

const hashed = await passwords.hash(password);
if (!hashed.ok) {
  return { error: "A senha pode ter no máximo 1024 bytes." }; // password_too_long, a única falha
}
await db.users.insert({ email, passwordHash: hashed.value });
// hashed.value: "$argon2id$v=19$m=19456,t=2,p=1$x8n3…$Yq0E…"
```

Cada chamada tira um salt novo de 16 bytes de `crypto.getRandomValues`, deriva uma chave de 32 bytes e devolve os dois, junto com o custo, em uma única string PHC com cerca de 100 caracteres. Gerar o hash da mesma senha duas vezes dá duas strings diferentes, e as duas são conferidas. Guarde a string do jeito que ela vem: ela é ASCII puro, e cada parte dela é necessária para conferir uma senha depois. Dê folga à coluna, como uma coluna `text`: um hash cortado para caber em uma coluna estreita nunca mais é conferido.

`hash` recebe uma string. Qualquer outra coisa, como um `Buffer` ou um `undefined` vindo de um campo de formulário ausente, lança um `TypeError`, já que isso é um bug no código que chama, e não algo que um usuário digitou. Uma string vazia é uma senha válida no que depender deste pacote. O pacote gera o hash do que recebe; regras sobre o que torna uma senha aceitável, como um tamanho mínimo ou uma consulta a senhas vazadas, ficam por sua conta, antes de chamar `hash`.

As chamadas podem se sobrepor. Cada chamada é independente, e o núcleo em WebAssembly roda uma derivação por vez e enfileira as outras, então uma rajada de cadastros fica mais lenta, nunca errada.

## Opções de custo

Três opções definem quanto custa cada hash novo. Elas valem só para os hashes que este hasher gera; conferir um hash armazenado usa o custo escrito naquele hash.

| Opção         | Unidade  | Padrão  | O que acontece ao aumentar                                                                 |
| ------------- | -------- | ------- | ------------------------------------------------------------------------------------------ |
| `memory`      | KiB      | `19456` | Cada verificação preenche essa quantidade de memória, que é o que atrasa palpites em GPUs. |
| `passes`      | passadas | `2`     | Cada verificação percorre a memória essa quantidade de vezes: mais tempo, mesma memória.   |
| `parallelism` | lanes    | `1`     | Divide a memória em lanes. Mais lanes não deixam um hash mais forte aqui.                  |

Os padrões são a primeira configuração que a OWASP recomenda para Argon2id: 19 MiB, duas passadas, uma lane. Aumente-os quando os seus servidores aguentarem; as placas de vídeo do outro lado só ficam mais rápidas.

```ts
const passwords = createPasswordHasher({ memory: 47_104, passes: 1 }); // 46 MiB, uma passada
```

### O piso da OWASP

Um hasher se recusa a gerar hashes mais fracos do que as recomendações da OWASP. A `memory` e as `passes` dele precisam, as duas, alcançar ou passar pelo menos uma das cinco configurações que a OWASP lista como igualmente fortes:

| `memory` (KiB) | `passes` no mínimo |
| -------------- | ------------------ |
| 47104 (46 MiB) | 1                  |
| 19456 (19 MiB) | 2                  |
| 12288 (12 MiB) | 3                  |
| 9216 (9 MiB)   | 4                  |
| 7168 (7 MiB)   | 5                  |

Então `{ memory: 12_288, passes: 3 }` é aceito, trocando memória por tempo, e `{ memory: 12_288, passes: 2 }` lança um `TypeError` que lista as configurações. Não existe opção para ir mais baixo, nem mesmo uma com nome de dar medo. Se uma plataforma não aguenta o piso, o problema é a plataforma, como [Runtimes](runtimes.md#cloudflare-workers) discute para o plano Free dos Workers.

Cada opção precisa ser um número inteiro a partir de 1. A `memory` também precisa ter pelo menos 8 KiB por lane, como a RFC 9106 exige, e toda opção precisa caber nos [limites](limits.md) do hasher, para que ele sempre consiga conferir os hashes que gera. Cada um desses erros lança um `TypeError` quando o hasher é criado, com o nome da opção.

### Lanes

O Argon2id pode dividir a memória em lanes que threads separadas preenchem ao mesmo tempo. Só a implementação nativa do Node.js consegue usar threads para isso. O núcleo em WebAssembly preenche as lanes uma depois da outra, então no Bun, no Deno, nos Workers e nos navegadores um hash com quatro lanes demora o mesmo que um com uma lane e a mesma memória. Deixe `parallelism` em 1, a não ser que todo runtime que confere os seus hashes seja Node.js. Um hash armazenado com qualquer número de lanes até o [limite](limits.md) continua sendo conferido em todo lugar.

### Mudando o custo depois

Aumentar o custo não invalida nenhum hash armazenado. Cada hash carrega o próprio custo, então os antigos continuam sendo conferidos, e o [`verify`](verifying.md#atualizando-um-hash-fraco) avisa que eles precisam de rehash, que você faz no próximo login do usuário. Sem script de migração, sem janela de manutenção. Diminuir o custo também é possível, até o piso, mas diminuí-lo sozinho não faz o `verify` pedir para você rebaixar os hashes mais fortes já armazenados. Um hash mais forte que precisa de rehash por outro motivo, como um salt com menos de 16 bytes, é regravado com o custo atual, mais baixo.

## Normalização

Antes do hash, e antes da verificação, toda senha é normalizada para Unicode NFKC. A mesma senha visível pode chegar ao seu servidor como code points diferentes, dependendo do teclado, do sistema operacional e do navegador, e o usuário não tem como saber quais ele digitou:

- `ä` digitado como um code point só (U+00E4) ou como `a` mais um trema combinante (U+0061 U+0308);
- a ligadura `ﬁ` (U+FB01) colada de um documento, quando o usuário quis dizer `fi`;
- dígitos de largura total `１２３` vindos de um método de entrada do Leste Asiático, quando o usuário quis dizer `123`.

A NFKC transforma cada par em uma única grafia, então o usuário faz login de qualquer jeito que tenha digitado. Isso faz parte do formato armazenado: um hash gerado por este pacote é da senha normalizada, e isso nunca pode mudar. Se a sua aplicação já normaliza senhas para NFKC, nada muda, já que normalizar duas vezes dá a mesma string. Se ela normaliza para NFC, ou não normaliza, uma senha feita só de caracteres que a NFKC não altera, como ASCII puro, gera o mesmo hash de um jeito ou de outro; [Runtimes](runtimes.md#versões-do-unicode) cobre o caso raro em que isso não vale.

## Tamanho da senha

Uma senha pode ter no máximo 1024 bytes depois de normalizada e codificada em UTF-8. Isso dá 1024 caracteres ASCII, ou 512 caracteres como `é`, que ocupam dois bytes cada. Senhas mais longas fazem `hash` devolver uma falha `password_too_long`, com o limite em `params.maximum`. É uma senha longa até para os padrões de um gerenciador de senhas, então é muito improvável que uma pessoa chegue nela, enquanto um cliente que manda megabytes em um campo de senha é barrado antes de o servidor gastar qualquer tempo com ele: uma string com mais de oito vezes o limite é recusada sem nem ser normalizada.

O limite é contado depois da normalização, então duas grafias da mesma senha contam igual. Para permitir senhas mais longas, aumente `limits.maxPasswordBytes`, como [Limites](limits.md#o-limite-da-senha) mostra.

A seguir, [Verificação de senhas](verifying.md) confere esses hashes no login.
