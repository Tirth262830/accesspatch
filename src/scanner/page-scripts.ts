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
  const NOT_TEXT_TAGS = ["script", "style", "noscript", "template", "title", "head", "meta", "link", "svg", "path", "textarea", "select", "option", "iframe", "object"];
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

  // The rect of the text itself, not of whatever box holds it: a hero wrapper is
  // 500px tall and its centre has nothing to do with where the words are.
  function firstLineRect(node) {
    try {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        if (rects[i].width > 1 && rects[i].height > 1) {
          return {
            x: Math.round(rects[i].x),
            y: Math.round(rects[i].y),
            width: Math.round(rects[i].width),
            height: Math.round(rects[i].height)
          };
        }
      }
    } catch (e) {
      /* fall back to the element box */
    }
    return null;
  }

  // Text a shopper cannot see is not a finding. A closed drawer or popup is
  // usually "visible" by its own computed style: an ancestor has opacity 0, or
  // the whole panel is parked outside the viewport with a transform.
  function hiddenByContainer(el) {
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 10) {
      const s = getComputedStyle(cur);
      if (s.display === "none" || s.visibility === "hidden" || s.visibility === "collapse") return true;
      if (Number(s.opacity) === 0) return true;
      cur = cur.parentElement;
      depth++;
    }
    return false;
  }

  function offScreen(rect) {
    if (rect.width < 1 || rect.height < 1) return true;
    if (rect.x + rect.width <= 0) return true; // parked to the left
    if (rect.x >= window.innerWidth) return true; // parked to the right
    if (rect.y + rect.height <= 0) return true; // parked above the document
    return false;
  }

  function isVisible(el, style) {
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    if (Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // What actually paints behind a piece of text. A colour is only a measurement
  // when nothing image-like sits between that colour and the text: a raster
  // <img>, a <video>, a <canvas> or a CSS background-image. Guessing a colour in
  // that case produced white-on-white findings on a real store, which a
  // developer disproves by looking at the screenshot next to them.
  function paintsImage(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "img" || tag === "picture" || tag === "video" || tag === "canvas") return true;
    const s = getComputedStyle(el);
    return !!(s.backgroundImage && s.backgroundImage.indexOf("url(") !== -1);
  }

  // Every surface on the page that paints a picture, measured once. Hit testing
  // (elementsFromPoint) is not enough on a real theme: images sit under overlays
  // with pointer-events:none, or in a sibling of the text rather than an
  // ancestor, and then the text looks like it is on plain white.
  const imageBoxes = [];
  (function collectImageBoxes() {
    const nodes = document.querySelectorAll("img, picture, video, canvas");
    for (let i = 0; i < nodes.length && imageBoxes.length < 800; i++) {
      const node = nodes[i];
      const r = node.getBoundingClientRect();
      if (r.width * r.height < 400) continue;
      const style = getComputedStyle(node);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) continue;
      imageBoxes.push({ el: node, x: r.x, y: r.y, w: r.width, h: r.height });
    }
    // A picture painted as a CSS background on a large surface counts too: real
    // themes put the hero image in a sibling div rather than an <img>. Gradients
    // are not pictures and are left to the colour underneath.
    const all = document.querySelectorAll("*");
    for (let i = 0; i < all.length && i < 8000 && imageBoxes.length < 900; i++) {
      const node = all[i];
      const r = node.getBoundingClientRect();
      if (r.width * r.height < 40000) continue;
      const style = getComputedStyle(node);
      if (!style.backgroundImage || style.backgroundImage.indexOf("url(") === -1) continue;
      imageBoxes.push({ el: node, x: r.x, y: r.y, w: r.width, h: r.height });
    }
  })();

  // True when the candidate element is drawn on top of the text at that point,
  // which means it is not what the text sits on.
  function paintedAbove(candidate, textEl, x, y) {
    if (typeof document.elementsFromPoint !== "function") return false;
    if (x < 0 || y < 0 || x > window.innerWidth - 1 || y > window.innerHeight - 1) return false;
    const stack = document.elementsFromPoint(x, y);
    for (let i = 0; i < stack.length; i++) {
      if (stack[i] === textEl) return false; // reached the text first: candidate is below
      if (stack[i] === candidate) return true;
    }
    return false;
  }

  function imageBetween(el, rect) {
    const points = [
      [rect.x + rect.width / 2, rect.y + rect.height / 2],
      [rect.x + Math.max(2, rect.width * 0.25), rect.y + rect.height / 2],
      [rect.x + Math.max(2, rect.width * 0.75), rect.y + rect.height / 2]
    ];
    // A picture counts as the background when it covers the text and is not
    // painted on top of it. Document order is not enough: real themes put the
    // media after the copy and position it behind with CSS.
    for (let b = 0; b < imageBoxes.length; b++) {
      const box = imageBoxes[b];
      if (box.el === el || box.el.contains(el)) continue;
      let covered = 0;
      for (let p = 0; p < points.length; p++) {
        const x = points[p][0];
        const y = points[p][1];
        if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) covered++;
      }
      if (covered !== points.length) continue;
      // Inside the text's own box the text is painted after the picture, so the
      // picture is behind it. Anywhere else, the hit test decides.
      if (!el.contains(box.el) && paintedAbove(box.el, el, points[0][0], points[0][1])) continue;
      return true;
    }

    if (typeof document.elementsFromPoint !== "function") return false;
    for (let p = 0; p < points.length; p++) {
      const x = points[p][0];
      const y = points[p][1];
      if (x < 0 || y < 0 || x > window.innerWidth - 1 || y > window.innerHeight - 1) continue;
      const stack = document.elementsFromPoint(x, y);
      let passedText = false;
      for (let i = 0; i < stack.length; i++) {
        const node = stack[i];
        if (node === el) {
          passedText = true;
          continue;
        }
        if (!passedText) continue; // painted above the text, not behind it
        if (el.contains(node)) continue; // the text element's own children
        if (paintsImage(node)) return true;
      }
    }
    return false;
  }

  function effectiveBackground(el, rect) {
    const layers = [];
    let cur = el;
    let depth = 0;
    let cssImage = false;
    let foundOpaque = false;
    while (cur && depth < 12) {
      const s = getComputedStyle(cur);
      if (!cssImage && s.backgroundImage && s.backgroundImage !== "none") cssImage = true;
      const c = toRGBA(s.backgroundColor);
      if (c.a > 0) {
        layers.push(c);
        if (c.a >= 0.999) {
          foundOpaque = true;
          break; // opaque: nothing above it can show through
        }
      }
      cur = cur.parentElement;
      depth++;
    }

    // Composite the translucent layers bottom-up. The page canvas is white when
    // nothing opaque is found, which is what the browser actually paints.
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      base = { r: over(layers[i], base).r, g: over(layers[i], base).g, b: over(layers[i], base).b, a: 1 };
    }
    const hex = "rgb(" + base.r + ", " + base.g + ", " + base.b + ")";

    if (cssImage) {
      return { hex: hex, measurable: false, reason: "a CSS background image paints behind it" };
    }
    if (imageBetween(el, rect)) {
      return { hex: hex, measurable: false, reason: "an image paints behind it" };
    }
    // Nothing painted an opaque colour, so the answer would be the canvas white
    // by default. If a picture lives in the same block, that white is a guess.
    if (!foundOpaque) {
      let box = el;
      let levels = 0;
      while (box && box.nodeType === 1 && levels < 6) {
        if (box.querySelector && box.querySelector("img, picture, video, canvas")) {
          return { hex: hex, measurable: false, reason: "a picture in the same block paints behind it" };
        }
        box = box.parentElement;
        levels++;
      }
    }
    return { hex: hex, measurable: true, reason: "" };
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

  // The element's text as a reader sees it. textContent drags in the source of
  // any <style> or <script> inside it, which is how a CSS comment became a
  // finding with fifteen thousand "text" pixels behind it.
  function shownText(el) {
    let out = "";
    const inner = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: function (n) {
        if (n.nodeType === 1) {
          return NOT_TEXT_TAGS.indexOf(n.tagName.toLowerCase()) !== -1 ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let t = inner.nextNode();
    while (t) {
      out += " " + (t.nodeValue || "");
      t = inner.nextNode();
    }
    return out.trim();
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
    // Markup that is not writing: stylesheet and script source, document head,
    // templates and form controls. A store that ships its CSS inside a body-level
    // block had it collected as text, and a CSS comment became a finding.
    if (NOT_TEXT_TAGS.indexOf(tag) !== -1) continue;
    if (parent.closest && parent.closest("style, script, noscript, template, head")) continue;
    if (tag === "body" || tag === "html") continue;
    const raw = shownText(parent);
    if (!raw) continue;
    const style = getComputedStyle(parent);
    if (!isVisible(parent, style)) continue;
    if (hiddenByContainer(parent)) continue;
    const rect = firstLineRect(node) || rectOf(parent);
    if (offScreen(rect)) continue;
    seenTextParents.add(parent);
    const bg = effectiveBackground(parent, rect);
    texts.push({
      selector: cssPath(parent),
      tag: tag,
      text: raw.replace(/\\s+/g, " ").slice(0, 120),
      color: style.color,
      backgroundColor: bg.hex,
      backgroundMeasurable: bg.measurable,
      backgroundReason: bg.reason,
      fontSizePx: Math.round(parseFloat(style.fontSize) * 100) / 100,
      fontWeight: Number(style.fontWeight) || 400,
      rect: rect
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
