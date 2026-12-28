# Accessibility

What Cornerfold does today, what checks it, and what is missing. **It has not been tested by a person who uses a
screen reader**, and it has not had an independent accessibility audit.

## What is in place

- **Keyboard.** Every tool can be found and run from the keyboard with Ctrl-K (⌘K on a Mac). Pages can be selected,
  turned, removed and moved with keys; the list is under [Shortcuts](../README.md#shortcuts). Text, ticks and crosses
  added in Fill and sign can be moved with the arrow keys.
- **Screen readers.** Moving a page with the keyboard is announced in plain words, such as "Picked up page 2 of 9".
- **Contrast.** Text, buttons and controls meet WCAG AA in every theme and accent colour.
- **Motion.** Follows the device's reduced motion setting, and motion can be turned off in Appearance.
- **Files.** Exports from a tagged PDF keep their accessibility tags, so headings, lists, tables and reading order are
  still there for a screen reader. An untagged PDF stays untagged.

## What checks it

- axe-core measures contrast across the themes in the browser tests. It is used for contrast, not as a full audit.
- `tests/tags.test.ts` checks that a tagged file still reads the same after an export.

## Known gaps

- No regular testing with NVDA, JAWS, VoiceOver or TalkBack.
- Freehand drawing needs a mouse, a finger or a pen. A signature can be typed instead.

If something here stops you from using Cornerfold, write to [hello@cornerfold.org](mailto:hello@cornerfold.org).
