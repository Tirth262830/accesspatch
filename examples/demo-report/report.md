# Accessibility failures and fixes: broken store

> AccessPatch finds specific WCAG 2.2 AA failures, shows the evidence, and proposes code. It does not certify compliance, does not call a site accessible, and is not an overlay. No automated tool can certify a site.

Generated 2026-12-20T20:19:46.944Z by AccessPatch 0.1.0. Pages scanned: 3. Run time: 6.1s.

## Score

**30/100** on this sample of 3 page(s), with 16 distinct failure(s) across 16 rule(s).

This number is a severity-weighted count of distinct failing rules per page (critical 8, serious 5, moderate 2, minor 1; 80 points is zero). It is a working number for prioritising fixes. It is not a compliance score and is not comparable with any other tool's number.

| Page | Score | Failures |
| --- | --- | --- |
| Northwind Outfitters | 21/100 | 15 |
| Wool coat - Northwind Outfitters | 35/100 | 8 |
| Flannel shirt - Northwind Outfitters | 35/100 | 8 |

## What was checked

| Check | Kind | WCAG criteria it can cite |
| --- | --- | --- |
| axe-core automated rules (`axe`) | browser | 1.1.1, 1.3.1, 1.4.1, 1.4.3, 1.4.4, 1.4.10, 1.4.11, 1.4.12, 2.1.1, 2.1.2, 2.2.1, 2.2.2, 2.4.1, 2.4.2, 2.4.4, 2.4.6, 2.4.7, 2.5.3, 2.5.8, 3.1.1, 3.2.1, 3.2.2, 3.3.1, 3.3.2, 3.3.4, 4.1.2 |
| Colour contrast on rendered text (`color-contrast`) | snapshot | 1.4.3 |
| Form controls have labels (`form-labels`) | snapshot | 1.3.1, 3.3.2, 4.1.2 |
| Image alt text present and meaningful (`image-alt`) | snapshot | 1.1.1 |
| Keyboard focus order and visible focus (`keyboard-focus`) | browser | 2.4.3, 2.4.7 |
| Links and buttons have accessible names (`link-names`) | snapshot | 2.4.4, 4.1.2 |

15 duplicate detection(s) collapsed where two engines found the same element failing the same criterion.

## Failures by WCAG criterion

### 1.1.1 Non-text Content (level A)

3 failure(s).

#### Image has no alt attribute

- Severity: **critical**
- Page: `index.html`
- Element: `html > body > main > img`
- Detected by: image-alt, axe

```html
<img src="images/hero.png">
```

Evidence:
- no alt attribute at all
- a screen reader falls back to announcing the file name
- source: images/hero.png

![Image has no alt attribute](evidence/image-alt-c9f0f32518d1.png)

**Fix:** Add alt text that says what the image shows in this context. If the image is purely decorative, use alt="" so assistive tech skips it.

#### Alt text is a file name, not a description

- Severity: **moderate**
- Page: `index.html`
- Element: `html > body > main > ul > li:nth-of-type(1) > img`
- Detected by: image-alt

```html
<img src="images/shirt.png" alt="shirt.png">
```

Evidence:
- alt="shirt.png" reads as a file name
- source: images/shirt.png

![Alt text is a file name, not a description](evidence/image-alt-8f402ebcae18.png)

**Fix:** Replace the alt text with what the image shows and why it matters here.

#### Alt text is generic

- Severity: **minor**
- Page: `index.html`
- Element: `html > body > main > ul > li:nth-of-type(2) > img`
- Detected by: image-alt

```html
<img src="images/coat.png" alt="Product photo">
```

Evidence:
- alt="Product photo" tells the shopper nothing
- source: images/coat.png

![Alt text is generic](evidence/image-alt-240ed1b76078.png)

**Fix:** Describe the specific product or content in the image.

### 1.4.3 Contrast (Minimum) (level AA)

2 failure(s).

#### Text contrast is below the WCAG 2.2 AA minimum

- Severity: **serious**
- Page: `index.html`
- Element: `html > body > main > p`
- Detected by: color-contrast, axe

```html
"Prices include GST."
```

Evidence:
- measured contrast 2.85:1, required 4.5:1
- text colour rgb(153, 153, 153) on background rgb(255, 255, 255)
- font 14px at weight 400

![Text contrast is below the WCAG 2.2 AA minimum](evidence/color-contrast-297e626aa9ee.png)

**Fix:** Darken the text colour or lighten the surface it sits on until the measured ratio clears the threshold. Change the design token, not this one element, or the same failure returns on the next page.

#### Text contrast is below the WCAG 2.2 AA minimum

- Severity: **serious**
- Page: `product-coat.html`
- Element: `html > body > main > p:nth-of-type(3)`
- Detected by: color-contrast, axe

```html
"Free returns within 30 days."
```

Evidence:
- measured contrast 2.85:1, required 4.5:1
- text colour rgb(153, 153, 153) on background rgb(255, 255, 255)
- font 14px at weight 400

![Text contrast is below the WCAG 2.2 AA minimum](evidence/color-contrast-edcd3b76f818.png)

**Fix:** Darken the text colour or lighten the surface it sits on until the measured ratio clears the threshold. Change the design token, not this one element, or the same failure returns on the next page.

### 2.4.3 Focus Order (level A)

2 failure(s).

#### Positive tabindex overrides the natural focus order

- Severity: **moderate**
- Page: `index.html`
- Element: `html > body > footer > a:nth-of-type(1)`
- Detected by: keyboard-focus

```html
<a tabindex="1">
```

Evidence:
- tabindex="1" moves this element ahead of everything with tabindex 0
- it sits at DOM position 7

![Positive tabindex overrides the natural focus order](evidence/keyboard-focus-76b7882afbfb.png)

**Fix:** Remove the positive tabindex and put the element in the right place in the DOM. Focus order should follow reading order, not a number.

#### Tab order does not follow the visual order

- Severity: **moderate**
- Page: `index.html`
- Element: `html > body > header > a:nth-of-type(1)`
- Detected by: keyboard-focus

```html
<a>
```

Evidence:
- Tab reaches <a> (DOM position 0) after <a> (DOM position 6)
- a keyboard user is taken backwards up the page

![Tab order does not follow the visual order](evidence/keyboard-focus-4f489f9a896e.png)

**Fix:** Reorder the DOM, or use a positive tabindex only if the layout cannot be fixed. Reading order should match focus order.

### 2.4.4 Link Purpose (In Context) (level A)

2 failure(s).

#### Links must have discernible text

- Severity: **serious**
- Page: `index.html`
- Element: `html > body > header > a:nth-of-type(2)`
- Detected by: axe

```html
<a class="cart" href="cart.html"><img src="images/cart.png" alt=""></a>
```

Evidence:
- axe rule "link-name" (serious)
- Fix all of the following:
- Element is in tab order and does not have accessible text
- Element does not have text that is visible to screen readers
- aria-label attribute does not exist or is empty

![Links must have discernible text](evidence/axe-c82ee9f496a9.png)

**Fix:** Ensure links have discernible text

#### "read more" links to 2 different pages

- Severity: **moderate**
- Page: `index.html`
- Element: `html > body > main > ul > li:nth-of-type(1) > a`
- Detected by: link-names

```html
<a>read more</a>
```

Evidence:
- 2 distinct destinations share the link text "read more"
- destination: product.html
- destination: product-coat.html

!["read more" links to 2 different pages](evidence/link-names-a56496692fb5.png)

**Fix:** Make the link text name its destination ("Read the returns policy"), or add aria-label text that distinguishes them. Screen reader users navigate by link list, out of context.

### 2.4.7 Focus Visible (level AA)

3 failure(s).

#### Focused element shows no visible focus indicator

- Severity: **serious**
- Page: `index.html`
- Element: `html > body > header > a:nth-of-type(2)`
- Detected by: keyboard-focus

```html
<a>
```

Evidence:
- outline, box-shadow, border, background and text-decoration are identical focused and unfocused
- a keyboard user cannot tell where they are on the page

![Focused element shows no visible focus indicator](evidence/keyboard-focus-b9df16996e93.png)

**Fix:** Add a :focus-visible style with a clear outline (2px solid, offset 2px) on every interactive element. Do not remove outlines without replacing them.

#### Focused element shows no visible focus indicator

- Severity: **serious**
- Page: `index.html`
- Element: `html > body > header > form > button`
- Detected by: keyboard-focus

```html
<button>
```

Evidence:
- outline, box-shadow, border, background and text-decoration are identical focused and unfocused
- a keyboard user cannot tell where they are on the page

![Focused element shows no visible focus indicator](evidence/keyboard-focus-7426f6168dbd.png)

**Fix:** Add a :focus-visible style with a clear outline (2px solid, offset 2px) on every interactive element. Do not remove outlines without replacing them.

#### Focused element shows no visible focus indicator

- Severity: **serious**
- Page: `product-coat.html`
- Element: `html > body > main > form > button`
- Detected by: keyboard-focus

```html
<button>
```

Evidence:
- outline, box-shadow, border, background and text-decoration are identical focused and unfocused
- a keyboard user cannot tell where they are on the page

![Focused element shows no visible focus indicator](evidence/keyboard-focus-b3313529188e.png)

**Fix:** Add a :focus-visible style with a clear outline (2px solid, offset 2px) on every interactive element. Do not remove outlines without replacing them.

### 3.1.1 Language of Page (level A)

1 failure(s).

#### <html> element must have a lang attribute

- Severity: **serious**
- Page: `index.html`
- Element: `html`
- Detected by: axe

```html
<html>
```

Evidence:
- axe rule "html-has-lang" (serious)
- The <html> element does not have a lang attribute

![<html> element must have a lang attribute](evidence/axe-5ac66024f236.png)

**Fix:** Ensure every HTML document has a lang attribute

### 3.3.2 Labels or Instructions (level A)

1 failure(s).

#### Form control is labelled by its placeholder only

- Severity: **serious**
- Page: `index.html`
- Element: `html > body > header > form > input`
- Detected by: form-labels

```html
<input type="search">
```

Evidence:
- only name available is the placeholder "Search products"
- the label vanishes once the shopper starts typing

![Form control is labelled by its placeholder only](evidence/form-labels-7592ad6803cf.png)

**Fix:** Add a visible <label>. Keep the placeholder as a hint, not as the label.

### 4.1.2 Name, Role, Value (level A)

2 failure(s).

#### Link has no accessible name

- Severity: **critical**
- Page: `index.html`
- Element: `html > body > header > a:nth-of-type(2)`
- Detected by: link-names

```html
<a href="cart.html">
```

Evidence:
- no text, aria-label, aria-labelledby, title or image alt to name it
- assistive tech announces it as just "a"

![Link has no accessible name](evidence/link-names-281e14a580f9.png)

**Fix:** Add an aria-label describing the destination or action, or visible text. If it is an icon, the label is what the icon means, not what it looks like.

#### Form control has no accessible name

- Severity: **critical**
- Page: `product-coat.html`
- Element: `html > body > main > form > input`
- Detected by: form-labels, axe

```html
<input type="number">
```

Evidence:
- no label element, aria-label, aria-labelledby or title
- assistive tech announces this as an unlabelled field

![Form control has no accessible name](evidence/form-labels-a50a55cc5de4.png)

**Fix:** Give it a real <label for> (preferred) or an aria-label. Say what the field is for.

## Proposed fixes

### Deterministic fixes: 3 alt attribute(s), 3 control name(s), 1 icon-only control name(s), focus style added

Fixer: `fake`. Status: proposed. Files: `index.html`, `product-coat.html`, `product.html`, `style.css`.

- Added a :focus-visible rule to style.css. Check it against the store's brand colours.
- Not touched by the deterministic fixer, needs a person: axe:color-contrast, axe:html-has-lang, contrast-below-minimum, img-alt-is-filename, img-alt-generic, positive-tabindex, focus-order-mismatch, link-ambiguous-text. Contrast, alt-text meaning and ambiguous link text depend on content or design intent, so a machine should not invent them.
- Added aria-label to 3 form control(s). A visible <label> is the better long-term fix.

```diff
diff --git a/index.html b/index.html
index 00265c8..9762ef1 100644
--- a/index.html
+++ b/index.html
@@ -10,15 +10,15 @@
 <header>
   <a class="logo" href="index.html">Northwind Outfitters</a>
   <form class="search" action="index.html" role="search">
-    <input type="search" name="q" placeholder="Search products">
+    <input type="search" name="q" placeholder="Search products" aria-label="Q">
     <button type="submit">Search</button>
   </form>
-  <a class="cart" href="cart.html"><img src="images/cart.png" alt=""></a>
+  <a class="cart" href="cart.html" aria-label="Cart"><img src="images/cart.png" alt=""></a>
 </header>
 <main>
   <h2>Winter collection</h2>
   <p class="price-note">Prices include GST.</p>
-  <img class="hero" src="images/hero.png" width="600" height="200">
+  <img class="hero" src="images/hero.png" width="600" height="200" alt="Hero">
   <ul class="products">
     <li>
       <img src="images/shirt.png" width="120" height="120" alt="shirt.png">
diff --git a/product-coat.html b/product-coat.html
index fbf3f8d..8e53c93 100644
--- a/product-coat.html
+++ b/product-coat.html
@@ -12,11 +12,11 @@
 </header>
 <main>
   <h1>Wool coat</h1>
-  <img class="product" src="images/coat.png" width="240" height="240">
+  <img class="product" src="images/coat.png" width="240" height="240" alt="Coat">
   <p class="price">Rs 2,400</p>
   <p>Brushed cotton, relaxed fit. Made in India.</p>
   <form action="product.html">
-    <input type="number" name="quantity" min="1" value="1">
+    <input type="number" name="quantity" min="1" value="1" aria-label="Quantity">
     <button type="submit">Add to cart</button>
   </form>
   <p class="price-note">Free returns within 30 days.</p>
diff --git a/product.html b/product.html
index af74d2b..8855371 100644
--- a/product.html
+++ b/product.html
@@ -12,11 +12,11 @@
 </header>
 <main>
   <h1>Flannel shirt</h1>
-  <img class="product" src="images/shirt.png" width="240" height="240">
+  <img class="product" src="images/shirt.png" width="240" height="240" alt="Shirt">
   <p class="price">Rs 2,400</p>
   <p>Brushed cotton, relaxed fit. Made in India.</p>
   <form action="product.html">
-    <input type="number" name="quantity" min="1" value="1">
+    <input type="number" name="quantity" min="1" value="1" aria-label="Quantity">
     <button type="submit">Add to cart</button>
   </form>
   <p class="price-note">Free returns within 30 days.</p>
diff --git a/style.css b/style.css
index 14128e5..d89dbd3 100644
--- a/style.css
+++ b/style.css
@@ -12,3 +12,15 @@ main { padding: 24px; max-width: 760px; }
 .products { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; list-style: none; padding: 0; }
 .products li { display: flex; flex-direction: column; gap: 6px; }
 footer { padding: 24px; border-top: 1px solid #ddd; display: flex; gap: 16px; }
+
+/* AccessPatch: visible focus indicator on every interactive element (WCAG 2.4.7) */
+a:focus-visible,
+button:focus-visible,
+input:focus-visible,
+select:focus-visible,
+textarea:focus-visible,
+summary:focus-visible,
+[tabindex]:focus-visible {
+  outline: 2px solid #1a1a1a;
+  outline-offset: 2px;
+}
```

## Before and after

Patch applied to a clean copy and rescanned: 31 failure(s) before, 15 after.

No longer reproduce:
- 1.1.1 Non-text Content: Images must have alternative text on `html > body > main > img`
- 2.4.4 Link Purpose (In Context): Links must have discernible text on `html > body > header > a:nth-of-type(2)`
- 3.3.2 Labels or Instructions: Form control is labelled by its placeholder only on `html > body > header > form > input`
- 1.1.1 Non-text Content: Image has no alt attribute on `html > body > main > img`
- 2.4.7 Focus Visible: Focused element shows no visible focus indicator on `html > body > header > form > button`
- 4.1.2 Name, Role, Value: Link has no accessible name on `html > body > header > a:nth-of-type(2)`
- 1.1.1 Non-text Content: Images must have alternative text on `html > body > main > img`
- 4.1.2 Name, Role, Value: Form elements must have labels on `html > body > main > form > input`
- 4.1.2 Name, Role, Value: Form control has no accessible name on `html > body > main > form > input`
- 1.1.1 Non-text Content: Image has no alt attribute on `html > body > main > img`
- 2.4.7 Focus Visible: Focused element shows no visible focus indicator on `html > body > main > form > button`
- 1.1.1 Non-text Content: Images must have alternative text on `html > body > main > img`
- 4.1.2 Name, Role, Value: Form elements must have labels on `html > body > main > form > input`
- 4.1.2 Name, Role, Value: Form control has no accessible name on `html > body > main > form > input`
- 1.1.1 Non-text Content: Image has no alt attribute on `html > body > main > img`
- 2.4.7 Focus Visible: Focused element shows no visible focus indicator on `html > body > main > form > button`

Still reproduce:
- 1.4.3 Contrast (Minimum): Elements must meet minimum color contrast ratio thresholds on `html > body > main > p`
- 3.1.1 Language of Page: <html> element must have a lang attribute on `html`
- 1.4.3 Contrast (Minimum): Text contrast is below the WCAG 2.2 AA minimum on `html > body > main > p`
- 1.1.1 Non-text Content: Alt text is a file name, not a description on `html > body > main > ul > li:nth-of-type(1) > img`
- 1.1.1 Non-text Content: Alt text is generic on `html > body > main > ul > li:nth-of-type(2) > img`
- 2.4.3 Focus Order: Positive tabindex overrides the natural focus order on `html > body > footer > a:nth-of-type(1)`
- 2.4.3 Focus Order: Tab order does not follow the visual order on `html > body > header > a:nth-of-type(1)`
- 2.4.7 Focus Visible: Focused element shows no visible focus indicator on `html > body > header > a:nth-of-type(2)`
- 2.4.4 Link Purpose (In Context): "read more" links to 2 different pages on `html > body > main > ul > li:nth-of-type(1) > a`
- 1.4.3 Contrast (Minimum): Elements must meet minimum color contrast ratio thresholds on `html > body > main > p:nth-of-type(3)`
- 3.1.1 Language of Page: <html> element must have a lang attribute on `html`
- 1.4.3 Contrast (Minimum): Text contrast is below the WCAG 2.2 AA minimum on `html > body > main > p:nth-of-type(3)`
- 1.4.3 Contrast (Minimum): Elements must meet minimum color contrast ratio thresholds on `html > body > main > p:nth-of-type(3)`
- 3.1.1 Language of Page: <html> element must have a lang attribute on `html`
- 1.4.3 Contrast (Minimum): Text contrast is below the WCAG 2.2 AA minimum on `html > body > main > p:nth-of-type(3)`

## What automated checking cannot catch

- Whether alt text actually describes the product. A machine can tell that alt text is missing or is a file name; it cannot tell that "blue shirt" is the wrong description for a red one.
- Whether the reading order makes sense to a person. Focus order can be measured; comprehension cannot.
- Anything behind a login, a checkout, a payment step or a captcha. This run only sees pages it can open without credentials.
- Interaction that needs a real user: drag and drop, hover-only menus, live chat, video captions, error recovery after a failed payment.
- Contrast for text painted over a photograph or gradient. That was skipped here rather than guessed.
- Cognitive load, plain language, consistent help and error-message quality, which need a person reading the page with a task in mind.

## What this is not

- Not a compliance certificate, and not evidence of one.
- Not an overlay: every fix here is a change to the site's own code, not a script that patches the page at runtime.
- Not a statement that any page is accessible. It is a list of failures found on a sample of pages by specific automated checks, with the evidence for each.

## Run details

- Entry: file:///downloads/accesspatch/fixtures/broken-store/index.html
- Pages scanned: 3 (a sample, not a crawl of the whole store)
- Fixer: fake (deterministic fixer, no model, no key)
