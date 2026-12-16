import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const IMAGE_CACHE_MAX_BYTES = 256 * 1024 * 1024;
const PROGRESS_HEARTBEAT_MS = 15_000;

interface CachedImageEntry {
  data: string;
  ext: string;
  natW: number;
  natH: number;
}

interface PacketImage {
  data?: string;
  ext?: string;
  natW?: number;
  natH?: number;
  imageHash?: string;
  cachedHash?: string;
  sourceId?: string | null;
  shadowBase?: unknown;
  bicubic?: unknown;
}

interface ExportPacket {
  name?: string;
  sourceId?: string;
  images?: PacketImage[];
  preserveImageFilters?: boolean;
  preserveBackgroundBlur?: boolean;
  preserveSkew?: boolean;
}

function formatExportError(error: Error & {nodeId?: string}) {
  const message = /Figma 操作超时/.test(error.message)
    ? error.message + '（可能是旧版 F2A 中继进程仍在后台运行，请关闭 Figma 中的 F2A 插件并结束旧的 relay.cjs 进程后重试）'
    : error.message;
  return error.nodeId ? JSON.stringify({error: message, nodeId: error.nodeId}) : message;
}

function createImageCache(persist = false) {
  const persisted = new Map<string, CachedImageEntry>();
  const meta: Record<string, { ext: string; natW: number; natH: number }> = Object.create(null);
  let totalBytes = 0;

  const cache = {
    meta,
    hydrate(packet: ExportPacket) {
      const local = new Map<string, CachedImageEntry>();
      let cachedHits = 0;
      for (const image of packet.images || []) {
        if (!image.data && image.cachedHash) {
          const hit = local.get(image.cachedHash) || persisted.get(image.cachedHash);
          if (!hit) {
            const error = new Error('图片缓存缺失，请重试导出。') as Error & { nodeId?: string };
            if (image.sourceId) error.nodeId = image.sourceId;
            throw error;
          }
          image.data = hit.data;
          if (!image.ext) image.ext = hit.ext;
          if (!image.natW) image.natW = hit.natW;
          if (!image.natH) image.natH = hit.natH;
          delete image.cachedHash;
          cachedHits++;
        } else if (image.data && image.imageHash && !image.shadowBase && !image.bicubic) {
          const entry: CachedImageEntry = {
            data: image.data,
            ext: image.ext || 'png',
            natW: image.natW || 0,
            natH: image.natH || 0,
          };
          if (!local.has(image.imageHash)) local.set(image.imageHash, entry);
          if (persist && !persisted.has(image.imageHash) && totalBytes + entry.data.length <= IMAGE_CACHE_MAX_BYTES) {
            persisted.set(image.imageHash, entry);
            meta[image.imageHash] = { ext: entry.ext, natW: entry.natW, natH: entry.natH };
            totalBytes += entry.data.length;
          }
        }
      }
      return { packet, cachedHits, imageCount: (packet.images || []).length };
    },
  };
  return cache;
}

interface ToolExtra {
  signal: AbortSignal;
  _meta?: { progressToken?: string | number };
  sendNotification?: (notification: { method: string; params: Record<string, unknown> }) => Promise<void>;
}

function createProgressReporter(extra: ToolExtra) {
  const token = extra._meta?.progressToken;
  const sendNotification = extra.sendNotification;
  let current = 0;
  let currentTotal: number | undefined;
  let currentMessage: string | undefined;

  const emit = (progress: number, total?: number, message?: string) => {
    current = progress;
    if (total !== undefined) currentTotal = total;
    if (message !== undefined) currentMessage = message;
    if (token == null || typeof sendNotification !== 'function') return;
    const params: Record<string, unknown> = { progressToken: token, progress: current };
    if (currentTotal !== undefined) params.total = currentTotal;
    if (currentMessage) params.message = currentMessage;
    void sendNotification({ method: 'notifications/progress', params }).catch(() => {});
  };

  async function withHeartbeat<T>(task: () => Promise<T>): Promise<T> {
    if (token == null || typeof sendNotification !== 'function') return task();
    const timer = setInterval(() => {
      emit(current, currentTotal, currentMessage);
    }, PROGRESS_HEARTBEAT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    try {
      return await task();
    } finally {
      clearInterval(timer);
    }
  }

  return { emit, withHeartbeat };
}

export function registerAepTools(server: McpServer,
  send: (command: string, params: object, signal: AbortSignal) => Promise<unknown>) {
  server.registerTool('export_html', {
    description: 'Export Figma or OpenPencil layers as static HTML. Use batch for separate artboards with a pages.json manifest. Returns a page preview path and layer metadata.',
    inputSchema: {
      directory: z.string().refine(p => path.isAbsolute(p), 'Supply an absolute output directory.')
        .describe('Absolute output directory. Choose a new directory.'),
      batch: z.boolean().default(false).describe('Export each selected board to its own page with a pages.json manifest.'),
      nodeIds: z.array(z.string().min(1)).min(1).optional().describe('Use these nodes instead of the current selection.'),
      textMode: z.enum(['editable', 'vector', 'png']).default('editable'),
      fit: z.enum(['width', 'fit']).default('width').describe('Scale to viewport width for scrolling pages, or fit the whole design.'),
    },
    annotations: { destructiveHint: false, readOnlyHint: false },
  }, async ({directory, textMode, fit, batch, nodeIds}, extra) => {
    const {signal} = extra;
    const progress = createProgressReporter(extra);
    try {
      const {exportWeb, exportWebBatch} = require(path.join(__dirname, '..', 'scripts', 'export-web.cjs'));
      const cacheKey = batch ? randomUUID() : undefined;
      const imageCache = createImageCache(batch);
      const exportNodes = async (selectionIds?: string[], label?: string) => {
        const started = performance.now();
        const packet = await send('f2a_export_html', {
          textMode,
          selectionIds,
          cacheKey,
          imageCache: true,
          cachedImageMeta: batch ? imageCache.meta : undefined,
        }, signal) as ExportPacket;
        signal.throwIfAborted();
        if (!packet) throw new Error('MCP 未收到 HTML 导出数据，请重启 F2A 中继并重新打开插件。');
        if (selectionIds?.length === 1 && packet.sourceId !== selectionIds[0])
          throw new Error('导出的画板与指定节点不一致，请更新 F2A 插件。');
        const hydrated = imageCache.hydrate(packet);
        const figmaMs = Math.round(performance.now() - started);
        console.error(`[F2A export_html] ${label || 'selection'} (${packet.sourceId || '-'}${packet.name ? ' ' + packet.name : ''}): figma=${figmaMs}ms images=${hydrated.imageCount} cached=${hydrated.cachedHits}`);
        return hydrated.packet;
      };
      if (batch) {
        const ids = nodeIds || (await send('get_selection', {}, signal) as {selection: {id: string}[]}).selection.map(item => item.id);
        if (!ids.length) throw new Error('请至少选择一个画板。');
        const decodedCache = new Map();
        progress.emit(0, ids.length, `准备导出 ${ids.length} 个画板…`);
        const result = await progress.withHeartbeat(async () => {
          async function* packets() {
            for (let index = 0; index < ids.length; index++) {
              progress.emit(index, ids.length, `正在导出画板 ${index + 1} / ${ids.length}…`);
              yield await exportNodes([ids[index]], `board ${index + 1}/${ids.length}`);
              progress.emit(index + 1, ids.length, `已完成画板 ${index + 1} / ${ids.length}`);
            }
          }
          return exportWebBatch(packets(), directory, {fit, signal, decodedCache});
        });
        return {content: [{type: 'text', text: JSON.stringify(result)}]};
      }
      progress.emit(0, 2, '正在从 Figma 导出选区…');
      const result = await progress.withHeartbeat(async () => {
        const packet = await exportNodes(nodeIds);
        progress.emit(1, 2, '正在生成静态 HTML…');
        const out = await exportWeb(packet, directory, {fit, signal});
        progress.emit(2, 2, 'HTML 导出完成');
        return out;
      });
      return {content: [{type: 'text', text: JSON.stringify({...result, layers: path.join(directory, 'layers.json')})}]};
    } catch (error) {
      const failure = error as Error & {nodeId?: string};
      return {isError: true, content: [{type: 'text', text: formatExportError(failure)}]};
    }
  });

  server.registerTool('export_aep', {
    description: 'Export the current Figma selection to an editable AEP with its Assets and report. Open the returned project path with ae_open_project, then use compositionId to inspect the main comp. Use textMode "editable" for native AE text.',
    inputSchema: {
      destination: z.string().refine(p => path.isAbsolute(p) && /\.aep$/i.test(p), 'Supply an absolute .aep path.')
        .describe('Absolute .aep destination. F2A makes a same-named folder and overwrites the same-named project, Assets and report in it.'),
      textMode: z.enum(['editable', 'vector', 'png']).optional().describe('Override the Figma panel text mode.'),
      aeVersion: z.enum(['15.0', '16.0', '17.0', '18.0', '22.0', '23.0', '24.0', '25.0', '26.0', '27.0']).optional()
        .describe('Override the Figma panel AE version (15.0=CC 2018, 16.0=CC 2019, 17.0=2020, 18.0=2021, 22.0–27.0=2022–2027).'),
      duration: z.number().positive().max(10800).optional().describe('Override the Figma panel composition duration in seconds.'),
      frameRate: z.number().min(1).max(999).optional().describe('Override the Figma panel composition frame rate.'),
      preserveImageFilters: z.boolean().optional().describe('Override the panel option to keep editable image-fill color adjustments.'),
      preserveBackgroundBlur: z.boolean().optional().describe('Override the panel option to keep editable background blur in AE.'),
      preserveSkew: z.boolean().optional().describe('Override the panel option to preserve skewed images/texts with skew Nulls instead of rasterizing them flat.'),
    },
    annotations: { destructiveHint: true, readOnlyHint: false },
  }, async ({ destination, textMode, aeVersion, duration, frameRate, preserveImageFilters, preserveBackgroundBlur, preserveSkew }, extra) => {
    const { signal } = extra;
    const progress = createProgressReporter(extra);
    try {
      const entry = path.join(__dirname, '..', 'scripts', 'export-aep.cjs');
      if (!existsSync(entry)) throw new Error('缺少 AEP 导出组件，请重新安装 F2A');
      const { publishAep } = require(entry);
      const imageCache = createImageCache(false);
      progress.emit(0, 2, '正在从 Figma 导出选区…');
      const result = await progress.withHeartbeat(async () => {
        const started = performance.now();
        const hydrated = imageCache.hydrate(await send('f2a_export_aep', {
          textMode, aeVersion, duration, frameRate, preserveImageFilters, preserveBackgroundBlur, preserveSkew, imageCache: true,
        }, signal) as ExportPacket);
        const packet = hydrated.packet;
        console.error(`[F2A export_aep] (${packet?.name || '-'}): figma=${Math.round(performance.now() - started)}ms images=${hydrated.imageCount} cached=${hydrated.cachedHits}`);
        if (preserveImageFilters && !packet?.preserveImageFilters)
          throw new Error('当前 Figma 插件未启用图片调色导出，请重新运行新版 F2A。');
        if (preserveBackgroundBlur && !packet?.preserveBackgroundBlur)
          throw new Error('当前 Figma 插件未启用背景模糊导出，请重新运行新版 F2A。');
        if (preserveSkew && !packet?.preserveSkew)
          throw new Error('当前 Figma 插件未启用斜切变换导出，请重新运行新版 F2A。');
        progress.emit(1, 2, '正在生成 AEP 工程…');
        const out = await publishAep(packet, () => destination, { signal });
        progress.emit(2, 2, 'AEP 导出完成');
        return out;
      });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      const failure = error as Error & {nodeId?: string};
      return { isError: true, content: [{
        type: 'text', text: formatExportError(failure),
      }] };
    }
  });
}
