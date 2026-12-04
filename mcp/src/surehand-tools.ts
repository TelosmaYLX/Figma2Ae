import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import catalog from '../vendor/surehand/catalog.json';
import { confirmExport } from '../../scripts/confirm-export.cjs';

// aerender expands [###] in sequence names. Without the token it appends five
// digits after the extension (e.g. frame.png00009).
type FrameRange = {startFrame?: number; endFrame?: number};
async function renderOutputEntries(output: string, {startFrame, endFrame}: FrameRange) {
  const name = path.basename(output);
  const token = /\[(#+)\]/.exec(name);
  const isImage = /\.(?:bmp|cin|dpx|exr|hdr|iff|jpe?g|png|psd|rla|rpf|sgi|tga|tiff?)$/i.test(name);
  if (!token && !isImage) return [output];
  const prefix = token ? name.slice(0, token.index) : name;
  const suffix = token ? name.slice(token.index + token[0].length) : '';
  const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('^' + escape(prefix) + '(-?\\d{' + (token?.[1].length ?? 5) + ',})' +
    escape(suffix) + '$', process.platform === 'linux' ? '' : 'i');
  const directory = path.dirname(output);
  try {
    const names = await readdir(directory);
    const entries = !isImage || (startFrame === undefined && endFrame === undefined) ? [output] : [];
    for (const file of names) {
      const match = pattern.exec(file);
      if (!match) continue;
      const frame = Number(match[1]);
      if (frame >= (startFrame ?? -Infinity) && frame <= (endFrame ?? Infinity)) {
        entries.push(path.join(directory, file));
      }
    }
    return entries;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function registerSurehandTools(server: McpServer) {
  let connection: { client: Client; ready: Promise<Client> } | undefined;

  function getClient() {
    if (connection) return connection.ready;
    const bundle = path.join(__dirname, 'vendor', 'surehand', 'surehand-ae.mjs');
    if (!existsSync(bundle)) throw new Error('Surehand 组件缺失，请重新安装 F2A');

    const client = new Client({ name: 'F2A', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle, '--tools', catalog.profile],
      // Surehand launches aerender, which needs the host's Adobe and Windows environment.
      env: { ...process.env as Record<string, string>, SUREHAND_AE_NO_UPDATE_CHECK: '1' },
    });
    const reset = () => {
      if (connection?.client === client) connection = undefined;
    };
    client.onclose = reset;
    const ready = client.connect(transport, { timeout: 15_000 }).then(() => client, async error => {
      await client.close();
      reset();
      throw new Error('Surehand 启动失败：' + error.message, { cause: error });
    });
    connection = { client, ready };
    return ready;
  }

  async function call(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    const client = await getClient();
    return client.request({ method: 'tools/call', params: { name, arguments: args } },
      CallToolResultSchema, { signal, timeout: 120_000 });
  }

  async function queueOutputPaths(index: number, signal: AbortSignal) {
    const reply = await call('ae_call', {tool: 'ae_get_render_settings', args: {index}}, signal);
    const message = reply.content.find(item => item.type === 'text')?.text || '';
    const missing = '无法读取渲染队列第 ' + index + ' 项的全部输出路径';
    if (reply.isError) throw new Error(message || missing);
    try {
      const settings = z.object({
        index: z.literal(index),
        outputModules: z.array(z.object({file: z.string().refine(path.isAbsolute)})).min(1),
      }).parse(JSON.parse(message.split('\n', 1)[0]));
      return settings.outputModules.map(module => module.file);
    } catch { throw new Error(missing); }
  }

  // F2A's MP4 wrapper confirms before it touches the queue. Only direct MCP
  // requests (including ae_call) need to confirm at the Surehand boundary.
  async function publicCall(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    const renderArgs = name === 'ae_call' && args.tool === 'ae_render_background'
      ? args.args as Record<string, unknown> | undefined
      : name === 'ae_render_background' ? args : undefined;
    let targets: string[] = [];
    if (typeof renderArgs?.output === 'string' && renderArgs.output) {
      targets = [path.resolve(renderArgs.output)];
    } else if (typeof renderArgs?.rqIndex === 'number') {
      targets = [...new Set(await queueOutputPaths(renderArgs.rqIndex, signal))];
    }
    if (targets.length) {
      const entries = (await Promise.all(targets.map(target => renderOutputEntries(target, renderArgs as FrameRange)))).flat();
      const [target, ...additionalTargets] = targets;
      if (!await confirmExport(target, entries, {signal, additionalTargets})) {
        return {isError: true, content: [{type: 'text' as const, text: '已取消渲染'}]};
      }
    }
    return call(name, args, signal);
  }

  // Register the pinned tool schemas before starting Surehand so Figma-only sessions work independently.
  for (const { name, title, description, inputSchema, annotations } of catalog.tools) {
    const schema = z.fromJSONSchema(inputSchema as z.core.JSONSchema.JSONSchema);
    server.registerTool(name, { title, description, inputSchema: schema, annotations },
      (args, { signal }) => publicCall(name, args as Record<string, unknown>, signal));
  }

  server.server.onclose = () => { void connection?.client.close(); };
  return call;
}
