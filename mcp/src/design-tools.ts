// F2A enhanced Figma creation, styling, cloning and declarative tree tools.
//
// Overrides the upstream cursor-talk-to-figma tool wrappers for create_frame, create_rectangle,
// create_text, set_fill_color, set_stroke_color, and clone_node (keeping vendor/ untouched) so
// callers get fixed alpha handling, inline attributes, clone overrides, and declarative create_tree.

import {z} from 'zod';

type LooseServer = {tool: (...args: any[]) => any};
type SendCommand = (command: string, params?: Record<string, unknown>) => Promise<unknown>;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function jsonReply(value: unknown) {
  return {content: [{type: 'text', text: JSON.stringify(value)}]};
}

function failed(tool: string, error: unknown) {
  return {isError: true, content: [{type: 'text', text: `${tool}: ${describeError(error)}`}]};
}

const rgbaSchema = z.object({
  r: z.number().min(0).max(1).describe('Red component (0-1)'),
  g: z.number().min(0).max(1).describe('Green component (0-1)'),
  b: z.number().min(0).max(1).describe('Blue component (0-1)'),
  a: z.number().min(0).max(1).optional().describe('Alpha component (0-1; 0 is transparent)'),
});

const colorSchema = z.union([
  rgbaSchema,
  z.string().describe('Hex color (#RGB, #RRGGBB, or #RRGGBBAA)'),
]);

// Avoid z.tuple(): MCP SDK serializes Zod v4 via Draft-7 (`items: [...]` + `additionalItems`),
// which Draft 2020-12 / OpenAI tool schema validators reject because `items` must be an object/boolean.
const cornerRadiiArraySchema = z.array(z.number().min(0)).length(4);

const cornerRadiusSchema = z.union([
  z.number().min(0),
  cornerRadiiArraySchema,
  z.object({
    topLeft: z.number().min(0).optional(),
    topRight: z.number().min(0).optional(),
    bottomRight: z.number().min(0).optional(),
    bottomLeft: z.number().min(0).optional(),
  }),
]);

const paddingSchema = z.union([
  z.number().min(0),
  z.array(z.number().min(0)).min(1).max(4),
  z.object({
    top: z.number().min(0).optional(),
    right: z.number().min(0).optional(),
    bottom: z.number().min(0).optional(),
    left: z.number().min(0).optional(),
  }),
]);

export const OVERRIDDEN_UPSTREAM_TOOLS = new Set([
  'create_frame',
  'create_rectangle',
  'create_text',
  'set_corner_radius',
  'set_fill_color',
  'set_stroke_color',
  'clone_node',
]);

export function registerDesignTools(server: LooseServer, send: SendCommand): void {
  server.tool(
    'create_frame',
    'Create a frame in Figma with optional inline auto-layout, fills/strokes, cornerRadius, clipping, opacity and sizing. Appends to parentId before applying FILL/HUG sizing. Pass fills:[] or fillColor:null (or fillColor with a:0) for a transparent frame. Auto-layout padding defaults to 0.',
    {
      x: z.number().optional().describe('X position (default 0)'),
      y: z.number().optional().describe('Y position (default 0)'),
      width: z.number().optional().describe('Width of the frame (default 100)'),
      height: z.number().optional().describe('Height of the frame (default 100)'),
      name: z.string().optional().describe('Optional name for the frame'),
      parentId: z.string().optional().describe('Optional parent node ID to append the frame to'),
      index: z.number().int().min(0).optional().describe('Optional child index inside parent'),
      fillColor: colorSchema.nullable().optional().describe('Fill color in RGBA or #hex; pass null or a:0 for no fill'),
      fills: z.array(z.record(z.string(), z.unknown())).optional().describe('Explicit Figma fills array (pass [] for transparent frame)'),
      strokeColor: colorSchema.nullable().optional().describe('Stroke color in RGBA or #hex'),
      strokes: z.array(z.record(z.string(), z.unknown())).optional().describe('Explicit Figma strokes array'),
      strokeWeight: z.number().min(0).optional().describe('Stroke weight'),
      strokeAlign: z.enum(['INSIDE', 'OUTSIDE', 'CENTER']).optional().describe('Stroke alignment'),
      cornerRadius: cornerRadiusSchema.optional().describe('Uniform radius, [tl,tr,br,bl], or {topLeft,topRight,bottomRight,bottomLeft}'),
      clipsContent: z.boolean().optional().describe('Clip overflowing children (Figma default true)'),
      opacity: z.number().min(0).max(1).optional().describe('Layer opacity (0-1)'),
      blendMode: z.string().optional().describe('Blend mode'),
      visible: z.boolean().optional().describe('Layer visibility'),
      effects: z.array(z.record(z.string(), z.unknown())).optional().describe('Effects array (shadows/blurs)'),
      layoutMode: z.enum(['NONE', 'HORIZONTAL', 'VERTICAL']).optional().describe('Auto-layout mode'),
      layoutWrap: z.enum(['NO_WRAP', 'WRAP']).optional().describe('Auto-layout wrap mode'),
      padding: paddingSchema.optional().describe('Padding shorthand: number, [v,h], [t,r,b,l], or {top,right,bottom,left}'),
      paddingTop: z.number().min(0).optional().describe('Top padding (default 0)'),
      paddingRight: z.number().min(0).optional().describe('Right padding (default 0)'),
      paddingBottom: z.number().min(0).optional().describe('Bottom padding (default 0)'),
      paddingLeft: z.number().min(0).optional().describe('Left padding (default 0)'),
      primaryAxisAlignItems: z.enum(['MIN', 'MAX', 'CENTER', 'SPACE_BETWEEN']).optional().describe('Primary axis alignment'),
      counterAxisAlignItems: z.enum(['MIN', 'MAX', 'CENTER', 'BASELINE']).optional().describe('Counter axis alignment'),
      itemSpacing: z.number().optional().describe('Spacing between auto-layout children (default 0)'),
      counterAxisSpacing: z.number().optional().describe('Row/column gap when layoutWrap is WRAP'),
      layoutSizingHorizontal: z.enum(['FIXED', 'HUG', 'FILL']).optional().describe('Horizontal sizing (applied after appendChild so FILL works directly)'),
      layoutSizingVertical: z.enum(['FIXED', 'HUG', 'FILL']).optional().describe('Vertical sizing (applied after appendChild so FILL works directly)'),
      layoutAlign: z.enum(['INHERIT', 'STRETCH']).optional().describe('Child cross-axis alignment'),
      layoutGrow: z.number().min(0).optional().describe('Child flex grow'),
      layoutPositioning: z.enum(['AUTO', 'ABSOLUTE']).optional().describe('Auto-layout child positioning'),
    },
    async (args: Record<string, unknown>) => {
      try {
        const result = await send('create_frame', args) as {name: string; id: string};
        return {
          content: [{
            type: 'text',
            text: `Created frame "${result.name}" with ID: ${result.id}. Use the ID as the parentId to appendChild inside this frame.`,
          }],
        };
      } catch (error) {
        return failed('create_frame', error);
      }
    }
  );

  server.tool(
    'create_rectangle',
    'Create a rectangle in Figma with optional inline fills, strokes, cornerRadius, opacity and auto-layout sizing.',
    {
      x: z.number().optional().describe('X position (default 0)'),
      y: z.number().optional().describe('Y position (default 0)'),
      width: z.number().describe('Width of the rectangle'),
      height: z.number().describe('Height of the rectangle'),
      name: z.string().optional().describe('Optional name for the rectangle'),
      parentId: z.string().optional().describe('Optional parent node ID to append the rectangle to'),
      index: z.number().int().min(0).optional().describe('Optional child index inside parent'),
      fillColor: colorSchema.nullable().optional().describe('Fill color in RGBA or #hex; pass null or a:0 for no fill'),
      fills: z.array(z.record(z.string(), z.unknown())).optional().describe('Explicit Figma fills array'),
      strokeColor: colorSchema.nullable().optional().describe('Stroke color in RGBA or #hex'),
      strokes: z.array(z.record(z.string(), z.unknown())).optional().describe('Explicit Figma strokes array'),
      strokeWeight: z.number().min(0).optional().describe('Stroke weight'),
      strokeAlign: z.enum(['INSIDE', 'OUTSIDE', 'CENTER']).optional().describe('Stroke alignment'),
      cornerRadius: cornerRadiusSchema.optional().describe('Corner radius'),
      opacity: z.number().min(0).max(1).optional().describe('Layer opacity'),
      blendMode: z.string().optional().describe('Blend mode'),
      visible: z.boolean().optional().describe('Layer visibility'),
      effects: z.array(z.record(z.string(), z.unknown())).optional().describe('Effects array'),
      layoutSizingHorizontal: z.enum(['FIXED', 'HUG', 'FILL']).optional().describe('Horizontal sizing in auto-layout parent'),
      layoutSizingVertical: z.enum(['FIXED', 'HUG', 'FILL']).optional().describe('Vertical sizing in auto-layout parent'),
      layoutAlign: z.enum(['INHERIT', 'STRETCH']).optional().describe('Child cross-axis alignment'),
      layoutGrow: z.number().min(0).optional().describe('Child flex grow'),
      layoutPositioning: z.enum(['AUTO', 'ABSOLUTE']).optional().describe('Auto-layout child positioning'),
    },
    async (args: Record<string, unknown>) => {
      try {
        const result = await send('create_rectangle', args);
        return {
          content: [{type: 'text', text: `Created rectangle "${JSON.stringify(result)}"`}],
        };
      } catch (error) {
        return failed('create_rectangle', error);
      }
    }
  );

  server.tool(
    'create_text',
    'Create a text element in Figma with inline fontFamily/fontStyle/fontName, color, alignment, sizing and auto-layout child props. Awaits font loading and character assignment before returning.',
    {
      x: z.number().optional().describe('X position (default 0)'),
      y: z.number().optional().describe('Y position (default 0)'),
      text: z.string().describe('Text content'),
      fontFamily: z.string().optional().describe('Font family (default "Inter", e.g. "Noto Sans SC", "PingFang SC")'),
      fontStyle: z.string().optional().describe('Font style name (e.g. "Regular", "Medium", "Bold"); overrides fontWeight mapping'),
      fontName: z.object({family: z.string(), style: z.string().optional()}).optional().describe('Font family/style pair'),
      fontSize: z.number().positive().optional().describe('Font size (default 14, decimals allowed)'),
      fontWeight: z.number().optional().describe('Numeric font weight (100-900) used when fontStyle is omitted'),
      fontColor: colorSchema.nullable().optional().describe('Text color in RGBA or #hex (default black)'),
      color: colorSchema.nullable().optional().describe('Alias for fontColor'),
      fills: z.array(z.record(z.string(), z.unknown())).optional().describe('Explicit Figma fills array'),
      lineHeight: z.union([z.number(), z.literal('AUTO'), z.object({unit: z.enum(['PIXELS', 'PERCENT', 'AUTO']), value: z.number().optional()})]).optional().describe('Line height in px, "AUTO", or Figma LineHeight object'),
      letterSpacing: z.union([z.number(), z.object({unit: z.enum(['PIXELS', 'PERCENT']), value: z.number()})]).optional().describe('Letter spacing in px or Figma LetterSpacing object'),
      textAlignHorizontal: z.enum(['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED']).optional().describe('Horizontal text alignment'),
      textAlignVertical: z.enum(['TOP', 'CENTER', 'BOTTOM']).optional().describe('Vertical text alignment'),
      textAutoResize: z.enum(['NONE', 'WIDTH_AND_HEIGHT', 'HEIGHT', 'TRUNCATE']).optional().describe('Text box auto-resize behavior'),
      textCase: z.enum(['ORIGINAL', 'UPPER', 'LOWER', 'TITLE', 'SMALL_CAPS', 'SMALL_CAPS_FORCED']).optional().describe('Text casing'),
      textDecoration: z.enum(['NONE', 'UNDERLINE', 'STRIKETHROUGH']).optional().describe('Text decoration'),
      textTruncation: z.enum(['DISABLED', 'ENDING']).optional().describe('Ellipsis truncation'),
      maxLines: z.number().int().positive().nullable().optional().describe('Max visible lines when textTruncation is ENDING'),
      width: z.number().positive().optional().describe('Optional text box width'),
      height: z.number().positive().optional().describe('Optional text box height'),
      opacity: z.number().min(0).max(1).optional().describe('Layer opacity'),
      name: z.string().optional().describe('Layer name (defaults to text content)'),
      parentId: z.string().optional().describe('Optional parent node ID to append the text to'),
      index: z.number().int().min(0).optional().describe('Optional child index inside parent'),
      layoutSizingHorizontal: z.enum(['FIXED', 'HUG', 'FILL']).optional().describe('Horizontal sizing in auto-layout parent'),
      layoutSizingVertical: z.enum(['FIXED', 'HUG', 'FILL']).optional().describe('Vertical sizing in auto-layout parent'),
      layoutAlign: z.enum(['INHERIT', 'STRETCH']).optional().describe('Child cross-axis alignment'),
      layoutGrow: z.number().min(0).optional().describe('Child flex grow'),
      layoutPositioning: z.enum(['AUTO', 'ABSOLUTE']).optional().describe('Auto-layout child positioning'),
    },
    async (args: Record<string, unknown>) => {
      try {
        const result = await send('create_text', args) as {name: string; id: string; characters: string; width: number; height: number};
        return {
          content: [{
            type: 'text',
            text: `Created text "${result.name}" with ID: ${result.id} (${result.width}x${result.height}, characters: ${JSON.stringify(result.characters)})`,
          }],
        };
      } catch (error) {
        return failed('create_text', error);
      }
    }
  );

  server.tool(
    'set_corner_radius',
    'Set uniform or per-corner radius on a Figma node. Safely handles partial corners (figma.mixed) without crashing postMessage.',
    {
      nodeId: z.string().describe('The ID of the node to modify'),
      radius: z.union([
        z.number().min(0),
        cornerRadiiArraySchema,
      ]).optional().describe('Corner radius value or [topLeft, topRight, bottomRight, bottomLeft]'),
      corners: z.array(z.boolean()).length(4).optional().describe('Optional array of 4 booleans [topLeft, topRight, bottomRight, bottomLeft] selecting corners to round'),
      topLeftRadius: z.number().min(0).optional().describe('Optional explicit top-left radius'),
      topRightRadius: z.number().min(0).optional().describe('Optional explicit top-right radius'),
      bottomRightRadius: z.number().min(0).optional().describe('Optional explicit bottom-right radius'),
      bottomLeftRadius: z.number().min(0).optional().describe('Optional explicit bottom-left radius'),
    },
    async (args: Record<string, unknown>) => {
      try {
        const result = await send('set_corner_radius', args) as {name: string; cornerRadius?: unknown};
        return {
          content: [{
            type: 'text',
            text: `Set corner radius of node "${result.name}" (${JSON.stringify(result)})`,
          }],
        };
      } catch (error) {
        return failed('set_corner_radius', error);
      }
    }
  );

  server.tool(
    'set_fill_color',
    'Set a solid fill color on a Figma node (preserves alpha 0 cleanly).',
    {
      nodeId: z.string().describe('The ID of the node to modify'),
      r: z.number().min(0).max(1).describe('Red component (0-1)'),
      g: z.number().min(0).max(1).describe('Green component (0-1)'),
      b: z.number().min(0).max(1).describe('Blue component (0-1)'),
      a: z.number().min(0).max(1).optional().describe('Alpha component (0-1, default 1; 0 is preserved)'),
    },
    async ({nodeId, r, g, b, a}: any) => {
      try {
        const alpha = a !== undefined ? a : 1;
        const result = await send('set_fill_color', {nodeId, color: {r, g, b, a: alpha}}) as {name: string};
        return {
          content: [{type: 'text', text: `Set fill color of node "${result.name}" to RGBA(${r}, ${g}, ${b}, ${alpha})`}],
        };
      } catch (error) {
        return failed('set_fill_color', error);
      }
    }
  );

  server.tool(
    'set_stroke_color',
    'Set a solid stroke color and weight on a Figma node (preserves alpha 0 and weight 0 cleanly).',
    {
      nodeId: z.string().describe('The ID of the node to modify'),
      r: z.number().min(0).max(1).describe('Red component (0-1)'),
      g: z.number().min(0).max(1).describe('Green component (0-1)'),
      b: z.number().min(0).max(1).describe('Blue component (0-1)'),
      a: z.number().min(0).max(1).optional().describe('Alpha component (0-1, default 1; 0 is preserved)'),
      weight: z.number().min(0).optional().describe('Stroke weight (default 1)'),
    },
    async ({nodeId, r, g, b, a, weight}: any) => {
      try {
        const alpha = a !== undefined ? a : 1;
        const strokeWeight = weight !== undefined ? weight : 1;
        const result = await send('set_stroke_color', {nodeId, color: {r, g, b, a: alpha}, weight: strokeWeight}) as {name: string};
        return {
          content: [{type: 'text', text: `Set stroke color of node "${result.name}" to RGBA(${r}, ${g}, ${b}, ${alpha}) with weight ${strokeWeight}`}],
        };
      } catch (error) {
        return failed('set_stroke_color', error);
      }
    }
  );

  server.tool(
    'clone_node',
    'Clone an existing node in Figma, optionally renaming, reparenting, positioning, returning a child name->id map, and applying lightweight descendant overrides in one call. In overrides, keys match descendant layer names or relative paths ("Parent/Child"); string values replace TEXT characters (auto-loading fonts), and object values support {text/characters, visible, opacity, fillColor/fills, strokeColor/strokes, fontSize, name}. Returns JSON {id, nodeId, name, x, y, width, height, parentId, appliedOverrides?, unmatchedOverrides?, children?, descendants?}.',
    {
      nodeId: z.string().describe('The ID of the node to clone'),
      x: z.number().optional().describe('New X position for the clone'),
      y: z.number().optional().describe('New Y position for the clone'),
      name: z.string().optional().describe('Optional new name for the cloned root'),
      parentId: z.string().optional().describe('Optional parent node ID (defaults to original parent)'),
      index: z.number().int().min(0).optional().describe('Optional child index in parent'),
      overrides: z.record(
        z.string(),
        z.union([z.string(), z.record(z.string(), z.unknown())])
      ).optional().describe('Map of descendant name or "Parent/Child" path -> new text string or {text, visible, opacity, fillColor, fills, strokeColor, strokes, fontSize, name}'),
      includeChildren: z.boolean().optional().describe('Return children name->id map and descendants list (default false)'),
    },
    async (args: Record<string, unknown>) => {
      try {
        return jsonReply(await send('clone_node', args));
      } catch (error) {
        return failed('clone_node', error);
      }
    }
  );

  server.tool(
    'create_tree',
    'Declaratively create a whole nested UI subtree (FRAME/TEXT/RECTANGLE/ELLIPSE/LINE/POLYGON/STAR/VECTOR/SVG/INSTANCE/GROUP) in one round trip. Pre-validates and loads all fonts upfront before creating any node, and automatically removes the root on error so no partial leftovers remain. Inside create_tree, FRAME defaults to transparent (fills:[]) and padding 0, and supports inline layoutMode, padding (number | [v,h] | [t,r,b,l]), itemSpacing, fills/fillColor (RGBA or #hex), strokes/strokeColor, cornerRadius, effects, fontFamily/fontStyle, layoutSizingHorizontal/Vertical (applied after appendChild), ref tags, and recursive children. Returns JSON {ok, id, nodeId, name, type, count, refs?, nodes?}.',
    {
      tree: z.record(z.string(), z.unknown()).describe('Root node spec with optional recursive children array'),
      parentId: z.string().optional().describe('Parent node ID to append the created root into (defaults to current page)'),
      index: z.number().int().min(0).optional().describe('Optional insertion index in parent'),
      includeMap: z.boolean().optional().describe('Include full list of all created nodes {id, name, path, type} (default false; nodes with `ref` are always returned in `refs`)'),
    },
    async (args: Record<string, unknown>) => {
      try {
        return jsonReply(await send('create_tree', args));
      } catch (error) {
        return failed('create_tree', error);
      }
    }
  );
}
