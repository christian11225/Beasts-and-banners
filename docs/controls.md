# Controls — Beasts & Banners

Beasts & Banners is played with **keyboard and mouse on a desktop browser**. There are
no touch controls; the game shows a warning on touch-only devices. This reference
matches the in-game **How to Play** screen and the input handling in
[`src/ui/game.ts`](../src/ui/game.ts).

## Selection

| Input | Action |
|---|---|
| Left click | Select a single company, cart, machine or building using the rendered sprite bounds. |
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
| **A** + left click | Attack Move: move to the destination, engaging enemies on the way. Click directly on a visible enemy to attack that exact target with all selected companies instead. Explicit attack targets are marked with a red target ring; in Attack Move mode the hostile entity under the cursor is highlighted. |
| **P** + left click | Patrol: click waypoints; Shift+click adds waypoints to the loop. |
| **S** | Stop: clear all orders of the selected companies. |
| **H** | Hold position. |
| Shift + order | Queue the order instead of replacing the current one. |
| **Esc** | Cancel the active placement/targeting mode first; if no mode is active, open/close the pause menu. |

Attack Move and Patrol require at least one own company in the selection. Orders can
also be issued from the **Orders** tab in the sidebar.

Gold Carts without an explicit yard order deliver to the active Gold Yard nearest to
their gold vein and re-evaluate that choice every trip, so a new yard closer to the
gold is used immediately. Right-click a Gold Yard with a cart selected to lock it to
that yard.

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
   radius. **Base Camps are the exception:** they may be placed anywhere in currently
   visible territory, even outside every build range, and grant their own smaller
   8-tile build radius. The placement preview draws the actual Keep/Base Camp range outline.
   **Esc** cancels placement. Cancelling an order refunds 100% before it starts
   and 75% while in progress. If storage destruction removes refund capacity, the
   remainder is shown as pending and paid automatically when space opens.
2. **Walls and gates** — chosen from the Build tab and dragged directly on the map in
   straight lines (a single drag is limited to 128 segments), outside the shared build
   queue. Finished walls block movement; destroyed segments become passable again.
   Gates open automatically for you and your allies.
3. **Train tab** — select a production building (or pick one from the producer
   dropdown), then click a unit to train it. One order trains a full company of ten
   visible soldiers for regular infantry/ranged/cavalry. Right click with a producer
   selected to set its rally point. Each building queues up to 5 production orders.
   Buttons show price, company size, speed, defense/HP, attack, range and army-place
   cost. Houses add 5 army places (10 base, 30 maximum); each storage building adds
   1,500 finite gold capacity. Build another Treasury / Spoils Hoard / Gold Vault
   when full.
4. **Repair** — select a damaged building and use the repair action in the sidebar to
   toggle repairs. Repairs cost 0.25 gold per restored hit point.

## Pause, audio and match flow

| Input | Action |
|---|---|
| **Esc** or the pause button (Ⅱ) | Pause/resume. The simulation stops; no match time passes. |
| Volume slider (top bar or pause menu) | Adjust sound volume. |
| Pause menu | Resume, adjust volume, or exit to the skirmish setup. |

The game **auto-pauses when the browser tab is hidden**. If your Keep is destroyed you
fight on from your remaining buildings and Base Camps. You are only eliminated when
every building except walls and gates is destroyed; eliminated players become
spectators: you can watch but not issue orders. The match
ends when only one team remains (Conquest); the results screen offers **Rematch** and
**Back to Skirmish**.

## Skirmish setup (menu)

- **Quick Start** — immediately starts a 1v1 against a Normal AI on Ember Crossing.
- **Skirmish** — choose Ember Crossing (96×96), Hollowwood Basin (128×128) or
  The Broken March (160×160), a preset (1v1, 2v2, 4v4, Free-for-All) and configure
  each slot: control (Human / AI / Closed), faction, team (1–8), start position
  (Auto or a specific slot) and, for AI slots, difficulty (Easy / Normal / Hard).
  Exactly one human player is required; all other active slots are AI.
- Setup is saved in the browser's local storage and restored on the next visit.

## AI difficulty reference

| Difficulty | Think interval | Attack interval | Attack threshold / group | Behavior |
|---|---|---|---|---|
| Easy | 90 ticks (4.5 s) | 1,800 ticks (90 s) | 2 / 1 company | Mainly defensive; 8 military places, production every 18 s, leashed home defense, a preventive light tower (up to 3 when threatened), cavalry from heavy production, and occasional raids only against visible nearby units. |
| Normal | 35 ticks (1.75 s) | 600 ticks (30 s) | 3 / up to 6 companies | 14 military places, production every 10 s, with a home reserve. |
| Hard | 25 ticks (1.25 s) | 480 ticks (24 s) | 3 / up to 7 companies | 16 military places, production every 9 s; builds counters and withdraws from fortified gates to prepare siege. |

Every difficulty also builds a straight defensive wall line with a gate in front of
its home once it has an active Barracks and at least `attack threshold + 2`
companies: 5 segments on Easy, 7 on Normal and 9 on Hard. Unit production gets gold
priority, so walls never delay the opening economy or advanced production.

(Intervals from `AI_BALANCE` in
[`src/game-data/balance.ts`](../src/game-data/balance.ts), at 20 ticks per second.
Every difficulty uses the same fog-filtered information as the human player;
hidden units are not live targets and unexplored starts are not attack destinations.)
