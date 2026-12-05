# Settings design review record

## Research findings → implementation decisions

- [Carbon left panel guidance](https://www.carbondesignsystem.com/building-blocks/core/components/ui-shell-left-panel/guidelines): a left panel supports frequent switching among many secondary items; deeper content belongs in page tabs. Retain a predictable sidebar and existing tabs. The exact 232/252px widths are our design choice, not Carbon's prescription.
- [NN/g progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/): specialised settings can live behind secondary choices. Keep existing widget tabs and grouped General sections; do not collapse unfamiliar options behind new invisible defaults. Search is a deliberate discovery choice, not a claimed research requirement.
- [Material applying type](https://m3.material.io/styles/typography/applying-type) and [type scale](https://m3.material.io/styles/typography/type-scale-tokens): these supplied pages required JavaScript and did not expose their guidance in the retrieved source. No precise Material recommendation is claimed; the role sizes above are deliberate irDashies choices informed by the baseline legibility issue.
- [W3C text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) and [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast): use numerical text and component thresholds, not screenshot impression. This drives brighter helpers/borders and a red action fill that supports white normal-size text. The earlier amber branding assumption was superseded by user correction; contrast guidance did not justify that branding choice.
- [Microsoft Segoe UI](https://learn.microsoft.com/en-us/typography/font-list/segoe-ui): confirms the screen-oriented family, Windows availability and proprietary redistribution terms. Use the installed system font; do not bundle it or fetch another interface font.

## Deliberate choices and changed assumptions

The iteration 01 substitute flag and amber branding were implementation assumptions, superseded by the user correction in iteration 02. They were not research-backed irDashies identity. Current settings uses the existing logo and red brand, restrained section captions and bounded form proportions. Research does not establish that these colours improve driving or task performance. Retaining an alphabetical catalogue with search is a conservative first step before inventing category membership.

The old settings shell inherited overlay fonts/sizing/colours. It now owns UI tokens, because the observed Extra Small preference must not make configuration text tiny. The observed setting is not treated as a factory default. Wide windows now bound content rather than stretching every row. Fuel's heading identifies the task; its specific instance remains visible in the existing editor selector.

## Rubric and review status

Use the original category definitions, anchors and weights from `C:/Users/tarik/projects/irdashies-design-baseline/rubric.json`. Baseline is the parent's installed 2.1.0 settings assessment, not a score assigned by this implementation agent.

| Category                      | Definition/question                                                             | Weight | Baseline | Iteration 01 parent review |
| ----------------------------- | ------------------------------------------------------------------------------- | ------ | -------- | -------------------------- |
| Visual hierarchy              | Does visual emphasis reflect the importance of the information?                 | 20%    | 6        | 8                          |
| Typography and numerals       | Are text and data visually clear, balanced, and consistently styled?            | 20%    | 6        | 8                          |
| Spacing and composition       | Do alignment, grouping, rhythm, and density make the composition feel ordered?  | 15%    | 5        | 8                          |
| Colour and contrast           | Is the palette harmonious, with clear differentiation and appropriate emphasis? | 15%    | 7        | 7                          |
| Consistency and finish        | Do repeated visual treatments form a coherent family?                           | 10%    | 8        | 7                          |
| Visual restraint              | How much visual competition comes from decoration and nonessential emphasis?    | 10%    | 8        | 8                          |
| Distinctiveness and character | Does the visual language feel intentional and appropriate for a racing product? | 10%    | 5        | 7                          |
| Weighted total                | Sum(score × weight), rounded to one decimal                                     | 100%   | 6.3      | 7.7                        |

## Iteration changelog

### 01 — bounded settings control station

Implemented shell/sidebar widths, settings-owned typography/palette, search/current-route semantics, General grouping, shared forms/panels/selected/focus treatments, wrapping page tabs and compact Fuel editor recomposition. Aligned Profiles, Key Bindings, Driver Tags and Advanced page headings. Fuel label/value font sliders now stack at compact widths, use bounded grids and have accessible names; the old fixed margin and intrinsic input width caused overflow at 808px. Added Fuel, empty Fuel, Profiles and Keybindings shell stories. Kept profile/storage/telemetry logic and app bridges unchanged. Actual Storybook screenshots, routes, viewport measurements, contrast pairs, checks and limitations are maintained in `artifacts/settings-design/iteration-01/evidence-manifest.json`. Parent review was pending at implementation handoff; the independent review below now supplies its scores. No category was self-awarded by the implementation agent.

### 01 — independent parent review

The parent reviewed the supplied rendered screenshots, current Relative story and selected name-format state, theme tokens and representative legacy controls. This is a heuristic assessment under the unchanged rubric, not a controlled study. Scores above are the parent's, not the implementation agent's. The result is **7.7/10**, with no category yet reaching the requested 9/10 gate.

The bounded layout and settings-specific type scale materially improve hierarchy, legibility and composition. The charcoal/amber direction is promising but still resembles a general settings utility. The following prevent a 9:

- **Hierarchy / composition:** scrolling to an active overlay hides Workspace routes; returning to General or Profiles requires scrolling back. Keep a stable visible route back without sacrificing most of the overlay list at compact heights. Complex children still form long, similarly weighted rows.
- **Typography:** readable base roles are in place; labels, children and small legacy actions still need a consistent hierarchy and representative state review.
- **Colour:** redefining slate-600 as `#768394` fixes borders but brightens existing solid buttons and hover fills. `#c5cdd7` on that fill is **2.40:1**, white is **3.86:1**, and `#e0e5eb` is **3.04:1**. Examples remain in DriverTagsSettings, PitLaneCalibrationSettings, AdvancedSettings, BroadcastSettings and CarSetupSettings. Disabled controls are not the finding. Separate semantic boundary tokens from enabled button surfaces, then verify actual rendered default/hover/selected states. The legacy selected DriverNamePreview border uses dark amber `#986016`; against raised `#242c36` it is **2.70:1**. Review that state and its accessible selection indication too.
- **Consistency / restraint:** universal bordered SettingsSection wrappers also affect nested/titleless sections, creating avoidable panel nesting on Header/Footer pages. Fuel's structural editor and legacy complex controls are less finished than the main forms. Review actual complex pages with complete isolated mock bridges; Driver Tags remained at Loading in the parent's shell story, so its rendered states were not certified.
- **Identity:** refine the existing restrained direction through coherent typography, proportions, navigation and a deliberate brand treatment; adding ornament or a larger banner will not itself earn a higher score.

Native Electron titlebar/drag/control clearance and high-quality full-size wide screenshot evidence remain outstanding. Keep testing compact, medium and wide layouts, long labels and active/focus/disabled/error states. The parent's evidence and exact feedback are in `artifacts/settings-design/iteration-01/parent-review.json`. Preserve this review when appending iteration 02 decisions and evidence.

### Iteration 02 parent review

The category definitions and weights above are unchanged. These scores are reserved for the independent parent.

| Category                      | Weight | Parent score |
| ----------------------------- | ------ | ------------ |
| Visual hierarchy              | 20%    | 8            |
| Typography and numerals       | 20%    | 9            |
| Spacing and composition       | 15%    | 8            |
| Colour and contrast           | 15%    | 8            |
| Consistency and finish        | 10%    | 8            |
| Visual restraint              | 10%    | 9            |
| Distinctiveness and character | 10%    | 9            |
| Weighted total                | 100%   | 8.4          |

### Iteration 02 verification and capture provenance

The prescribed preview click/type actions repeatedly timed out; the alternative browser connector reported "The browser access host is unavailable". An isolated non-persistent Playwright/Chrome context then exercised the actual Storybook component tree and exported PNGs at CSS pixel scale. [Playwright screenshots](https://playwright.dev/docs/screenshots) documents page screenshots; [BrowserContext isolation](https://playwright.dev/docs/api/class-browsercontext) documents non-persistent contexts. These are actual rendered components, without image resizing or generated mockup content. Script and per-capture dimensions/URLs/states are in the iteration 02 artifacts.

Native development settings ran with task-owned user data at `C:/Users/tarik/.t3/tmp/irdashies-settings-iteration02-userdata`. The installed app/profile was not used. Initial launch hit port 3000 already in use and a watched-data/native-module rebuild lock; moving the task data outside the Vite tree and disabling the task-profile browser server resolved those setup issues without source architecture changes. Native maximize, restore, minimize (API explicitly reported minimized), and header double-click were observed. Window-control clearance is visible at compact and maximized sizes. Two native drag strokes did not change the recorded origin; free dragging remains unverified rather than passed. Windows capture delivers full-size JPEG; PNG copies preserve dimensions without resizing but do not remove that source compression. The browser wide PNG is a direct lossless 1920 by 1080 export and is the sharper type reference.

### 02 — independent parent review

The parent awards **8.4/10** under the unchanged settings rubric. Typography, restraint and brand character have reached 9: the actual logo/red identity is faithful, type roles are readable across representative sizes, and nested groups are calmer. Keep those gains rather than introducing another aesthetic direction. The parent also opened Workspace in the loaded Driver Tags story and verified Escape closes it and returns focus.

Hierarchy, composition, colour and consistency remain at 8. Header secondary selects need visible contextual labels and closer grouping with their parent row. Compact name-format choices need more even composition, and Driver Tags removal should be a quieter row-associated action rather than a full-width footer. Most importantly, Driver Tags assignment inputs still use borderless `#343d49` fills. The parent's rendered DOM inspection confirmed 0px borders for ID/name/label fields. Fill contrast against `#1b222b` is only 1.46:1, or 1.28:1 against raised `#242c36`. Bring legacy fields into the semantic control system and verify actual field boundaries/focus/errors, not just button samples.

Consider an honest, small font sample driven by the chosen overlay font/weight/size in General appearance: the settings font is deliberately independent, so the user currently has no immediate sample within that form. This is a targeted configuration preview, not a reason to invent telemetry panels. Full review details and the exact scores are preserved in `artifacts/settings-design/iteration-02/parent-review.json`. Native free dragging remains an explicitly unverified implementation concern; it is not being used to invent a visual-score failure.

### Verification and native limitation

Evidence uses the real isolated Storybook tree and in-memory synthetic fixtures. The prescribed preview rendered the progress image. Two wide screenshot attempts saved 1280 by 720 PNGs although `innerWidth/innerHeight` reported 1920 by 1080. Exact exports therefore use the existing isolated non-persistent Chrome capture strategy; PNG header dimensions are validated against CSS viewports. Nothing is resized to simulate a larger viewport.

The same task-owned native profile outside the watched tree was reused at `C:/Users/tarik/.t3/tmp/irdashies-settings-iteration02-userdata`, via supported `npm start -- -- --user-data-dir=...`. Two supported `sky.drag` strokes, from header points (300,65) and (300,15), moved the pointer but left origin at (879,370), dimensions 802 by 701. Free header dragging remains **unverified**. The API exposes one drag stroke without a hold-duration parameter; these observations do not establish whether the cause is automation or Electron behavior. No drag-region workaround or architecture change was introduced. Iteration 02 native control results remain preserved. The isolated development process is stopped after this investigation; Storybook stays running. Installed user data, app and OS settings were not changed.

### 03 changelog and parent review gate

Added semantic field roles and explicit legacy opt-ins, associated assignment errors, compact row removal, labelled Header/Footer subgrids, stable name choices and an honest font sample. Actual logo artwork, red identity, settings typography and restrained surfaces remain unchanged. New behavioral tests cover secondary-property updates and the sample; browser checks exercise duplicate correction/removal, selected defaults and contrast.

| Category                      | Weight | Iteration 03 parent score |
| ----------------------------- | ------ | ------------------------- |
| Visual hierarchy              | 20%    | 9                         |
| Typography and numerals       | 20%    | 9                         |
| Spacing and composition       | 15%    | 9                         |
| Colour and contrast           | 15%    | 9                         |
| Consistency and finish        | 10%    | 9                         |
| Visual restraint              | 10%    | 9                         |
| Distinctiveness and character | 10%    | 9                         |
| Weighted total                | 100%   | 9.0                       |

### Parent review and stopping decision

The parent independently reviewed the compact Header, name grid and Driver Tags error/focus captures, medium General font sample, and full-resolution wide Footer. Source inspection confirms the font sample uses the existing configured overlay classes and that semantic field roles are explicit opt-in utilities. Test, lint/type and Storybook build logs support the implementation report.

The remaining four categories now earn 9. Visible secondary labels and proximity establish hierarchy; the name grid, compact removal actions and bounded form column resolve composition; semantic field boundaries and written errors resolve contrast and finish. Typography, restraint and the existing red/logo identity retain their previous 9. The font sample supplies useful configuration feedback without ornamental content. Detailed category reasoning is recorded in `artifacts/settings-design/iteration-03/parent-review.json`.

The aesthetic loop stops here for the reviewed settings scope. Weighted progress is **6.3 baseline → 7.7 iteration 01 → 8.4 iteration 02 → 9.0 iteration 03**. These are single-reviewer heuristic judgements under the unchanged seven-category rubric, not validated VisAWI scores, user-study results or an application-wide accessibility certification. Racing overlay aesthetic scores are unchanged.

Native free dragging remains **unverified**: supported automation moved the pointer without changing the window origin. This evidence does not distinguish an automation limitation from application behavior. Prior native window-control checks remain recorded separately; no live iRacing session is claimed. The twenty exact-resolution browser captures and seventeen rendered contrast samples cover representative states, not every possible custom colour or control. Existing overlay web-font loading and fallback behavior remain.

The visual iteration handoff was uncommitted on `t3/settings-ui-redesign`. Publication preparation and the subsequent UX pass use a feature branch. Keep the token roles, brand constraints, fixture states and score history as the baseline for subsequent user-directed changes.

## PR review follow-up — 6 November 2026

The initial review covered representative views and ten selected tasks; it did not establish that every route, modal and repeated interaction was consistent. An exhaustive view audit is separate work. PR review exposed ten distinct issues across eleven threads, including duplicate reports of repeated move announcements. Preserve that coverage limit when interpreting the earlier scores.

- Use the shared `ConfirmDialog` for Reset Position, retaining the exact reset action/message while gaining Cancel-first focus, Tab containment, Escape dismissal and focus recovery.
- Reorder announcements include the new one-based position and item count so consecutive moves produce meaningful live-region changes. Restore focus to the used button after every move, using the other direction only at a boundary; keyed DOM reinsertion can otherwise blur a middle-row control.
- Legacy range tracks use the explicit `settings-track` role rather than a neutral control fill. Browser measurements, including composited CSS colours, give 4.94:1 against the Fuel panel and 5.20:1 against the legacy Inspector page. These are track/surrounding measurements, not a complete slider or screen-reader certification.
- A Fuel layout's instance ID remains in the persistent page description on all five tabs. Driver group triggers identify their row by name/ID; the selected group remains an accessible description. Appearance field headings sit at h4 below the h3 section.
- Below the lg breakpoint, the Fuel editor reserves 300px and its available-widget pool scrolls within 240px. The pool spans the column width; at lg the existing 450px row layout and 192px pool return. The compact rendered drop area is 265px high, and medium/wide drop areas are 415px. No horizontal page overflow was measured at 808, 1280 or 1920px.
- Choosing the current app-wide route returns focus to the disclosure trigger, since no pathname change occurs to trigger main-region focus. The Key Bindings fixture resets only the requested action, preserving other edited shortcuts.

Focused component regressions cover repeated moves in both directions, reset/cancel semantics, all Fuel tab identities, heading ranks, row-specific labels and same-route navigation. Browser fixtures additionally verify geometry, range contrast, live-region changes, focus recovery and single-shortcut reset isolation. The legacy Inspector is excluded from SettingsLoader; its contrast fixture is a standalone story and does not reintroduce a production route. Review media remains outside the source worktree.

Validation for this follow-up: full suite 5,703 passed / 4 skipped across 489 files; 251 settings tests across 37 files; TypeScript/ESLint, Storybook production build, formatting and diff checks passed. The isolated Chrome protocol reports no page errors. No additional live iRacing or native free-drag testing is claimed.

The subsequent review identified an additional saved-order edge case: Header/Footer arrays can retain IDs with no configuration. Such invisible entries must not count as move targets or announcement positions. Sort the rendered rows, then merge their new order into the original visible slots while retaining unconfigured IDs in their original slots. Disabled-but-configured rows remain visible and participate normally. A regression covers moves in both directions with hidden entries before, between and after the rendered rows, including accurate position feedback and preservation of the full saved order.

Validation of that edge-case follow-up: 5 SessionBarItemsList tests and the full local suite pass (5,704 passed / 4 skipped); TypeScript/ESLint, formatting and diff checks pass.

Prior parent iteration 02 scores remain 8 / 9 / 8 / 8 / 8 / 9 / 9, total 8.4. The parent alone awards iteration 03 scores under unchanged definitions and weights.

## Complete-view audit findings and coverage limits — 6 November 2026

The independent [complete settings audit](docs/research/settings-complete-view-audit.md) is pinned to `d936a4ec54b2860df73666e91046267b80e6db5c`. It preserves the score history above and the original seven-category rubric and weights. The earlier all-9 result covered representative views; it is not an all-pages assessment.

The exhaustive navigation inventory contains 100 base route/tab views across 34 widget routes and eight app-wide/bottom routes, 19 Radar section/depth views (one entry alias) and 18 repeated editor route/tabs: **136 distinct route/tab views**. Each was rendered at 808×656, 1280×800 and 1920×1080; all 100 base views also have separate LMU evidence. Compact/preferred review includes scrolling; wide review combines per-view geometry with representative visual inspection. The external ledger distinguishes that coverage explicitly.

**74 of 136 views have at least one aesthetic category below 9; 62 meet all seven targets in the inspected states.** Broadcast compact containment, Profile action menus, Radar's competing configuration layers, custom layout-editor treatment, action roles and Advanced Telemetry are the main discrepancies. General, common visibility forms and the refined Header/Footer subgrids remain strong examples. These are independent heuristic judgements, not real-user results or accessibility certification.

The full ledger has 479 rows: 406 inspected view/state rows, 54 shared menu/control rows, 17 native visual states blocked by the headless capture boundary and two unreachable candidate states. It indexes 2,380 exact-resolution screenshots. All media, fixtures and capture artifacts live outside the worktree in `C:/Users/tarik/.t3/review-media/settings-complete-view-audit`; exact evidence, category scores, priorities and limits are linked from the audit. Native dialogs/choosers are not silently counted as passed. Arbitrary combinations of configuration values are not additional navigation views.

The parent subsequently supplied `6cbc1fe5d7759be9bcba9ed96af691b7ce9978c0`. Its source diff fixes Reset Position's dialog family, reorder announcements/focus, compact Fuel sizing, selected range tracks/naming, persistent Fuel instance identity, appearance heading ranks, driver-specific group names, same-route focus and a shortcut fixture reset. The audit records these as newer-head corrections pending a rendered integration re-check; its baseline evidence and scores are not erased or presented as current-head validation. Widget Scale and navigation changes remain owned by their separate threads.

This audit makes no production UI or startup-size change. Keep the actual logo artwork, red identity, settings-owned typography, overlay preferences and telemetry/profile/storage/IPC semantics intact when addressing the findings. A future all-view claim requires rechecking the affected inventory rows, including compact and expanded/error states, rather than extending representative scores to unreviewed views.
