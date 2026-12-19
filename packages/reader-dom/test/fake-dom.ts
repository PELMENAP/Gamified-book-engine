export class FakeClassList {
  private readonly set = new Set<string>()

  add(...tokens: string[]): void {
    for (const token of tokens) {
      if (token.length > 0) this.set.add(token)
    }
  }

  remove(...tokens: string[]): void {
    for (const token of tokens) this.set.delete(token)
  }

  contains(token: string): boolean {
    return this.set.has(token)
  }

  values(): string[] {
    return Array.from(this.set)
  }
}

export class FakeNode {
  readonly nodeType: number
  childNodes: FakeNode[] = []
  parentNode: FakeNode | null = null

  constructor(nodeType: number) {
    this.nodeType = nodeType
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null
  }

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('')
  }

  insertBefore(node: FakeNode, ref: FakeNode | null): FakeNode {
    if (ref === null) return this.appendChild(node)
    if (node.parentNode !== null) {
      const oldIdx = node.parentNode.childNodes.indexOf(node)
      if (oldIdx >= 0) node.parentNode.childNodes.splice(oldIdx, 1)
    }
    const idx = this.childNodes.indexOf(ref)
    if (idx < 0) return this.appendChild(node)
    node.parentNode = this
    this.childNodes.splice(idx, 0, node)
    return node
  }

  removeChild(node: FakeNode): FakeNode {
    const idx = this.childNodes.indexOf(node)
    if (idx >= 0) {
      this.childNodes.splice(idx, 1)
      node.parentNode = null
    }
    return node
  }

  appendChild(node: FakeNode): FakeNode {
    if (node.nodeType === 11) {
      const items = node.childNodes.slice()
      node.childNodes.length = 0
      for (const item of items) this.appendChild(item)
      return node
    }
    if (node.parentNode !== null) {
      const idx = node.parentNode.childNodes.indexOf(node)
      if (idx >= 0) node.parentNode.childNodes.splice(idx, 1)
    }
    node.parentNode = this
    this.childNodes.push(node)
    return node
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes.length = 0
    for (const node of nodes) this.appendChild(node)
  }
}

export class FakeText extends FakeNode {
  data: string

  constructor(data: string) {
    super(3)
    this.data = data
  }

  override get textContent(): string {
    return this.data
  }
}

export class FakeFragment extends FakeNode {
  constructor() {
    super(11)
  }
}

export class FakeElement extends FakeNode {
  readonly tagName: string
  readonly classList = new FakeClassList()
  readonly attributes = new Map<string, string>()
  scrollTop = 0
  rectTop = 0
  rectHeight = 40
  appendCalls = 0
  scrollToCalls: { top: number; behavior?: string }[] = []
  focusCalls = 0
  private readonly listeners = new Map<string, Set<EventListener>>()

  constructor(tagName: string) {
    super(1)
    this.tagName = tagName.toUpperCase()
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((n): n is FakeElement => n.nodeType === 1)
  }

  get className(): string {
    return this.classList.values().join(' ')
  }

  set className(value: string) {
    for (const existing of this.classList.values()) this.classList.remove(existing)
    for (const token of value.split(/\s+/)) {
      if (token.length > 0) this.classList.add(token)
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
    if (name === 'class') this.className = value
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type)
    if (set === undefined) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const evt = { preventDefault: () => undefined, ...event } as unknown as Event
    for (const listener of this.listeners.get(type) ?? []) listener(evt)
  }

  focus(): void {
    this.focusCalls++
  }

  scrollIntoView(): void {
    this.scrollToCalls.push({ top: this.rectTop })
  }

  override appendChild(node: FakeNode): FakeNode {
    this.appendCalls++
    if (node.nodeType === 11) {
      const items = node.childNodes.slice()
      node.childNodes.length = 0
      for (const item of items) super.appendChild(item)
      return node
    }
    return super.appendChild(node)
  }

  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number; width: number; height: number } {
    return {
      top: this.rectTop,
      bottom: this.rectTop + this.rectHeight,
      left: 0,
      right: 360,
      width: 360,
      height: this.rectHeight,
    }
  }

  scrollTo(options: { top: number; behavior?: string }): void {
    this.scrollToCalls.push(options)
    this.scrollTop = options.top
  }
}

export class FakeDocument {
  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName)
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text)
  }

  createDocumentFragment(): FakeFragment {
    return new FakeFragment()
  }
}

export class FakeEventTarget {
  private readonly listeners = new Map<string, Set<EventListener>>()

  addEventListener(type: string, listener: EventListener): void {
    let set = this.listeners.get(type)
    if (set === undefined) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const evt = { preventDefault: () => undefined, ...event } as unknown as Event
    for (const listener of this.listeners.get(type) ?? []) listener(evt)
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0
  }
}

export function asDocument(fake: FakeDocument): Document {
  return fake as unknown as Document
}

export function asElement(fake: FakeElement): HTMLElement {
  return fake as unknown as HTMLElement
}
