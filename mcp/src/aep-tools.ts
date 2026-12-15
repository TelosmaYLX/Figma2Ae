import { existsSync } from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerAepTools(server: McpServer,
  send: (command: string, params: object, signal: AbortSignal) => Promise<unknown>) {
  server.registerTool('export_html', {
    description: 'Export Figma or OpenPencil layers to standalone HTML. Use batch for independent pages and update to refresh generated files while preserving motion.js, interaction.js and motion.css. Returns index.html and layer metadata.',
    inputSchema: {
      directory: z.string().refine(p => path.isAbsolute(p), 'Supply an absolute output directory.')
        .describe('Absolute output directory. Existing bundles require update=true.'),
      batch: z.boolean().default(false).describe('Export each selected board to its own page with a shared preview index.'),
      update: z.boolean().default(false).describe('Update the selected F2A pages in place. Unselected pages stay intact.'),
      nodeIds: z.array(z.string().min(1)).min(1).optional().describe('Use these nodes instead of the current selection.'),
      textMode: z.enum(['editable', 'vector', 'png']).default('editable'),
      fit: z.enum(['width', 'fit']).default('width').describe('Scale to viewport width for scrolling pages, or fit the whole design.'),
    },
    annotations: { destructiveHint: true, readOnlyHint: false },
  }, async ({directory, textMode, fit, batch, update, nodeIds}, {signal}) => {
    try {
      const {exportWeb, exportWebBatch} = require(path.join(__dirname, '..', 'scripts', 'export-web.cjs'));
      const exportNodes = async (selectionIds?: string[]) => {
        const packet = await send('f2a_export_html', {textMode, selectionIds}, signal) as {sourceId?: string};
        signal.throwIfAborted();
        if (selectionIds?.length === 1 && packet.sourceId !== selectionIds[0])
          throw new Error('导出的画板与指定节点不一致，请更新 F2A 插件。');
        return packet;
      };
      if (batch) {
        const ids = nodeIds || (await send('get_selection', {}, signal) as {selection: {id: string}[]}).selection.map(item => item.id);
        if (!ids.length) throw new Error('请至少选择一个画板。');
        async function* packets() {
          for (const id of ids) yield await exportNodes([id]);
        }
        const result = await exportWebBatch(packets(), directory, {fit, update, signal});
        return {content: [{type: 'text', text: JSON.stringify(result)}]};
      }
      const result = await exportWeb(await exportNodes(nodeIds), directory, {fit, update, signal});
      return {content: [{type: 'text', text: JSON.stringify({...result, layers: path.join(directory, 'layers.json')})}]};
    } catch (error) {
      const failure = error as Error & {nodeId?: string};
      return {isError: true, content: [{type: 'text', text: failure.nodeId
        ? JSON.stringify({error: failure.message, nodeId: failure.nodeId}) : failure.message}]};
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
  }, async ({ destination, textMode, aeVersion, duration, frameRate, preserveImageFilters, preserveBackgroundBlur, preserveSkew }, { signal }) => {
    try {
      const entry = path.join(__dirname, '..', 'scripts', 'export-aep.cjs');
      if (!existsSync(entry)) throw new Error('缺少 AEP 导出组件，请重新安装 F2A');
      const { publishAep } = require(entry);
      const packet = await send('f2a_export_aep', { textMode, aeVersion, duration, frameRate, preserveImageFilters, preserveBackgroundBlur, preserveSkew }, signal);
      if (preserveImageFilters && !(packet as {preserveImageFilters?: boolean})?.preserveImageFilters)
        throw new Error('当前 Figma 插件未启用图片调色导出，请重新运行新版 F2A。');
      if (preserveBackgroundBlur && !(packet as {preserveBackgroundBlur?: boolean})?.preserveBackgroundBlur)
        throw new Error('当前 Figma 插件未启用背景模糊导出，请重新运行新版 F2A。');
      if (preserveSkew && !(packet as {preserveSkew?: boolean})?.preserveSkew)
        throw new Error('当前 Figma 插件未启用斜切变换导出，请重新运行新版 F2A。');
      const result = await publishAep(packet, () => destination, { signal });
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      const failure = error as Error & {nodeId?: string};
      return { isError: true, content: [{
        type: 'text', text: failure.nodeId ? JSON.stringify({ error: failure.message, nodeId: failure.nodeId }) : failure.message,
      }] };
    }
  });
}
