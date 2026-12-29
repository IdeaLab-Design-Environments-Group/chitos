/** Enough of a reader to check the exported SVG and HTML: tags, attributes, text and nesting */
export interface SvgNode {
  tag: string;
  attributes: Record<string, string>;
  text: string;
  children: SvgNode[];
}

const decode = (s: string): string =>
  s.replace(/&(lt|gt|quot|amp|#39);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', amp: "&", "#39": "'" })[name]!);

export const readSvg = (source: string): SvgNode => readMarkup(source).children.find((n) => n.tag === "svg")!;

/** Throws when a tag is not closed */
export function readMarkup(source: string): SvgNode {
  const top: SvgNode = { tag: "", attributes: {}, text: "", children: [] };
  const open = [top];
  for (const [, close, tag, attributes, single, text] of source.replace(/^<!doctype html>|<style>[^<]*<\/style>/g, "").matchAll(/<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/g)) {
    const parent = open[open.length - 1]!;
    if (text !== undefined) parent.text += decode(text);
    else if (close) {
      if (open.pop()!.tag !== tag) throw new Error(`</${tag}> closes nothing`);
    } else {
      const node: SvgNode = { tag: tag!, attributes: {}, text: "", children: [] };
      for (const [, name, value] of attributes!.matchAll(/([\w:-]+)="([^"]*)"/g)) node.attributes[name!] = decode(value!);
      parent.children.push(node);
      if (!single) open.push(node);
    }
  }
  if (open.length !== 1) throw new Error(`<${open[open.length - 1]!.tag}> is not closed`);
  return top;
}

export const everyNode = (node: SvgNode): SvgNode[] => [node, ...node.children.flatMap(everyNode)];

export function layer(svg: SvgNode, id: string): SvgNode {
  const found = everyNode(svg).find((n) => n.tag === "g" && n.attributes.id === id);
  if (!found) throw new Error(`no layer ${id}`);
  return found;
}

export const texts = (node: SvgNode): string[] => everyNode(node).filter((n) => n.tag === "text").map((n) => n.text);

export const corners = (node: SvgNode): [number, number][] =>
  node.attributes.points!.trim().split(/\s+/).map((p) => p.split(",").map(Number) as [number, number]);
