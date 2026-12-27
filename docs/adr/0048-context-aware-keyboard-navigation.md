# ADR 0048 - Context-aware keyboard navigation

Date: 2026-08-27
Status: accepted

## Context

The Board already supports long discovery feeds and sequential meme detail browsing. Pointer users can scroll cards, swipe detail pages, and use the persistent navigation, but keyboard users must tab through every control to repeat those actions.

Single-key shortcuts can also break forms, media controls, and dialogs if a page-wide listener treats typed keys as commands. Hidden shortcuts are hard to learn.

## Decision

Add one app-level shortcut manager for commands that apply across routes:

- `/` opens Search and focuses its query field.
- `J` and `K` focus the next and previous meme-card title. The focused title remains a normal link, so Enter opens it.
- `G` followed within one second by `H`, `S`, or `R` goes home, opens Search, or opens a random meme.
- `?` opens a shortcut reference dialog. A visible `?` button in the desktop navigation opens the same dialog.

Detail-page navigation owns Left Arrow and Right Arrow because those commands only make sense inside a browsing session. They use the same Previous and Next operations as swipe gestures and visible buttons.

All shortcuts ignore key events from links, buttons, form fields, editable content, media controls, and dialogs. They also ignore key events with Control, Alt, or Meta modifiers so browser and operating-system commands win.

## Consequences

Frequent browsing actions take fewer keystrokes without replacing existing links and buttons. Shortcut handling stays out of route data and backend code. New editable or interactive UI must either use a native control covered by the guard or add its role to the shared blocked-target selector.
