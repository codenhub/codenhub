/**
 * The file system driver, for Node.js and other runtimes with `node:fs`. It lives in its own entry so the
 * main one imports no Node.js module.
 *
 * @packageDocumentation
 */
export { fileSystemDriver, type FileSystemDriverOptions } from "./drivers/file-system";
