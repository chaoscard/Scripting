/**
 * Lightweight, zero-dependency HTML tokenizer & DOM tree parser for Scripting's JS runtime
 * (no browser DOMParser available). Built specifically for reliable E-Hentai / ExHentai HTML parsing.
 */

export interface HtmlNode {
  type: "element" | "text"
  tag?: string
  attrs?: Record<string, string>
  text?: string
  children?: HtmlNode[]
  parent?: HtmlNode | null
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
])

const RAW_TEXT_TAGS = new Set(["script", "style", "textarea", "title"])

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  laquo: "\u00AB",
  raquo: "\u00BB",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201C",
  rdquo: "\u201D",
  bull: "\u2022",
  middot: "\u00B7",
  times: "\u00D7",
  divide: "\u00F7",
  yen: "\u00A5",
  euro: "\u20AC",
  pound: "\u00A3",
  hearts: "\u2665",
  starf: "\u2605",
  star: "\u2606",
}

/**
 * Single-pass HTML entity decoder (numeric decimal, hex, and common named entities).
 * Never rescans decoded substitutions (so `&#38;lt;` becomes `&lt;`, not `<`).
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || input.indexOf("&") === -1) return input
  return input.replace(
    /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec !== undefined) {
        const code = parseInt(dec, 10)
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code)
          } catch {
            return match
          }
        }
        return match
      }
      if (hex !== undefined) {
        const code = parseInt(hex, 16)
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code)
          } catch {
            return match
          }
        }
        return match
      }
      if (named !== undefined) {
        const mapped = NAMED_ENTITIES[named] ?? NAMED_ENTITIES[named.toLowerCase()]
        if (mapped !== undefined) return mapped
      }
      return match
    }
  )
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const len = raw.length
  let i = 0

  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i++
    if (i >= len || raw[i] === "/") break

    const nameStart = i
    while (i < len && !/[\s=/>]/.test(raw[i])) i++
    const name = raw.slice(nameStart, i).toLowerCase()
    if (!name) {
      i++
      continue
    }

    while (i < len && /\s/.test(raw[i])) i++
    if (i < len && raw[i] === "=") {
      i++
      while (i < len && /\s/.test(raw[i])) i++
      let value = ""
      if (i < len && (raw[i] === '"' || raw[i] === "'")) {
        const quote = raw[i++]
        const valStart = i
        while (i < len && raw[i] !== quote) i++
        value = decodeHtmlEntities(raw.slice(valStart, i))
        if (i < len && raw[i] === quote) i++
      } else {
        const valStart = i
        while (i < len && !/[\s>]/.test(raw[i])) i++
        value = decodeHtmlEntities(raw.slice(valStart, i))
      }
      attrs[name] = value
    } else {
      // Boolean attribute (e.g. `selected`, `checked`, `disabled`)
      attrs[name] = name
    }
  }
  return attrs
}

/**
 * Find the closing `>` of a tag while ignoring `>` inside quoted attribute values.
 */
function findTagEnd(html: string, start: number): number {
  const len = html.length
  let i = start
  let quote: string | null = null
  while (i < len) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = null
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === ">") {
        return i
      }
    }
    i++
  }
  return -1
}

/**
 * Parse an HTML string into a lightweight tree of `HtmlNode`s.
 */
export function parseHtml(html: string): HtmlNode {
  const root: HtmlNode = {
    type: "element",
    tag: "#document",
    attrs: {},
    children: [],
    parent: null,
  }
  const stack: HtmlNode[] = [root]
  const len = html.length
  let i = 0

  const appendChild = (parent: HtmlNode, child: HtmlNode) => {
    child.parent = parent
    if (!parent.children) parent.children = []
    parent.children.push(child)
  }

  while (i < len) {
    const lt = html.indexOf("<", i)
    if (lt === -1) {
      if (i < len) {
        const text = decodeHtmlEntities(html.slice(i))
        if (text.length > 0) {
          appendChild(stack[stack.length - 1], { type: "text", text })
        }
      }
      break
    }

    if (lt > i) {
      const text = decodeHtmlEntities(html.slice(i, lt))
      if (text.length > 0) {
        appendChild(stack[stack.length - 1], { type: "text", text })
      }
    }

    // Comment <!-- ... -->
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4)
      i = end === -1 ? len : end + 3
      continue
    }

    // DOCTYPE or processing instruction <! ... > / <? ... >
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const end = html.indexOf(">", lt + 2)
      i = end === -1 ? len : end + 1
      continue
    }

    // Closing tag </tag>
    if (html[lt + 1] === "/") {
      const gt = html.indexOf(">", lt + 2)
      if (gt === -1) {
        i = len
        break
      }
      const closeTag = html.slice(lt + 2, gt).trim().toLowerCase()
      // Unwind stack up to matching open tag (if present)
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s
          break
        }
      }
      i = gt + 1
      continue
    }

    // Opening tag <tag ...>
    const gt = findTagEnd(html, lt + 1)
    if (gt === -1) {
      // Malformed trailing `<`, treat as text
      appendChild(stack[stack.length - 1], {
        type: "text",
        text: decodeHtmlEntities(html.slice(lt)),
      })
      break
    }

    const inner = html.slice(lt + 1, gt)
    const tagMatch = inner.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/)
    if (!tagMatch) {
      // Literal `<` not starting a tag (e.g. `< 5`)
      appendChild(stack[stack.length - 1], { type: "text", text: "<" })
      i = lt + 1
      continue
    }

    const tagName = tagMatch[1].toLowerCase()
    const rawAttrPart = inner.slice(tagMatch[0].length)
    const selfClosing = /\/\s*$/.test(rawAttrPart) || VOID_TAGS.has(tagName)
    const attrs = rawAttrPart.trim() ? parseAttributes(rawAttrPart) : {}

    // Implicit close rules for common E-Hentai table/list elements when authors omit closing tags
    const currentTop = stack[stack.length - 1]
    if (
      (tagName === "td" || tagName === "th") &&
      (currentTop.tag === "td" || currentTop.tag === "th")
    ) {
      stack.pop()
    } else if (tagName === "tr") {
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === "table") break
        if (stack[s].tag === "tr") {
          stack.length = s
          break
        }
      }
    } else if (tagName === "option" && currentTop.tag === "option") {
      stack.pop()
    } else if (tagName === "p" && currentTop.tag === "p") {
      stack.pop()
    }

    const element: HtmlNode = {
      type: "element",
      tag: tagName,
      attrs,
      children: [],
      parent: null,
    }
    appendChild(stack[stack.length - 1], element)
    i = gt + 1

    if (!selfClosing) {
      if (RAW_TEXT_TAGS.has(tagName)) {
        const closeRe = new RegExp(`</${tagName}\\s*>`, "i")
        const rest = html.slice(i)
        const closeMatch = closeRe.exec(rest)
        if (closeMatch) {
          const rawContent = rest.slice(0, closeMatch.index)
          if (rawContent.length > 0) {
            appendChild(element, {
              type: "text",
              text: tagName === "textarea" || tagName === "title"
                ? decodeHtmlEntities(rawContent)
                : rawContent,
            })
          }
          i += closeMatch.index + closeMatch[0].length
        } else {
          const rawContent = rest
          if (rawContent.length > 0) {
            appendChild(element, {
              type: "text",
              text: tagName === "textarea" || tagName === "title"
                ? decodeHtmlEntities(rawContent)
                : rawContent,
            })
          }
          i = len
        }
      } else {
        stack.push(element)
      }
    }
  }

  return root
}

// ── Query & Traversal Helpers ─────────────────────────────────────────────────

export function getAttr(node: HtmlNode | null | undefined, name: string): string | undefined {
  if (!node || node.type !== "element" || !node.attrs) return undefined
  return node.attrs[name.toLowerCase()]
}

export function getClasses(node: HtmlNode | null | undefined): string[] {
  const cls = getAttr(node, "class")
  if (!cls) return []
  return cls.trim().split(/\s+/).filter(Boolean)
}

export function hasClass(node: HtmlNode | null | undefined, className: string): boolean {
  const cls = getAttr(node, "class")
  if (!cls) return false
  return cls.trim().split(/\s+/).includes(className)
}

export function textContent(node: HtmlNode | null | undefined): string {
  if (!node) return ""
  if (node.type === "text") return node.text ?? ""
  if (!node.children || node.children.length === 0) return ""
  let out = ""
  for (const child of node.children) {
    out += textContent(child)
  }
  return out
}

export function trimmedText(node: HtmlNode | null | undefined): string {
  return textContent(node).replace(/\u00A0/g, " ").trim()
}

export function childElements(node: HtmlNode | null | undefined): HtmlNode[] {
  if (!node?.children) return []
  return node.children.filter((c) => c.type === "element")
}

export function nextElementSibling(node: HtmlNode | null | undefined): HtmlNode | null {
  const parent = node?.parent
  if (!parent?.children) return null
  const idx = parent.children.indexOf(node!)
  if (idx < 0) return null
  for (let i = idx + 1; i < parent.children.length; i++) {
    if (parent.children[i].type === "element") return parent.children[i]
  }
  return null
}

export function findAll(
  root: HtmlNode | null | undefined,
  predicate: (el: HtmlNode) => boolean
): HtmlNode[] {
  const results: HtmlNode[] = []
  if (!root) return results

  const visit = (node: HtmlNode) => {
    if (node.type === "element" && node !== root && predicate(node)) {
      results.push(node)
    }
    if (node.children) {
      for (const child of node.children) {
        if (child.type === "element") visit(child)
      }
    }
  }
  visit(root)
  return results
}

export function findFirst(
  root: HtmlNode | null | undefined,
  predicate: (el: HtmlNode) => boolean
): HtmlNode | null {
  if (!root) return null
  const stack: HtmlNode[] = []
  if (root.children) {
    for (let i = root.children.length - 1; i >= 0; i--) {
      if (root.children[i].type === "element") stack.push(root.children[i])
    }
  }
  while (stack.length > 0) {
    const cur = stack.pop()!
    if (predicate(cur)) return cur
    if (cur.children) {
      for (let i = cur.children.length - 1; i >= 0; i--) {
        if (cur.children[i].type === "element") stack.push(cur.children[i])
      }
    }
  }
  return null
}

export function findById(root: HtmlNode | null | undefined, id: string): HtmlNode | null {
  return findFirst(root, (el) => getAttr(el, "id") === id)
}

export const findFirstById = findById

export function findByTag(root: HtmlNode | null | undefined, tag: string): HtmlNode[] {
  const target = tag.toLowerCase()
  return findAll(root, (el) => el.tag === target)
}

export function findFirstByTag(root: HtmlNode | null | undefined, tag: string): HtmlNode | null {
  const target = tag.toLowerCase()
  return findFirst(root, (el) => el.tag === target)
}

export function findByClass(
  root: HtmlNode | null | undefined,
  className: string,
  tag?: string
): HtmlNode[] {
  const targetTag = tag?.toLowerCase()
  return findAll(root, (el) => {
    if (targetTag && el.tag !== targetTag) return false
    return hasClass(el, className)
  })
}

export function findFirstByClass(
  root: HtmlNode | null | undefined,
  className: string,
  tag?: string
): HtmlNode | null {
  const targetTag = tag?.toLowerCase()
  return findFirst(root, (el) => {
    if (targetTag && el.tag !== targetTag) return false
    return hasClass(el, className)
  })
}
