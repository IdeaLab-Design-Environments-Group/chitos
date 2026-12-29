type Listener = (event: any) => void;

class MockTarget {
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((one) => one !== listener));
  }

  dispatch(type: string, event: any = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

/** An element without layout. Its textContent is only the text directly in it; client coordinates are those of the drawing. */
export class MockElement extends MockTarget {
  readonly children: MockElement[] = [];
  readonly attributes: Record<string, string> = {};
  parent: MockElement | null = null;
  textContent = "";
  hidden = false;
  disabled = false;
  id = "";
  type = "";
  title = "";
  value = "";
  readonly style: any = { setProperty(name: string, value: string) { this[name] = value; } };
  readonly dataset: Record<string, string> = new Proxy({}, {
    get: (_, key) => (typeof key === "string" ? this.attributes[dataName(key)] : undefined),
    set: (_, key: string, value: string) => {
      this.attributes[dataName(key)] = value;
      return true;
    },
  });
  readonly classList = {
    contains: (name: string): boolean => this.classes().includes(name),
    add: (...names: string[]): void => void (this.className = [...new Set([...this.classes(), ...names])].join(" ")),
    remove: (...names: string[]): void => void (this.className = this.classes().filter((one) => !names.includes(one)).join(" ")),
    toggle: (name: string, on = !this.classes().includes(name)): boolean => {
      this.classList[on ? "add" : "remove"](name);
      return on;
    },
  };

  constructor(readonly tagName: string) {
    super();
  }

  private classes(): string[] {
    return this.className.split(/\s+/).filter(Boolean);
  }

  get className(): string {
    return this.attributes.class ?? "";
  }

  set className(value: string) {
    this.attributes.class = value;
  }

  set innerHTML(_: string) {
    this.children.length = 0;
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  removeAttribute(name: string): void {
    delete this.attributes[name];
  }

  append(...nodes: any[]): void {
    this.insert(this.children.length, nodes);
  }

  prepend(...nodes: any[]): void {
    this.insert(0, nodes);
  }

  appendChild(node: MockElement): MockElement {
    this.append(node);
    return node;
  }

  before(node: MockElement): void {
    this.parent?.insert(this.parent.children.indexOf(this), [node]);
  }

  after(node: MockElement): void {
    this.parent?.insert(this.parent.children.indexOf(this) + 1, [node]);
  }

  remove(): void {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }

  private insert(at: number, nodes: (MockElement | string)[]): void {
    const elements = nodes.filter((node) => node instanceof MockElement);
    for (const node of elements) node.parent = this;
    this.children.splice(at, 0, ...elements);
    this.textContent += nodes.filter((node) => typeof node === "string").join("");
  }

  contains(node: unknown): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }

  matches(selector: string): boolean {
    return selector.split(",").some((one) => one.match(/:not\([^)]*\)|:[\w-]+|\.[\w-]+|\[[^\]]*\]|[\w-]+/g)!.every((part) => this.is(part)));
  }

  private is(part: string): boolean {
    if (part.startsWith(":not(")) return !this.is(part.slice(5, -1));
    if (part === ":disabled") return this.disabled;
    if (part === ":focus-visible") return true;
    if (part.startsWith(".")) return this.classes().includes(part.slice(1));
    const [, name, value] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(part) ?? [];
    if (name === undefined) return this.tagName === part;
    return value === undefined ? name in this.attributes : this.attributes[name] === value;
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  click(): void {
    this.dispatch("click", { target: this });
  }

  focus(): void {
    const doc = document as unknown as MockDocument;
    const last = doc.activeElement;
    if (this.disabled || last === this) return;
    doc.activeElement = this;
    last.dispatch("blur");
    this.dispatch("focus");
  }

  getClientRects(): object[] {
    return this.hidden || (this.parent && this.parent.getClientRects().length === 0) ? [] : [{}];
  }

  getBoundingClientRect(): object {
    return { left: 0, top: 0, width: 1000, height: 500 };
  }

  getScreenCTM(): object {
    return { inverse: () => ({ a: 1 }) };
  }

  createSVGPoint(): object {
    const point = { x: 0, y: 0, matrixTransform: () => ({ x: point.x, y: point.y }) };
    return point;
  }

  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  hasPointerCapture(): boolean {
    return false;
  }
}

const dataName = (key: string): string => `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

export class MockDocument extends MockTarget {
  readonly body = new MockElement("body");
  activeElement = this.body;

  createElement(tag: string): MockElement {
    return new MockElement(tag);
  }

  getElementById(id: string): MockElement | null {
    const inside = (node: MockElement): MockElement | null => (node.id === id ? node : node.children.reduce<MockElement | null>((found, child) => found ?? inside(child), null));
    return inside(this.body);
  }
}

export function installDom(): { document: MockDocument; window: MockTarget } {
  const document = new MockDocument();
  const window = new MockTarget();
  Object.assign(globalThis, { document, window });
  return { document, window };
}

export function childrenByClass(root: MockElement, className: string): MockElement[] {
  return [...(root.classList.contains(className) ? [root] : []), ...root.querySelectorAll(`.${className}`)];
}
