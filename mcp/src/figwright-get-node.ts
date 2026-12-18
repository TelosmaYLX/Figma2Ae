import {z} from 'zod';

import {getNodeTool} from '../vendor/figwright/packages/mcp/src/tools/get-node.js';
import {TimeSlice} from '../vendor/figwright/packages/plugin/src/cooperative.js';
import type {SandboxToolHandler} from '../vendor/figwright/packages/plugin/src/dispatcher.js';
import {createGetNodeHandler} from '../vendor/figwright/packages/plugin/src/handlers/get-node.js';
import {serializeFlatSync} from '../vendor/figwright/packages/plugin/src/serializer.js';

export const getNodeWithOptionsTool = {
  ...getNodeTool,
  description:
    'Return one node by id with its subtree. By default returns full fidelity (identical to upstream get_node). ' +
    'Pass compact:true for a lightweight layout/text inspection view (id, name, type, x/y/width/height, characters, fontSize/fontName, auto-layout, cornerRadius, children) ' +
    'without paints/effects/variables; pass depth (0 = node only) to cap recursion; or pass fields (e.g. ["x","y","width","height","characters","layout","fills"]) to project specific properties.',
  inputSchema: getNodeTool.inputSchema.extend({
    compact: z.boolean().optional().describe('Return lightweight layout/text view without paints, effects, or variable bindings'),
    depth: z.number().int().min(0).optional().describe('Maximum child depth to include (0 = node only, no children)'),
    fields: z.array(z.string()).min(1).optional().describe('Specific fields to include per node (id, name, type, and children/childCount/truncated are always preserved)'),
  }),
};

const isSceneNode = (node: BaseNode): node is SceneNode =>
  node.type !== 'DOCUMENT' && node.type !== 'PAGE';

function readCompactNode(node: SceneNode, mixed: symbol): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: node.id,
    name: node.name,
    type: node.type,
  };
  if (node.visible === false) out.visible = false;
  if (node.locked === true) out.locked = true;
  if ('x' in node) out.x = node.x;
  if ('y' in node) out.y = node.y;
  if ('width' in node) out.width = node.width;
  if ('height' in node) out.height = node.height;
  if ('opacity' in node && typeof node.opacity === 'number' && node.opacity !== 1) out.opacity = node.opacity;
  if ('clipsContent' in node && typeof node.clipsContent === 'boolean') out.clipsContent = node.clipsContent;

  if ('cornerRadius' in node) {
    const cr = (node as {cornerRadius?: unknown}).cornerRadius;
    if (cr === mixed) {
      out.cornerRadius = 'mixed';
      if ('topLeftRadius' in node) {
        const r = node as {topLeftRadius: number; topRightRadius: number; bottomRightRadius: number; bottomLeftRadius: number};
        out.cornerRadii = [r.topLeftRadius, r.topRightRadius, r.bottomRightRadius, r.bottomLeftRadius];
      }
    } else if (typeof cr === 'number' && cr !== 0) {
      out.cornerRadius = cr;
    }
  }

  if ('layoutMode' in node) {
    const frame = node as FrameNode;
    if (frame.layoutMode && frame.layoutMode !== 'NONE') {
      const layout: Record<string, unknown> = {
        mode: frame.layoutMode,
        itemSpacing: frame.itemSpacing,
        primaryAxisAlignItems: frame.primaryAxisAlignItems,
        counterAxisAlignItems: frame.counterAxisAlignItems,
      };
      if (frame.paddingTop || frame.paddingRight || frame.paddingBottom || frame.paddingLeft) {
        layout.padding = {
          top: frame.paddingTop,
          right: frame.paddingRight,
          bottom: frame.paddingBottom,
          left: frame.paddingLeft,
        };
      }
      if ('layoutWrap' in frame && frame.layoutWrap && frame.layoutWrap !== 'NO_WRAP') {
        layout.wrap = frame.layoutWrap;
      }
      out.layout = layout;
    }
  }

  if ('layoutSizingHorizontal' in node) {
    const sized = node as {layoutSizingHorizontal?: string; layoutSizingVertical?: string};
    if (sized.layoutSizingHorizontal && sized.layoutSizingHorizontal !== 'FIXED') {
      out.layoutSizingHorizontal = sized.layoutSizingHorizontal;
    }
    if (sized.layoutSizingVertical && sized.layoutSizingVertical !== 'FIXED') {
      out.layoutSizingVertical = sized.layoutSizingVertical;
    }
  }
  if ('layoutPositioning' in node && (node as {layoutPositioning?: string}).layoutPositioning === 'ABSOLUTE') {
    out.layoutPositioning = 'ABSOLUTE';
  }

  if (node.type === 'TEXT') {
    const text = node as TextNode;
    out.characters = text.characters;
    out.fontSize = text.fontSize === mixed ? 'mixed' : text.fontSize;
    out.fontName = text.fontName === mixed ? 'mixed' : text.fontName;
    if (text.textAlignHorizontal && text.textAlignHorizontal !== 'LEFT') {
      out.textAlignHorizontal = text.textAlignHorizontal;
    }
    if (text.textAutoResize && text.textAutoResize !== 'WIDTH_AND_HEIGHT') {
      out.textAutoResize = text.textAutoResize;
    }
  }

  return out;
}

function projectFields(flat: Record<string, unknown>, fieldSet: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: flat.id,
    name: flat.name,
    type: flat.type,
  };
  for (const key of fieldSet) {
    if (key === 'id' || key === 'name' || key === 'type' || key === 'children') continue;
    if (key === 'text' && flat.characters !== undefined) {
      out.characters = flat.characters;
      continue;
    }
    if (flat[key] !== undefined) out[key] = flat[key];
  }
  return out;
}

export const createGetNodeWithOptionsHandler = (figmaCtx: typeof figma): SandboxToolHandler => {
  const upstream = createGetNodeHandler(figmaCtx);
  return async params => {
    const p = (params ?? {}) as {
      nodeId?: unknown;
      compact?: unknown;
      depth?: unknown;
      fields?: unknown;
    };
    const hasCompact = p.compact === true;
    const hasDepth = typeof p.depth === 'number' && Number.isFinite(p.depth);
    const hasFields = Array.isArray(p.fields) && p.fields.length > 0;
    if (!hasCompact && !hasDepth && !hasFields) {
      return upstream(params);
    }

    if (typeof p.nodeId !== 'string') {
      throw new TypeError('get_node: nodeId must be a string');
    }
    if (p.depth !== undefined && (typeof p.depth !== 'number' || !Number.isInteger(p.depth) || p.depth < 0)) {
      throw new TypeError('get_node: depth must be a non-negative integer');
    }
    const maxDepth = hasDepth ? (p.depth as number) : -1;
    const fieldSet = hasFields ? new Set((p.fields as unknown[]).map(String)) : null;

    const root = await figmaCtx.getNodeByIdAsync(p.nodeId);
    if (root === null || !isSceneNode(root)) return {node: null};

    const slice = new TimeSlice();
    const walk = async (node: SceneNode, remainingDepth: number): Promise<Record<string, unknown>> => {
      if (slice.due()) await slice.yield();
      let entry: Record<string, unknown>;
      if (hasCompact && !fieldSet) {
        entry = readCompactNode(node, figmaCtx.mixed);
      } else if (hasCompact && fieldSet) {
        entry = projectFields(readCompactNode(node, figmaCtx.mixed), fieldSet);
      } else {
        const flat = serializeFlatSync(node) as unknown as Record<string, unknown>;
        entry = fieldSet ? projectFields(flat, fieldSet) : {...flat};
      }

      if ('children' in node) {
        const kids = (node as SceneNode & {children: readonly SceneNode[]}).children;
        if (kids.length > 0) {
          if (remainingDepth === 0) {
            entry.childCount = kids.length;
            entry.truncated = true;
          } else {
            const nextDepth = remainingDepth < 0 ? -1 : remainingDepth - 1;
            const serializedKids: Record<string, unknown>[] = [];
            for (const kid of kids) {
              serializedKids.push(await walk(kid, nextDepth));
            }
            entry.children = serializedKids;
          }
        }
      }
      return entry;
    };

    return {node: await walk(root, maxDepth)};
  };
};
