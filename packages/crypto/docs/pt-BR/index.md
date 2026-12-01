---
title: Visão geral
description: O que o CryptoKit faz, por que um único formato de hash de senha entre runtimes importa, um primeiro hash e uma primeira verificação, e o caminho de leitura.
source: 68719d4cd1bb98f040c24a191813773760ea44af
---

# Gere o hash da senha uma vez, confira em qualquer lugar

O `@codenhub/crypto` (CryptoKit) guarda senhas do jeito que elas devem ser guardadas: como hashes Argon2id, o algoritmo que a OWASP recomenda em primeiro lugar. Ele gera um hash quando um usuário define uma senha, confere uma senha com esse hash quando o usuário faz login e avisa quando um hash antigo deve ser trocado por um mais forte.

A razão de ele existir é o "em qualquer lugar". O Node.js tem Argon2id embutido. Cloudflare Workers, navegadores, Bun e Deno não têm, e a Web Crypto oferece só PBKDF2, então uma aplicação que roda em mais de um deles costuma acabar com dois tipos de hash na mesma tabela, e com um banco de dados que só consegue migrar em um sentido. Ninguém planeja essa migração; ela simplesmente acontece. O CryptoKit dá o mesmo Argon2id a todos os runtimes: o do próprio Node.js onde ele existe, e um pequeno núcleo em WebAssembly em todos os outros, testado para produzir os mesmos bytes. Um hash gerado por um Worker é conferido por um servidor Node.js e vice-versa, e ninguém precisa redefinir a senha porque o código mudou de lugar, salvo um caso raro de Unicode entre runtimes de idades muito diferentes, que [Runtimes](runtimes.md#versões-do-unicode) descreve.

## Um hash de senha em um parágrafo

Um hash de senha é uma função lenta, com salt e de mão única aplicada à senha. **De mão única** quer dizer que a string armazenada não revela a senha. **Com salt** quer dizer que cada hash mistura 16 bytes aleatórios, então dois usuários com a mesma senha ficam com strings diferentes e um atacante não consegue procurar senhas em uma tabela pré-calculada. **Lenta** é justamente a ideia, e este é um dos raros cantos do software em que "rápido demais" é motivo para abrir bug: conferir um palpite custa cerca de 19 MiB de memória e algumas dezenas de milissegundos, que você paga uma vez por login e que um atacante que roubou o seu banco paga uma vez por palpite, por usuário. O custo do Argon2id vem principalmente da memória, e é isso que deixa caro tentar palpites em placas de vídeo.

A string armazenada carrega tudo o que é preciso para conferir uma senha depois, no formato de string PHC que a implementação de referência também escreve. O Node.js devolve só a chave, então no Node.js também é o pacote que monta a string:

```text
$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
```

`m` é a memória em KiB, `t` o número de passadas sobre ela e `p` o número de lanes. Como o custo está na string, um hash gerado com configurações antigas continua sendo conferido depois que você as aumenta.

## Instalação

```sh
pnpm add @codenhub/crypto
```

O pacote é só ESM e não tem dependências em runtime. Tudo é importado pelo nome a partir de `@codenhub/crypto`; o único outro export é `@codenhub/crypto/package.json`, para ferramentas que leem a versão. A implementação certa para o seu runtime é escolhida pelas export conditions, então o import é o mesmo em todo lugar; [Runtimes](runtimes.md) explica como.

## Início rápido

O exemplo que acompanha estas páginas é o cadastro e o login de uma aplicação pequena com uma tabela `users`:

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

// Cadastro: guarde a string.
const hashed = await passwords.hash("correct horse battery staple");
if (hashed.ok) {
  await db.users.insert({ email, passwordHash: hashed.value });
}

// Login: confira uma senha com ela.
const check = await passwords.verify("correct horse battery staple", user.passwordHash);
if (check.ok && check.value.isMatch) {
  // login feito
}
```

`createPasswordHasher` é chamado uma vez, quando o seu módulo carrega. Ele confere as opções nesse momento e lança um `TypeError` se houver um erro nelas, então um erro de digitação na configuração falha na inicialização, e não no login de alguém. Criar um hasher não faz nenhum outro trabalho: a implementação é carregada na primeira chamada a `hash` ou `verify`. O hasher que ele devolve é congelado e compartilhado por todas as chamadas.

## Lendo o resultado

Os dois métodos devolvem um resultado em vez de lançar exceção para tudo o que depende de entrada: uma senha que um usuário digitou ou uma string que veio do seu banco de dados. Um resultado é um de dois objetos simples congelados, então você decide pelo `ok`:

```ts
const check = await passwords.verify(password, user.passwordHash);

if (check.ok) {
  check.value; // { isMatch: boolean, needsRehash: boolean }
} else {
  check.error.issues; // por exemplo [{ code: "malformed_hash", message: "…", params: { check: "salt" } }]
}
```

Uma senha errada não é uma falha: é `{ ok: true, value: { isMatch: false, needsRehash: false } }`. Gente erra senha o dia inteiro; isso é erro de digitação, não incidente. Uma falha quer dizer que a string armazenada é uma que o hasher não consegue ou não aceita conferir. Nenhum problema jamais contém a senha, o salt ou o hash, então é seguro registrar um resultado com falha em log. O formato é o mesmo dos resultados do `@codenhub/validation` e do `@codenhub/jwt`, então o código que trata um trata os outros. [Problemas](errors.md) lista todas as falhas e os tipos para o seu próprio código.

## Caminho de leitura

1. [Hash de senhas](hashing.md): como gerar um hash no cadastro, o que as opções de custo fazem e como as senhas são normalizadas e limitadas.
2. [Verificação de senhas](verifying.md): como conferir uma senha no login, esconder quais emails têm conta e trocar um hash fraco quando `needsRehash` pedir.
3. [Limites](limits.md): os limites superiores que impedem que um hash armazenado adulterado custe gigabytes, e como aumentá-los junto com o custo.
4. [Problemas](errors.md): todos os códigos de falha, os `params` deles, os tipos exportados e os `TypeError`s para erros no seu próprio código.
5. [Runtimes](runtimes.md): o que roda onde, a configuração dos Cloudflare Workers e os limites de CPU deles, navegadores, o event loop e o que o pacote não consegue apagar da memória.

A [referência da API](../reference/index.md) (em inglês) lista cada export com a sua assinatura.

Comece por [Hash de senhas](hashing.md).
