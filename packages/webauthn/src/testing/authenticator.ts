// A software authenticator for consumers' tests: it registers and signs in as a browser with a platform
// authenticator would, from the options this package builds, with no browser.
import type { RequestOptionsJSON } from "../authentication";
import { sha256 } from "../ceremony";
import { encodeBase64Url } from "../encoding/base64url";
import type { CborKey, CborValue } from "../encoding/cbor";
import type { CreationOptionsJSON } from "../registration";
import type { WebAuthnAlgorithm } from "../types";
import { encodeCbor } from "./cbor";
import { COSE_ALGORITHM, coseKey, KEY_GENERATION, sign } from "./keys";

/** What {@link createAuthenticator} takes. */
export interface AuthenticatorOptions {
  /** The origin of the page the browser runs, as the client data reports it. Defaults to `https://` and the RP ID. */
  readonly origin?: string;
  /**
   * The algorithms the authenticator can make keys for. It takes the first one the options offer. Defaults to
   * all four.
   */
  readonly algorithms?: readonly WebAuthnAlgorithm[];
  /** Whether it verifies the user, as with a PIN or biometric. Defaults to true. */
  readonly verifiesUser?: boolean;
  /** Whether its credentials are synced passkeys: backup eligible and backed up. Defaults to false. */
  readonly synced?: boolean;
  /**
   * Whether it keeps a signature counter, as many security keys do, counting from 1. Defaults to false: it
   * reports 0, as synced passkeys do.
   */
  readonly counter?: boolean;
  /**
   * Whether its credentials are discoverable, as passkeys are. Defaults to true. `false` makes credentials as a
   * security key used as a second factor does: they sign in only when the options list them, and the response
   * carries no user handle.
   */
  readonly discoverable?: boolean;
}

/** A registration response in the form `credential.toJSON()` gives it in the browser. */
export interface RegistrationResponseJSON {
  id: string;
  rawId: string;
  type: "public-key";
  response: { clientDataJSON: string; attestationObject: string; transports: string[] };
  clientExtensionResults: { credProps?: { rk: boolean } };
  authenticatorAttachment: "platform";
}

/** A sign-in response in the form `credential.toJSON()` gives it in the browser. */
export interface AuthenticationResponseJSON {
  id: string;
  rawId: string;
  type: "public-key";
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    /** Left out for a credential that is not discoverable, as the browser leaves it out. */
    userHandle?: string;
  };
  clientExtensionResults: Record<string, never>;
  authenticatorAttachment: "platform";
}

// The options this package makes, with the credential lists optional, as the browser takes them.
type CreationOptions = Omit<CreationOptionsJSON, "excludeCredentials"> &
  Partial<Pick<CreationOptionsJSON, "excludeCredentials">>;
type RequestOptions = Omit<RequestOptionsJSON, "allowCredentials"> &
  Partial<Pick<RequestOptionsJSON, "allowCredentials">>;

/**
 * A software authenticator and the browser around it. It keeps the credentials it makes in memory.
 */
export interface Authenticator {
  /**
   * Makes a credential from registration options, as `navigator.credentials.create()` does. The options
   * may leave out `excludeCredentials`, as the browser allows.
   *
   * @throws {DOMException} `InvalidStateError` when the options exclude a credential it holds, and
   *   `NotSupportedError` when they offer none of its algorithms.
   */
  register(options: CreationOptions): Promise<RegistrationResponseJSON>;
  /**
   * Signs in from sign-in options, as `navigator.credentials.get()` does, with the newest credential it holds
   * for the RP ID that the options allow. The options may leave out `allowCredentials`, as the browser
   * allows, to sign in with any discoverable credential for the RP ID.
   *
   * @throws {DOMException} `NotAllowedError` when it holds no such credential.
   */
  signIn(options: RequestOptions): Promise<AuthenticationResponseJSON>;
}

type Credential = {
  readonly id: string;
  readonly rpId: string;
  readonly userHandle: string;
  readonly algorithm: WebAuthnAlgorithm;
  readonly privateKey: CryptoKey;
  signCount: number;
};

const ALL_ALGORITHMS: readonly WebAuthnAlgorithm[] = ["ES256", "EdDSA", "Ed25519", "RS256"];
const CREDENTIAL_ID_BYTES = 16;

const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;

/**
 * Creates a software authenticator for tests, which registers and signs in without a browser. Its keys are
 * made with Web Crypto, and it signs everything it is asked to: it is not for production.
 */
export function createAuthenticator(options: AuthenticatorOptions = {}): Authenticator {
  const algorithms = options.algorithms ?? ALL_ALGORITHMS;
  const discoverable = options.discoverable !== false;
  const flags = UP | (options.verifiesUser === false ? 0 : UV) | (options.synced === true ? BE | BS : 0);
  const credentials: Credential[] = [];

  const count = (credential: Credential): number => {
    if (options.counter === true) {
      credential.signCount += 1;
    }
    return credential.signCount;
  };
  const clientData = (type: string, challenge: string, rpId: string): Uint8Array<ArrayBuffer> =>
    new TextEncoder().encode(
      JSON.stringify({ type, challenge, origin: options.origin ?? `https://${rpId}`, crossOrigin: false }),
    );

  return Object.freeze({
    async register(creation: CreationOptions): Promise<RegistrationResponseJSON> {
      const rpId = creation.rp.id;
      const excluded = new Set((creation.excludeCredentials ?? []).map((descriptor) => descriptor.id));
      if (credentials.some((held) => held.rpId === rpId && excluded.has(held.id))) {
        throw new DOMException("The authenticator already holds an excluded credential", "InvalidStateError");
      }
      const algorithm = creation.pubKeyCredParams
        .map(({ alg }) => algorithms.find((name) => COSE_ALGORITHM[name] === alg))
        .find((name) => name !== undefined);
      if (algorithm === undefined) {
        throw new DOMException("The authenticator supports none of the offered algorithms", "NotSupportedError");
      }

      const pair = (await crypto.subtle.generateKey(KEY_GENERATION[algorithm], true, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      const idBytes = crypto.getRandomValues(new Uint8Array(CREDENTIAL_ID_BYTES));
      const credential: Credential = {
        id: encodeBase64Url(idBytes),
        rpId,
        userHandle: creation.user.id,
        algorithm,
        privateKey: pair.privateKey,
        signCount: 0,
      };
      const authData = join(
        await sha256(rpId),
        [flags | AT, ...uint32(count(credential))],
        new Uint8Array(16), // An AAGUID of zeros, as a platform authenticator that names no model sends.
        [0, CREDENTIAL_ID_BYTES],
        idBytes,
        await coseKey(pair.publicKey, algorithm),
      );
      const attestationObject = encodeCbor(
        new Map<CborKey, CborValue>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      );
      credentials.push(credential);
      return {
        id: credential.id,
        rawId: credential.id,
        type: "public-key",
        response: {
          clientDataJSON: encodeBase64Url(clientData("webauthn.create", creation.challenge, rpId)),
          attestationObject: encodeBase64Url(attestationObject),
          transports: ["internal", "hybrid"],
        },
        clientExtensionResults: creation.extensions?.credProps === true ? { credProps: { rk: discoverable } } : {},
        authenticatorAttachment: "platform",
      };
    },

    async signIn(request: RequestOptions): Promise<AuthenticationResponseJSON> {
      const allowed = new Set((request.allowCredentials ?? []).map((descriptor) => descriptor.id));
      const credential = credentials.findLast(
        (held) => held.rpId === request.rpId && (allowed.size === 0 ? discoverable : allowed.has(held.id)),
      );
      if (credential === undefined) {
        throw new DOMException("The authenticator holds no credential the options allow", "NotAllowedError");
      }
      const authData = join(await sha256(request.rpId), [flags, ...uint32(count(credential))]);
      const client = clientData("webauthn.get", request.challenge, request.rpId);
      const signature = await sign(credential.privateKey, credential.algorithm, join(authData, await sha256(client)));
      return {
        id: credential.id,
        rawId: credential.id,
        type: "public-key",
        response: {
          clientDataJSON: encodeBase64Url(client),
          authenticatorData: encodeBase64Url(authData),
          signature: encodeBase64Url(signature),
          ...(discoverable && { userHandle: credential.userHandle }),
        },
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
      };
    },
  });
}

const join = (...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const uint32 = (value: number): number[] => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
