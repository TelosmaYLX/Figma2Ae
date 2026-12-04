import {AsyncLocalStorage} from 'node:async_hooks';
import {lstatSync} from 'node:fs';
import {writeFile as writeBytes} from 'node:fs/promises';
import {resolve} from 'node:path';
import {confirmExport} from '../../scripts/confirm-export.cjs';

// The build routes only the four Figwright disk exporters here. Let their original
// handlers choose names and validate payloads, then confirm once for the whole call.
export {mkdir} from 'node:fs/promises';
const pending = new AsyncLocalStorage<Map<string, Buffer>>();

export function writeFile(file: string, bytes: Buffer) {
  pending.getStore()!.set(file, bytes);
}

export async function exportFiles(target: string, collect: () => Promise<unknown>, signal: AbortSignal) {
  const files = new Map<string, Buffer>();
  const result = await pending.run(files, collect);
  const existing = new Set([...files.keys()].filter(file => lstatSync(file, {throwIfNoEntry: false})));
  if (!await confirmExport(resolve(target), [...existing], {signal})) throw new Error('已取消导出');
  signal.throwIfAborted();
  await Promise.all([...files].map(([file, bytes]) =>
    writeBytes(file, bytes, {flag: existing.has(file) ? 'w' : 'wx'})));
  return result;
}
