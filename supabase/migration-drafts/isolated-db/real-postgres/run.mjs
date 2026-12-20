import { pathToFileURL } from 'node:url'; import path from 'node:path';
await import(pathToFileURL(path.resolve(process.argv[2])).href);
process.exit(process.exitCode ?? 0);
