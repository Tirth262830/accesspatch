/**
 * Browser-side code, kept as plain JavaScript strings on purpose.
 *
 * Playwright evaluates these verbatim. A TypeScript function would be
 * transpiled on the way through the bundler and pick up helper calls that do
 * not exist inside the page, which is exactly the kind of breakage that makes
 * an automated audit silently report nothing.
 *
 * None of this talks to a model or a network. It reads the rendered DOM.
 */

/** Placeholder replaced with a JSON array of selectors. */
export const SELECTORS_TOKEN = "__ACCESS_PATCH_SELECTORS__";

export const SNAPSHOT_SCRIPT = `(() => {
  const MAX_TEXTS = 600;
  const MAX_FOCUSABLES = 300;
  const MAX_CONTROLS = 200;
  const MAX_IMAGES = 200;

  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  function toRGBA(input) {
    if (!input || input === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "#000";
    ctx.fillStyle = input;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
  }

  function over(child, base) {
    const a = child.a;
    return {
      r: Math.round(child.r * a + base.r * (1 - a)),
      g: Math.round(child.g * a + base.g * (1 - a)),
      b: Math.round(child.b * a + base.b * (1 - a))
    };
  }

  function cssPath(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.id && document.querySelectorAll("#" + CSS.escape(cur.id)).length === 1) {
        parts.unshift("#" + CSS.escape(cur.id));
        break;
      }
      let sel = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const sibs = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; });
        if (sibs.length > 1) sel += ":nth-of-type(" + (sibs.indexOf(cur) + 1) + ")";
      }
      parts.unshift(sel);
      if (parts.length >= 7) break;
      cur = parent;
    }
    return parts.join(" > ");
  }

  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  }

  function isVisible(el, style) {
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    if (Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function effectiveBackground(el) {
    let cur = el;
    let overImage = false;
    let depth = 0;
    while (cur && depth < 12) {
      const s = getComputedStyle(cur);
      if (s.backgroundImage && s.backgroundImage !== "none") overImage = true;
      const c = toRGBA(s.backgroundColor);
      if (c.a > 0) {
        const base = over(c, { r: 255, g: 255, b: 255 });
        return { hex: "rgb(" + base.r + ", " + base.g + ", " + base.b + ")", overImage: overImage };
      }
      cur = cur.parentElement;
      depth++;
    }
    return { hex: "rgb(255, 255, 255)", overImage: overImage };
  }

  function accessibleName(el) {
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const text = labelledby.split(/\\s+/).map(function (id) {
        const n = document.getElementById(id);
        return n ? (n.textContent || "").trim() : "";
      }).join(" ").trim();
      if (text) return { name: text, source: "aria-labelledby" };
    }
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel && ariaLabel.trim()) return { name: ariaLabel.trim(), source: "aria-label" };
    if (el.id) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && (lbl.textContent || "").trim()) return { name: (lbl.textContent || "").trim(), source: "label[for]" };
    }
    const wrapping = el.closest("label");
    if (wrapping && (wrapping.textContent || "").trim()) return { name: (wrapping.textContent || "").trim(), source: "label-wraps-control" };
    if (el.tagName === "IMG") {
      const alt = el.getAttribute("alt");
      if (alt && alt.trim()) return { name: alt.trim(), source: "alt" };
    }
    if (el.tagName === "INPUT") {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if ((type === "submit" || type === "button" || type === "reset") && el.value) return { name: el.value, source: "value" };
    }
    const innerText = (el.innerText || el.textContent || "").trim();
    if (innerText) return { name: innerText.slice(0, 200), source: "text" };
    const innerImg = el.querySelector("img[alt]");
    if (innerImg && (innerImg.getAttribute("alt") || "").trim()) return { name: (innerImg.getAttribute("alt") || "").trim(), source: "img-alt" };
    const title = el.getAttribute("title");
    if (title && title.trim()) return { name: title.trim(), source: "title" };
    const placeholder = el.getAttribute("placeholder");
    if (placeholder && placeholder.trim()) return { name: placeholder.trim(), source: "placeholder" };
    return { name: "", source: "none" };
  }

  const texts = [];
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  const seenTextParents = new Set();
  let node = walker.nextNode();
  while (node && texts.length < MAX_TEXTS) {
    const parent = node.parentElement;
    node = walker.nextNode();
    if (!parent || seenTextParents.has(parent)) continue;
    const tag = parent.tagName.toLowerCase();
    if (["script", "style", "noscript", "title", "svg", "path"].indexOf(tag) !== -1) continue;
    const raw = (parent.textContent || "").trim();
    if (!raw) continue;
    const style = getComputedStyle(parent);
    if (!isVisible(parent, style)) continue;
    seenTextParents.add(parent);
    const bg = effectiveBackground(parent);
    texts.push({
      selector: cssPath(parent),
      text: raw.replace(/\\s+/g, " ").slice(0, 120),
      color: style.color,
      backgroundColor: bg.hex,
      overImage: bg.overImage,
      fontSizePx: Math.round(parseFloat(style.fontSize) * 100) / 100,
      fontWeight: Number(style.fontWeight) || 400,
      rect: rectOf(parent)
    });
  }

  const focusables = [];
  const focusableSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]';
  let domOrder = 0;
  const focusableNodes = Array.prototype.slice.call(document.querySelectorAll(focusableSelector));
  for (let i = 0; i < focusableNodes.length; i++) {
    const el = focusableNodes[i];
    domOrder++;
    const style = getComputedStyle(el);
    if (!isVisible(el, style)) continue;
    if (focusables.length >= MAX_FOCUSABLES) break;
    const nameInfo = accessibleName(el);
    focusables.push({
      selector: cssPath(el),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") || el.tagName.toLowerCase(),
      name: nameInfo.name,
      nameSource: nameInfo.source,
      tabIndex: el.tabIndex,
      domOrder: domOrder,
      href: el.tagName === "A" ? (el.getAttribute("href") || "") : "",
      rect: rectOf(el)
    });
  }

  const controls = [];
  const controlNodes = Array.prototype.slice.call(document.querySelectorAll("input, select, textarea"));
  for (let i = 0; i < controlNodes.length; i++) {
    const el = controlNodes[i];
    const type = ((el.getAttribute("type") || (el.tagName === "INPUT" ? "text" : el.tagName)) + "").toLowerCase();
    if (type === "hidden") continue;
    const style = getComputedStyle(el);
    if (!isVisible(el, style)) continue;
    if (controls.length >= MAX_CONTROLS) break;
    const nameInfo = accessibleName(el);
    controls.push({
      selector: cssPath(el),
      tag: el.tagName.toLowerCase(),
      type: type,
      name: nameInfo.name,
      nameSource: nameInfo.source,
      required: el.hasAttribute("required") || el.getAttribute("aria-required") === "true",
      rect: rectOf(el)
    });
  }

  const images = [];
  const imageNodes = Array.prototype.slice.call(document.querySelectorAll("img"));
  for (let i = 0; i < imageNodes.length; i++) {
    const el = imageNodes[i];
    const style = getComputedStyle(el);
    if (!isVisible(el, style)) continue;
    if (images.length >= MAX_IMAGES) break;
    images.push({
      selector: cssPath(el),
      src: el.getAttribute("src") || "",
      alt: el.hasAttribute("alt") ? el.getAttribute("alt") : null,
      ariaHidden: el.getAttribute("aria-hidden") === "true",
      role: el.getAttribute("role") || "img",
      rect: rectOf(el)
    });
  }

  const headings = Array.prototype.slice.call(document.querySelectorAll("h1, h2, h3, h4, h5, h6")).map(function (h) {
    return { level: Number(h.tagName.slice(1)), text: (h.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 120) };
  });

  return {
    url: location.href,
    title: document.title || "",
    lang: document.documentElement.getAttribute("lang"),
    headings: headings,
    focusables: focusables,
    texts: texts,
    controls: controls,
    images: images,
    viewport: { width: window.innerWidth, height: window.innerHeight }
  };
})()`;

/** Style signature of every candidate while nothing is focused. */
export const FOCUS_BASELINE_SCRIPT = `((selectors) => {
  function signature(el) {
    const s = getComputedStyle(el);
    return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.backgroundColor, s.borderColor, s.borderWidth, s.textDecorationLine].join("|");
  }
  const map = {};
  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if (el) map[selector] = signature(el);
  }
  return map;
})(${SELECTORS_TOKEN})`;

/** What has focus right now, and how it looks. */
export const FOCUS_ACTIVE_SCRIPT = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  function signature(node) {
    const s = getComputedStyle(node);
    return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.backgroundColor, s.borderColor, s.borderWidth, s.textDecorationLine].join("|");
  }
  function cssPath(node) {
    const parts = [];
    let cur = node;
    while (cur && cur.nodeType === 1) {
      if (cur.id && document.querySelectorAll("#" + CSS.escape(cur.id)).length === 1) {
        parts.unshift("#" + CSS.escape(cur.id));
        break;
      }
      let sel = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const sibs = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; });
        if (sibs.length > 1) sel += ":nth-of-type(" + (sibs.indexOf(cur) + 1) + ")";
      }
      parts.unshift(sel);
      if (parts.length >= 7) break;
      cur = parent;
    }
    return parts.join(" > ");
  }
  return {
    selector: cssPath(el),
    tag: el.tagName.toLowerCase(),
    signature: signature(el),
    name: (el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 60)
  };
})()`;

export const RESET_FOCUS_SCRIPT = `(() => {
  const active = document.activeElement;
  if (active && active.blur) active.blur();
  window.scrollTo(0, 0);
  return true;
})()`;

/**
 * Rewrites whatever selector an engine reported (axe hands back short ones like
 * "img" or ".price-note") into the same canonical path the snapshot uses, so two
 * engines finding the same element produce one finding, not two.
 */
export const CANONICAL_SELECTORS_SCRIPT = `((selectors) => {
  function cssPath(node) {
    const parts = [];
    let cur = node;
    while (cur && cur.nodeType === 1) {
      if (cur.id && document.querySelectorAll("#" + CSS.escape(cur.id)).length === 1) {
        parts.unshift("#" + CSS.escape(cur.id));
        break;
      }
      let sel = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const sibs = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; });
        if (sibs.length > 1) sel += ":nth-of-type(" + (sibs.indexOf(cur) + 1) + ")";
      }
      parts.unshift(sel);
      if (parts.length >= 7) break;
      cur = parent;
    }
    return parts.join(" > ");
  }
  return selectors.map(function (selector) {
    try {
      const el = document.querySelector(selector);
      return el ? cssPath(el) : null;
    } catch (e) {
      return null;
    }
  });
})(${SELECTORS_TOKEN})`;
