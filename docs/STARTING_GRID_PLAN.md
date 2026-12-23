# Starting grid overlay

Show qualifying results in a two-column irDashies overlay so viewers can read the full field before the race.

## In scope

- Give the Starting Grid its own position, size and settings. Keep the existing Broadcast tower grid card available.
- Offer “Hide Broadcast tower while grid is visible”. When the grid closes, respect the tower’s usual visibility settings, including when it was already hidden.
- Make automatic display during gridding optional. Allow manual control from the Broadcast Gantry.
- Fill rows left to right in filtered order without gaps. Allow aligned rows or a half-row stagger on the right.
- Use the order and times irDashies provides through useQualifyingResults, including its heat-race fallback. Keep the broadcast positions when a lap time is missing. Never present a generated slot as an official position.
- Show position, driver, team, car number and qualifying result. Highlight pole and its lap time in purple by default. Show gaps for the other drivers.
- Add a **Use League Mode nicknames** toggle to Starting Grid settings. When enabled, use the assigned nickname if available. Otherwise show the original driver name. This setting leaves class assignments and other overlays unchanged.
- Give grid numbers more horizontal padding, especially for double digits.
- Support three effects in both layouts. Continuous scroll moves the field upwards smoothly. Paged slide holds each group, then slides it upwards. Paged crossfade dissolves one group into the next.
- Let users choose how playback ends for all three effects. Play once and hide, loop from pole, or hold the final group on screen. Holding keeps the grid visible, so optional tower hiding still applies.
- Default to the dark style in the references. Also offer semi-transparent black with blur and a clear outer background that leaves driver cards visible.
- Group extra controls under Advanced Appearance. Set the outer background and driver card colours independently, each with 0–100% opacity. Allow users to change the pole highlight colour and adjust blur strength where supported.

## Class and car filters

| Mode           | Drivers shown                                                                       |
| -------------- | ----------------------------------------------------------------------------------- |
| Overall        | All eligible competitors in overall order, with class colours and overall positions |
| By Class       | Each class in sequence with its own heading                                         |
| My Class Only  | The player’s registered competition class, even after leaving the car               |
| Selected Class | One class chosen in settings or the Gantry, regardless of registration              |

In every mode, highlight each class pole-sitter and calculate gaps to that class’s pole time. Camera changes never affect class selection, visibility or playback.

- Use one shared car model exclusion list only for viewer-facing broadcast overlays, including the Starting Grid, tower, ticker, podium and events. A league can remove its Porsche safety car model while keeping other Porsche models. This removes every entry using the selected model, including any competitors using it.
- Use the shipped broadcast numbering for overall and class positions. If a safety car in P1 is excluded, the first remaining competitor displays as P1.
- Keep every vehicle visible and selectable in the Gantry camera controls. Operators can cut to an excluded safety car without adding it back to broadcast overlays. Leave all other overlays, shared telemetry and session results unchanged.
- Apply exclusions before grouping, calculating pole times and gaps, or counting drivers for pages and the Gantry’s Starting Grid progress indicator. Skip empty groups.
- Support shipped League Mode assignments in all four modes and the Gantry class selector. Present Pro and Pro-Am as separate grids with their own headings, pole times and gaps even when both use the same simulator class. Use normal simulator classes when League Mode is off.

## Broadcast Gantry

Give the operator a dedicated Starting Grid panel.

- Show or hide the grid, pause or resume playback, and restart from pole. Use fixed widths for the buttons, class selector and status fields so changes in text never shift the controls.
- Move to the previous or next group of drivers, or jump to a class.
- Select Auto to return control to the automatic presentation settings.
- Show an ON AIR indicator and the visible range, such as “13–24 of 48”.
- Show the controls during warmup, gridding, formation laps and the first racing lap. Close the grid at green and allow the operator to recall it until the first competitor starts lap 2. At that point hide the controls, close any remaining grid and release tower suppression.
- In the overall grid, show a class colour beside each driver only when the field has multiple classes.

## Adjustable playback settings

| Setting                             | Default               |
| ----------------------------------- | --------------------- |
| Visible rows                        | 6 (up to 12 drivers)  |
| Continuous scroll speed             | 1 row every 2 seconds |
| Page display duration               | 8 seconds             |
| Slide or crossfade duration         | 0.7 seconds           |
| Initial hold before scrolling       | 3 seconds             |
| Final hold before hiding or looping | 3 seconds             |

## Feasibility

League Mode can match a rule by driver name without changing the displayed name. Only the separate Nickname field overrides it. The upstream league engine preserves the original name in `SimUserName` when it overrides `UserName`. Use `SimUserName ?? UserName` for original names.

Use the classes and qualifying results supplied by [League Mode](https://github.com/tariknz/irdashies/pull/1043). Keep its global hide rules separate from broadcast exclusions.

Reuse the [shipped broadcast filter](../src/frontend/domain/broadcast/excludedCars.ts) from [PR #972](https://github.com/tariknz/irdashies/pull/972). Pass qualifying results through `competitorsOnly` so the grid follows the same exclusions and numbering as the other broadcast graphics.

The [Broadcast tower](../src/frontend/components/Broadcast/Broadcast.tsx) already shows a compact grid during the pre-race phase. The [qualifying grid hook](../src/frontend/domain/standings/useQualifyingGrid.ts) provides results and a heat-race fallback. Verify missing positions before displaying them.

Test whether the transparent overlay window can blur the game behind it. A translucent tint is a possible fallback.

The [tower visibility check](../src/frontend/components/Broadcast/Broadcast.tsx) can hide the whole tower temporarily. The compact grid setting only affects the card. If enabled, that card could return when the standalone grid ends before green.

## Implementation plan

1. **Qualifying data.** Build a pure projection of session drivers and qualifying results after the existing broadcast filter. Test heat races, league classes, nicknames, missing times and excluded cars. Compare the resulting order to the tower.
2. **Widget and settings.** Register a disabled, single-instance Broadcast module. Keep preferences in the dashboard. Use the same two-column cards for the live overlay and settings preview. Check both layouts, long names, double digits and all three backgrounds.
3. **Playback.** Build a timeline from the visible field, class boundaries and timing controls. Use a shared clock for commands and local browser animation for motion. Check page changes, partial pages, holds, loops and completion with deterministic tests.
4. **Live controls.** Publish a typed playback snapshot through the existing channel bus for Electron and OBS. Validate Gantry commands in main. Drive the grid, tower suppression and Gantry status from that snapshot. Test green, manual recall, disconnect, session change and replay rewind. Camera selection stays independent.
5. **Verification.** Run targeted tests, type checking, lint and curated replay validation. Capture the grid and changed controls. Check native blur over iRacing separately if the development host cannot run the simulator.

The proposed defaults are aligned rows, overall order, continuous scrolling and one pass. Keep automatic display and tower hiding opt-in. When no matching class or qualifying data exists, leave the tower alone.
