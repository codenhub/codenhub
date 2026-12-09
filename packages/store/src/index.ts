/**
 * Typed, validated key-value storage with one API over memory, Web Storage, IndexedDB, Cloudflare KV,
 * Durable Objects and, from `@codenhub/store/node`, the file system.
 *
 * @packageDocumentation
 */
export { createStore } from "./store";
export { StoreError, storeErrors, type StoreErrorCode } from "./errors";
export { memoryDriver } from "./drivers/memory";
export { webStorageDriver, type WebStorageDriverOptions } from "./drivers/web-storage";
export { indexedDbDriver, type IndexedDbDriverOptions } from "./drivers/indexed-db";
export {
  cloudflareKvDriver,
  type CloudflareKvDriverOptions,
  type CloudflareKvListKey,
  type CloudflareKvListPage,
  type CloudflareKvMetadata,
  type CloudflareKvNamespace,
} from "./drivers/cloudflare-kv";
export {
  durableObjectDriver,
  type DurableObjectDriverOptions,
  type DurableObjectStorageLike,
} from "./drivers/durable-object";
export type { StandardSchemaV1 } from "./standard-schema";
export type {
  JsonValue,
  MaybePromise,
  Store,
  StoreDriver,
  StoreEntriesResult,
  StoreGetManyResult,
  StoreInvalidReason,
  StoreInvalidValue,
  StoreOptions,
  StoreReadOptions,
  StoreSchemaOptions,
  StoreUpdater,
  StoreWriteOptions,
} from "./types";
