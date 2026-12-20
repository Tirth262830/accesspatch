/**
 * WCAG 2.2 level A and AA success criteria, used to label findings.
 * Findings are always expressed as "a specific failure of criterion X on
 * selector Y", never as a claim that a page passes or fails WCAG as a whole.
 */

export type Level = "A" | "AA";

export interface Criterion {
  id: string;
  name: string;
  level: Level;
  /** WCAG 2.2 additions are flagged so reports can say "new in 2.2". */
  since22?: boolean;
}

export const CRITERIA: Record<string, Criterion> = {
  "1.1.1": { id: "1.1.1", name: "Non-text Content", level: "A" },
  "1.2.1": { id: "1.2.1", name: "Audio-only and Video-only (Prerecorded)", level: "A" },
  "1.2.2": { id: "1.2.2", name: "Captions (Prerecorded)", level: "A" },
  "1.2.3": { id: "1.2.3", name: "Audio Description or Media Alternative (Prerecorded)", level: "A" },
  "1.2.4": { id: "1.2.4", name: "Captions (Live)", level: "AA" },
  "1.2.5": { id: "1.2.5", name: "Audio Description (Prerecorded)", level: "AA" },
  "1.3.1": { id: "1.3.1", name: "Info and Relationships", level: "A" },
  "1.3.2": { id: "1.3.2", name: "Meaningful Sequence", level: "A" },
  "1.3.3": { id: "1.3.3", name: "Sensory Characteristics", level: "A" },
  "1.3.4": { id: "1.3.4", name: "Orientation", level: "AA" },
  "1.3.5": { id: "1.3.5", name: "Identify Input Purpose", level: "AA" },
  "1.4.1": { id: "1.4.1", name: "Use of Color", level: "A" },
  "1.4.3": { id: "1.4.3", name: "Contrast (Minimum)", level: "AA" },
  "1.4.4": { id: "1.4.4", name: "Resize Text", level: "AA" },
  "1.4.5": { id: "1.4.5", name: "Images of Text", level: "AA" },
  "1.4.10": { id: "1.4.10", name: "Reflow", level: "AA" },
  "1.4.11": { id: "1.4.11", name: "Non-text Contrast", level: "AA" },
  "1.4.12": { id: "1.4.12", name: "Text Spacing", level: "AA" },
  "1.4.13": { id: "1.4.13", name: "Content on Hover or Focus", level: "AA" },
  "2.1.1": { id: "2.1.1", name: "Keyboard", level: "A" },
  "2.1.2": { id: "2.1.2", name: "No Keyboard Trap", level: "A" },
  "2.1.4": { id: "2.1.4", name: "Character Key Shortcuts", level: "A" },
  "2.2.1": { id: "2.2.1", name: "Timing Adjustable", level: "A" },
  "2.2.2": { id: "2.2.2", name: "Pause, Stop, Hide", level: "A" },
  "2.3.1": { id: "2.3.1", name: "Three Flashes or Below Threshold", level: "A" },
  "2.4.1": { id: "2.4.1", name: "Bypass Blocks", level: "A" },
  "2.4.2": { id: "2.4.2", name: "Page Titled", level: "A" },
  "2.4.3": { id: "2.4.3", name: "Focus Order", level: "A" },
  "2.4.4": { id: "2.4.4", name: "Link Purpose (In Context)", level: "A" },
  "2.4.5": { id: "2.4.5", name: "Multiple Ways", level: "AA" },
  "2.4.6": { id: "2.4.6", name: "Headings and Labels", level: "AA" },
  "2.4.7": { id: "2.4.7", name: "Focus Visible", level: "AA" },
  "2.4.11": { id: "2.4.11", name: "Focus Not Obscured (Minimum)", level: "AA", since22: true },
  "2.5.1": { id: "2.5.1", name: "Pointer Gestures", level: "A" },
  "2.5.2": { id: "2.5.2", name: "Pointer Cancellation", level: "A" },
  "2.5.3": { id: "2.5.3", name: "Label in Name", level: "A" },
  "2.5.4": { id: "2.5.4", name: "Motion Actuation", level: "A" },
  "2.5.7": { id: "2.5.7", name: "Dragging Movements", level: "AA", since22: true },
  "2.5.8": { id: "2.5.8", name: "Target Size (Minimum)", level: "AA", since22: true },
  "3.1.1": { id: "3.1.1", name: "Language of Page", level: "A" },
  "3.1.2": { id: "3.1.2", name: "Language of Parts", level: "AA" },
  "3.2.1": { id: "3.2.1", name: "On Focus", level: "A" },
  "3.2.2": { id: "3.2.2", name: "On Input", level: "A" },
  "3.2.3": { id: "3.2.3", name: "Consistent Navigation", level: "AA" },
  "3.2.4": { id: "3.2.4", name: "Consistent Identification", level: "AA" },
  "3.2.6": { id: "3.2.6", name: "Consistent Help", level: "A", since22: true },
  "3.3.1": { id: "3.3.1", name: "Error Identification", level: "A" },
  "3.3.2": { id: "3.3.2", name: "Labels or Instructions", level: "A" },
  "3.3.3": { id: "3.3.3", name: "Error Suggestion", level: "AA" },
  "3.3.4": { id: "3.3.4", name: "Error Prevention (Legal, Financial, Data)", level: "AA" },
  "3.3.7": { id: "3.3.7", name: "Redundant Entry", level: "A", since22: true },
  "3.3.8": { id: "3.3.8", name: "Accessible Authentication (Minimum)", level: "AA", since22: true },
  "4.1.2": { id: "4.1.2", name: "Name, Role, Value", level: "A" },
  "4.1.3": { id: "4.1.3", name: "Status Messages", level: "AA" },
};

export function criterionLabel(id: string): string {
  const c = CRITERIA[id];
  return c ? `${c.id} ${c.name}` : `${id} (not a WCAG 2.2 A/AA criterion)`;
}

export function criterionLevel(id: string): Level {
  return CRITERIA[id]?.level ?? "AA";
}

/** axe tags look like "wcag143" or "wcag2aa"; only the numbered form names a criterion. */
export function criteriaFromAxeTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const m = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    if (m) out.push(`${m[1]}.${m[2]}.${m[3]}`);
  }
  return [...new Set(out)];
}
