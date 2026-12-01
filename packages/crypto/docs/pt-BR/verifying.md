---
title: Verificação de senhas
description: Como conferir uma senha no login, o que cada resposta quer dizer, como esconder quais emails têm conta e como trocar um hash fraco quando needsRehash pedir.
source: 4ec1272eabc5aff9bdf51d99ac0d27f6f2a5784d
---

# Verificação de senhas

Esta página cobre a metade do login do exemplo que acompanha a documentação: conferir o que o usuário digitou com a string que você guardou no cadastro, impedir que essa verificação revele quem tem conta e aproveitar o mesmo login para atualizar um hash que ficou para trás em relação às suas configurações atuais.

## Conferindo uma senha

```ts
const user = await db.users.findByEmail(email);
const check = await passwords.verify(password, user.passwordHash);

if (!check.ok) {
  log.error("unreadable password hash", { issues: check.error.issues });
  return { error: "Não foi possível fazer login." };
}
if (!check.value.isMatch) {
  return { error: "Email ou senha incorretos." };
}
// login feito
```

O `verify` lê o custo e o salt da string armazenada, deriva com eles uma chave a partir da senha e a compara com a chave armazenada em tempo constante, então o tempo que a comparação leva não revela quanto da chave bateu. Ele não usa as opções de custo do próprio hasher para conferir: um hash gerado com qualquer custo dentro dos [limites](limits.md) é conferido, não importa qual hasher o gerou nem em qual runtime.

Há três respostas:

| Resultado                                                     | Significado                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `{ ok: true, value: { isMatch: true, needsRehash } }`         | A senha está certa. `needsRehash` é explicado mais abaixo.                            |
| `{ ok: true, value: { isMatch: false, needsRehash: false } }` | A senha está errada.                                                                  |
| `{ ok: false, error: { issues } }`                            | A string armazenada não é um hash que este hasher confere. Nenhuma senha foi testada. |

Uma senha errada é uma resposta comum, não uma falha, porque é o resultado esperado de um erro de digitação. Uma falha diz respeito à string armazenada: ela está malformada, vem de outro algoritmo como o bcrypt, ou tem um custo acima dos seus limites. Isso normalmente indica um bug, uma migração que deixou linhas antigas para trás ou uma linha que alguém adulterou, e é por isso que o exemplo registra a falha em log. Os problemas nunca contêm a senha, o salt ou a chave, então registrá-los em log é seguro. [Problemas](errors.md) lista cada código.

Uma senha mais longa que o [limite da senha](limits.md#o-limite-da-senha) recebe `isMatch: false`, sem derivar nada, já que nenhum hash que este hasher gera pode bater com ela. A string armazenada é lida primeiro, então um hash ilegível é reportado mesmo quando a senha também é longa demais.

Assim como o `hash`, o `verify` lança um `TypeError` quando a senha não é uma string. O hash armazenado pode ser qualquer coisa: um `null` ou `undefined` vindo de uma coluna vazia dá uma falha `malformed_hash`, não uma exceção.

## Quando não há hash para conferir

O exemplo acima supõe que o email pertence a um usuário com senha. Quando não pertence, porque ninguém se cadastrou com aquele email ou porque o usuário entra de outro jeito e não tem hash, retornar na hora responde em bem menos de um milissegundo, enquanto uma verificação de verdade leva dezenas de milissegundos. Qualquer pessoa consegue medir essa diferença e descobrir quais emails têm conta. Em vez disso, confira a senha com uma isca, um hash gerado uma vez na inicialização com o próprio custo do hasher, para que todo login leve o mesmo tempo:

```ts
// Uma vez, quando o módulo carrega: o hash de uma senha aleatória que ninguém conhece.
const decoy = await passwords.hash(crypto.randomUUID());

const user = await db.users.findByEmail(email);
const stored = user?.passwordHash ?? (decoy.ok ? decoy.value : null);
const check = await passwords.verify(password, stored);
if (!user?.passwordHash || !check.ok || !check.value.isMatch) {
  return { error: "Email ou senha incorretos." };
}
// login feito
```

A isca nunca bate com uma senha que alguém digite, e a verificação de `user?.passwordHash` garante que ela não consiga fazer ninguém entrar mesmo que batesse. Dê a mesma resposta para um email desconhecido e para uma senha errada, como acima, ou a resposta revela o que o tempo já não revela.

## Atualizando um hash fraco

`needsRehash` é `true` quando a senha bateu e o hash armazenado é mais fraco do que o que este hasher gera agora. O único momento em que você tem a senha em texto puro é durante um login, então esse é o único momento em que dá para trocar o hash. Se você pular, o hash fraco fica esperando o próximo login, que para algumas contas é só no ano que vem.

```ts
if (check.value.needsRehash) {
  const upgraded = await passwords.hash(password);
  if (upgraded.ok) {
    // Só se a linha ainda tiver o hash que acabou de ser conferido: uma troca de senha no meio do caminho precisa prevalecer.
    await db.users.updateWhere({ id: user.id, passwordHash: user.passwordHash }, { passwordHash: upgraded.value });
  }
}
```

Condicione a atualização ao hash que você verificou, como acima, ou em SQL `UPDATE users SET password_hash = $new WHERE id = $id AND password_hash = $checked`. Se o usuário trocar a senha enquanto este login está gerando o hash, uma atualização incondicional escreveria um hash da senha antiga por cima do da nova, e a senha antiga voltaria a funcionar.

O hash armazenado é comparado configuração por configuração. Ele precisa de rehash quando qualquer uma destas estiver abaixo do valor atual do hasher:

- a memória dele, abaixo da `memory` do hasher;
- as passadas dele, abaixo das `passes` do hasher;
- o salt dele, com menos de 16 bytes;
- a chave dele, com menos de 32 bytes.

Um hash é mantido quando cada uma delas está pelo menos no valor atual. Um hash com mais memória e menos passadas que o do hasher, como 46 MiB e uma passada contra os 19 MiB e duas do padrão, passa por rehash mesmo que a OWASP considere os dois igualmente fortes: comparar cada configuração isoladamente deixa a regra fácil de prever, e o preço dessa simplicidade é um hash a mais em um login. As lanes não são comparadas, já que um número diferente de lanes não deixa um hash nem mais forte nem mais fraco.

`needsRehash` é sempre `false` quando a senha não bate, então uma senha errada nunca dispara uma escrita.

O rehash é uma chamada normal a `hash`, então ele só pode falhar com `password_too_long`, o que não acontece com uma senha que acabou de bater sob o mesmo limite. Se a atualização no seu banco de dados falhar, nada se perde: o hash antigo continua sendo conferido, e o próximo login tenta de novo.

A seguir, [Limites](limits.md) cobre os limites que o `verify` aplica a um hash armazenado antes de fazer qualquer trabalho.
