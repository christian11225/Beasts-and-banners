# Controls — Beasts & Banners

Beasts & Banners is played with **keyboard and mouse on a desktop browser**. There are
no touch controls; the game shows a warning on touch-only devices. This reference
matches the in-game **How to Play** screen and the input handling in
[`src/ui/game.ts`](../src/ui/game.ts).

## Selection

| Input | Action |
|---|---|
| Left click | Select a single company or building. |
| Left drag | Box-select multiple companies. |
| Shift + click / drag | Add to or remove from the current selection. |
| Double click | Select all companies of the same type on screen. |

## Camera

| Input | Action |
|---|---|
| Arrow keys | Pan the camera. |
| Middle mouse drag | Pan the camera. |
| Mouse wheel | Zoom around the pointer (limited to 0.45–1.8×). |
| Click the minimap | Jump the camera to that location. |

## Orders

| Input | Action |
|---|---|
| Right click | Context order: move, attack an enemy, harvest (carts on a vein or yard), or set a rally point when a production building is selected. |
| **A** + left click | Attack Move: move to the destination, engaging enemies on the way. |
| **P** + left click | Patrol: click waypoints; Shift+click adds waypoints to the loop. |
| **S** | Stop: clear all orders of the selected companies. |
| **H** | Hold position. |
| Shift + order | Queue the order instead of replacing the current one. |
| **Esc** | Cancel the active placement/targeting mode first; if no mode is active, open/close the pause menu. |

Attack Move and Patrol require at least one own company in the selection. Orders can
also be issued from the **Orders** tab in the sidebar.

## Control groups

| Input | Action |
|---|---|
| Ctrl + 1–9 (or Alt + 1–9) | Assign the current selection to that control group. |
| 1–9 | Recall the group. |
| Press the same digit twice quickly | Recall and center the camera on the group. |
| On-screen group buttons (1–9) | Click to recall, Shift+click to assign, double-click to center. |

## Building and training (sidebar)

The sidebar has three tabs: **Build**, **Train** and **Orders**.

1. **Build tab** — click a building to enqueue it (gold is reserved immediately).
   When fabrication finishes, click **Place** and click a valid tile inside your build
   radius. **Esc** cancels placement. Cancelling an order refunds 100% before it
   starts and 75% while in progress.
2. **Walls and gates** — chosen from the Build tab and dragged directly on the map in
   straight lines (a single drag is limited to 128 segments), outside the shared build
   queue. Finished walls block movement; destroyed segments become passable again.
   Gates open automatically for you and your allies.
3. **Train tab** — select a production building (or pick one from the producer
   dropdown), then click a unit to train it. One order trains a full company of ten
   visible soldiers for regular infantry/ranged/cavalry. Right click with a producer
   selected to set its rally point. Each building queues up to 5 production orders.
4. **Repair** — select a damaged building and use the repair action in the sidebar to
   toggle repairs. Repairs cost 0.25 gold per restored hit point.

## Pause, audio and match flow

| Input | Action |
|---|---|
| **Esc** or the pause button (Ⅱ) | Pause/resume. The simulation stops; no match time passes. |
| Volume slider (top bar or pause menu) | Adjust sound volume. |
| Pause menu | Resume, adjust volume, or exit to the skirmish setup. |

The game **auto-pauses when the browser tab is hidden**. If your Keep is destroyed you
are eliminated and become a spectator: you can watch but not issue orders. The match
ends when only one team remains (Conquest); the results screen offers **Rematch** and
**Back to Skirmish**.

## Skirmish setup (menu)

- **Quick Start** — immediately starts a 1v1 against a Normal AI on Ember Crossing.
- **Skirmish** — choose a map, a preset (1v1, 2v2, 4v4, Free-for-All) and configure
  each slot: control (Human / AI / Closed), faction, team (1–8), start position
  (Auto or a specific slot) and, for AI slots, difficulty (Easy / Normal / Hard).
  Exactly one human player is required; all other active slots are AI.
- Setup is saved in the browser's local storage and restored on the next visit.

## AI difficulty reference

| Difficulty | Think interval | Attack interval | Attacks when army ≥ | Behavior |
|---|---|---|---|---|
| Easy | 60 ticks (3 s) | 240 ticks (12 s) | 5 companies | Reacts slowly, attacks with a larger army. |
| Normal | 30 ticks (1.5 s) | 140 ticks (7 s) | 3 companies | Balances production and pressure. |
| Hard | 15 ticks (0.75 s) | 90 ticks (4.5 s) | 2 companies | Reacts faster, builds counters, withdraws from fortified gates to prepare siege. |

(Intervals from `THINK_INTERVAL`, `ATTACK_INTERVAL` and `ARMY_THRESHOLD` in
[`src/simulation/ai.ts`](../src/simulation/ai.ts), at 20 ticks per second.)
