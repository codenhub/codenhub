<!-- source: 31339fa6026a5ef91beda9432c4a5d1aa56c9798 -->

# @codenhub/crypto

O CryptoKit gera e confere hashes de senha com Argon2id, e produz os mesmos bytes no Node.js, no Bun, no Deno, nos Cloudflare Workers e nos navegadores, então um hash gerado em um runtime é conferido em qualquer outro. Ele foi feito para aplicações que guardam hashes de senha em um banco de dados lido por mais de um runtime, que é como uma tabela acaba ganhando uma coluna chamada `password_hash_v2`:

- **Um algoritmo em todo lugar.** Argon2id (RFC 9106) em todos os runtimes, Workers incluídos, usando a implementação do próprio Node.js onde ela existe e um pequeno núcleo em WebAssembly em todos os outros.
- **Um hash armazenado não custa mais do que você permite.** Memória, passadas, lanes e os tamanhos do salt e do hash são comparados com limites antes de qualquer trabalho começar, então uma linha adulterada por alguém não consegue fazer um login alocar gigabytes.
- **Entrada ruim nunca lança exceção.** Um hash armazenado malformado, de outro algoritmo ou acima dos limites dá um resultado com falha que diz qual verificação falhou, nunca o que a entrada continha.
- **Ele avisa quando um hash precisa ser atualizado.** Cada verificação bem-sucedida diz se o hash armazenado é mais fraco do que o que o hasher gera hoje, para você substituí-lo naquele login.

> **Experimental:** a API ainda pode mudar. O primeiro consumidor, o [Symbolon](https://github.com/codenhub/symbolon), gera e verifica hashes de senha com as opções padrão no Node.js e no Cloudflare Workers, por enquanto nas suítes de teste dele e não em produção, e não precisou de nenhuma mudança na API. Nenhum consumidor real usou opções ou limites personalizados, nem rodou o pacote no Bun, no Deno ou num navegador, e um deles ainda pode mostrar que o nome da função, o nome de uma opção, um código de problema ou os `params` dele precisam mudar. O formato do hash armazenado não pode mudar: é a string PHC que a implementação de referência escreve, com as senhas normalizadas para Unicode NFKC.

## Instalação

```sh
pnpm add @codenhub/crypto
```

## Uso

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher(); // 19 MiB, 2 passadas, 1 lane: a primeira configuração da OWASP

// No cadastro, guarde a string que ele devolve.
const hashed = await passwords.hash(password);
if (hashed.ok) {
  await db.users.insert({ email, passwordHash: hashed.value });
} else {
  // A única falha é uma senha com mais de 1024 bytes em UTF-8: hashed.error.issues[0].code === "password_too_long"
}

// No login, confira a senha com a string armazenada.
const check = await passwords.verify(password, user.passwordHash);
if (!check.ok) {
  // um hash armazenado que ele não consegue ler: check.error.issues diz por quê
} else if (!check.value.isMatch) {
  // senha errada
} else {
  if (check.value.needsRehash) {
    const upgraded = await passwords.hash(password);
    // Só se a linha ainda tiver o hash que acabou de ser conferido, para que uma troca de senha no meio do caminho prevaleça.
    if (upgraded.ok) await db.users.updateWhere({ id: user.id, passwordHash: user.passwordHash }, { passwordHash: upgraded.value });
  }
  // login feito
}
```

Crie o hasher uma vez, quando o seu módulo carregar, e use-o em todas as chamadas. Opções que ele não aceita, como um custo abaixo das recomendações da OWASP, lançam um `TypeError` ali, na inicialização, e não no primeiro login de alguém.

## Documentação

- [Visão geral](docs/pt-BR/index.md)
- [Hash de senhas](docs/pt-BR/hashing.md)
- [Verificação de senhas](docs/pt-BR/verifying.md)
- [Limites](docs/pt-BR/limits.md)
- [Problemas](docs/pt-BR/errors.md)
- [Runtimes](docs/pt-BR/runtimes.md)
- [Referência da API](docs/reference/index.md) (em inglês)

## Requisitos

- Node.js 26 ou mais recente, onde ele usa o Argon2id nativo do `node:crypto`. Bun, Deno, Cloudflare Workers e navegadores rodam o núcleo em WebAssembly incluído no pacote, que precisa de WebAssembly com SIMD: Chrome 91, Firefox 89, Safari 16.4.
- Nos Cloudflare Workers, um bundler que resolva a export condition `workerd` e carregue imports de `.wasm` como módulos compilados, como o Wrangler faz. [Runtimes](docs/pt-BR/runtimes.md#cloudflare-workers) explica, e diz por que o limite de CPU do plano Free dos Workers é pequeno demais.
- Em navegadores, uma Content Security Policy que permita WebAssembly (`'wasm-unsafe-eval'` em `script-src`), quando a página define uma.
- Resolução de pacotes que entenda ESM. O pacote é só ESM e marcado com `sideEffects: false`.

## Observações

- **Só hash de senha.** Apesar do nome pomposo, a 0.1 faz hash de senha com Argon2id e mais nada: nada de criptografia, nada de hash de uso geral (o `crypto.subtle.digest` da Web Crypto faz isso), nada de bcrypt, scrypt ou PBKDF2. Outras áreas entram quando algum projeto precisar delas.
- **Fora da thread principal só no Node.js.** O Argon2id nativo do Node.js roda no thread pool dele. Em todos os outros lugares, o núcleo em WebAssembly roda na thread que o chama, cerca de um décimo de segundo por hash no custo padrão, então uma página de navegador que gera hashes deve fazer isso em um Web Worker.
- **Sem pepper e sem associated data** na 0.1. Adicioná-los depois não é uma mudança incompatível.

## Licença

Licenciado sob [Apache-2.0](LICENSE).
