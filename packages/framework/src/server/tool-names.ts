/**
 * The tool `ctx.useTool(name)` means. Agents name tools as they list them in `tools`: their own by
 * the name they gave, Kernova's built-in ones as `web-search`. The kernel keeps them under longer
 * IDs (`_kernova_built-in-tools_web-search`, a plugin's prefix), so the name is looked up: the exact
 * ID first, then the tool's name, then its short ID.
 */
export interface NamedTool { id: string; name: string }

/** A tool's ID without the kernel's prefix: `web-search` for `_kernova_built-in-tools_web-search` */
export const shortToolId = (id: string) => id.replace(/^.*built-in-tools[_:]/, '').replace(/^fw_(.+)[_:]\1$/, '$1');

export function toolIdFor(tools: NamedTool[], name: string): string {
  return (tools.find(t => t.id === name) ?? tools.find(t => t.name === name) ?? tools.find(t => shortToolId(t.id) === name))?.id ?? name;
}
