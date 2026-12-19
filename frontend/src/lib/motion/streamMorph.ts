/* Minimal DOM morph for streamed Markdown.
 *
 * Replacing `innerHTML` on every chunk recreates every node, which makes CSS
 * entrance animations restart and causes text to flicker. This reconciler
 * patches only changed attributes/text and inserts genuinely new nodes with a
 * one-shot `.lx-stream-enter` class so the streaming output grows smoothly.
 */

function markEntering(node: Node): void {
  if (node.nodeType === Node.ELEMENT_NODE) {
    (node as Element).classList.add("lx-stream-enter");
  }
}

function morphNode(target: Node, source: Node): void {
  if (target.nodeType !== source.nodeType) {
    const clone = source.cloneNode(true);
    markEntering(clone);
    target.parentNode?.replaceChild(clone, target);
    return;
  }
  if (target.nodeType === Node.TEXT_NODE || target.nodeType === Node.COMMENT_NODE) {
    if (target.nodeValue !== source.nodeValue) target.nodeValue = source.nodeValue;
    return;
  }
  if (target.nodeType !== Node.ELEMENT_NODE) return;
  const targetEl = target as Element;
  const sourceEl = source as Element;
  if (targetEl.tagName !== sourceEl.tagName) {
    const clone = sourceEl.cloneNode(true);
    markEntering(clone);
    targetEl.replaceWith(clone);
    return;
  }
  // Sync attributes (href/target/rel/class/style/data-* etc.).
  for (const attr of Array.from(sourceEl.attributes)) {
    if (targetEl.getAttribute(attr.name) !== attr.value) {
      targetEl.setAttribute(attr.name, attr.value);
    }
  }
  for (const attr of Array.from(targetEl.attributes)) {
    if (!sourceEl.hasAttribute(attr.name)) targetEl.removeAttribute(attr.name);
  }
  const targetChildren = Array.from(targetEl.childNodes);
  const sourceChildren = Array.from(sourceEl.childNodes);
  for (let index = 0; index < sourceChildren.length; index += 1) {
    const incoming = sourceChildren[index];
    const existing = targetChildren[index];
    if (existing) {
      morphNode(existing, incoming);
    } else {
      const clone = incoming.cloneNode(true);
      markEntering(clone);
      targetEl.appendChild(clone);
    }
  }
  while (targetEl.childNodes.length > sourceChildren.length) {
    targetEl.removeChild(targetEl.lastChild as Node);
  }
}

export function morphHtml(root: HTMLElement, html: string): void {
  const template = document.createElement("template");
  template.innerHTML = html;
  const sourceChildren = Array.from(template.content.childNodes);
  const targetChildren = Array.from(root.childNodes);
  for (let index = 0; index < sourceChildren.length; index += 1) {
    const incoming = sourceChildren[index];
    const existing = targetChildren[index];
    if (existing) {
      morphNode(existing, incoming);
    } else {
      const clone = incoming.cloneNode(true);
      markEntering(clone);
      root.appendChild(clone);
    }
  }
  while (root.childNodes.length > sourceChildren.length) {
    root.removeChild(root.lastChild as Node);
  }
}
