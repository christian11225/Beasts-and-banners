# Balance Reference — Beasts & Banners

This document mirrors the data-driven game balance in [`src/game-data`](../src/game-data).
It is a reference for playtesting and design discussion; **the source files are the
authority**. If a number here and a number in `src/game-data` disagree, the code wins.

All time values are derived from the simulation rate of **20 ticks per second**
(`BALANCE.ticksPerSecond`). Training and build times below include faction bonuses
where they apply. "DPS" is a weapon's damage per attack divided by its cooldown in
seconds, before armor and bonus multipliers; a regular company deals its damage as one
combined volley, not per visible member.

## Global rules (`balance.ts`)

| Setting | Value | Notes |
|---|---|---|
| Simulation rate | 20 ticks/s | All tick values in game data use this rate. |
| Starting gold | 700 | Per player. |
| Starting forces | 1 basic company + 1 scout + 1 Keep | The Keep is the start building. |
| Army places | 10 base / 30 maximum | Each active House adds 5; Gold Carts cost 0. Used and reserved places are shown separately. |
| Company size | 10 visible members | Regular infantry/ranged/cavalry orders field 10 members sharing one health pool. Scouts, siege, beasts and carts are single entities. |
| Cancel refund | 100% not started / 75% in progress | Applies to build and production orders; see the conserved pending-refund rule below. |
| Repair cost | 0.25 gold per HP | Identical for all factions; faction bonuses change speed only. |
| Repair speed | 4 HP/tick base | Humans: 5 HP/tick on towers and gates (see factions). |
| Gold Cart price | 200 gold | Replacement cart; the first cart is included with a Gold Yard. |
| Gold Cart cargo | 75 gold/trip | 100 ticks harvesting + 40 ticks unloading per trip. |
| Liquid gold capacity | 1,500 | Spendable gold held directly by the player. |
| Storage capacity | +1,500 per active storage building | Treasury / Spoils Hoard / Gold Vault; finite, raidable registered reserve. |
| Build queue | 5 shared build orders | Reservations are checked across every queue. |
| Production queue | 5 orders per building | |
| Match length target | 15–25 minutes (Normal) | Design target only; no timer ends the match. |

### Finite gold and conserved refunds

`player.gold` is total spendable gold, including registered gold inside active
storage. Income fills the 1,500 liquid pool first and then active storage. Spending
uses liquid gold first and releases stored reserve only when needed. A cart whose
unload cannot fit keeps its remaining cargo; it never deletes gold or overfills a
vault. Building another storage building or spending gold opens space for the next
unload.

Gold Carts without an explicit yard order deliver to the active Gold Yard nearest
to their gold vein and re-evaluate that choice at the end of every loading stop, so
a newly built yard closer to the gold shortens the route immediately. Right-clicking
a Gold Yard with a cart selected locks it to that yard; replacement after a yard is
destroyed also goes to the yard nearest to the vein, not the first one built.

Active build/production orders reserve their possible refund against capacity.
Cancellation still owes exactly 100% before start or 75% after start. If destruction
removed the necessary capacity, only the amount that fits is paid immediately and
the remainder is shown as **pending refund**. It is not spendable and is paid
automatically exactly once when space becomes available. Non-storage orders are
blocked while refund debt is unbacked; storage remains buildable as the recovery
path. Mining and raids cannot bypass the reserved capacity. Eliminating a player
clears that player's gold, pending refunds and registered storage reserve.

Scouts steal registered stored gold only: **Scout Rider 45**, **Wolf Scout 60** and
**Glade Scout 40** per successful attack. A full raider does not drain the victim or
consume an attack cooldown. Scouts can raid only storage that currently contains
gold; an empty vault must be attacked by regular military units. Currently visible
enemy storage shows its exact amount, while a last-seen storage marker shows `?`
rather than leaking current contents. Destroying storage destroys its registered
reserve.

## AI pacing and information (`AI_BALANCE` in `balance.ts`)

AI difficulties change decisions and pacing only: no free gold, hidden stats or
extra vision. Military population includes active companies **and reserved
production orders**. Basic production reserves places for advanced units so a
capped army can still contain cavalry, beasts and siege.

| Setting | Easy | Normal | Hard |
|---|---:|---:|---:|
| Think interval | 90 ticks / 4.5 s | 35 ticks / 1.75 s | 25 ticks / 1.25 s |
| First military production | 600 ticks / 30 s | 240 ticks / 12 s | 180 ticks / 9 s |
| Production interval | 360 ticks / 18 s | 200 ticks / 10 s | 180 ticks / 9 s |
| Military population cap | 8 | 14 | 16 |
| Maximum queued military orders | 1 | 2 | 3 |
| First attack window | 1,800 ticks / 90 s | 450 ticks / 22.5 s | 300 ticks / 15 s |
| Attack interval | 1,800 ticks / 90 s | 600 ticks / 30 s | 480 ticks / 24 s |
| Attack threshold / group size | 2 / 1 | 3 / 6 | 3 / 7 |
| Defensive wall ring radius (incl. gate) | 4 tiles | 5 tiles | 6 tiles |
| Wall line cooldown | 1,200 ticks / 60 s | 900 ticks / 45 s | 700 ticks / 35 s |
| Defense leash (Easy) | 8 tiles | — | — |

Easy builds basic infantry/ranged companies plus cavalry from a heavy production
building, uses a leashed defensive attack-move near its home anchor, builds one
preventive light tower and up to three when threatened, does not assist allied
attacks and only raids a visible unit within 14 tiles with one company.
Consequently, Easy can remain passive against a distant idle player; this
defensive bias is intentional but remains a playtest-tuning point. Normal and
Hard retain a home reserve instead of sending every company.

Every difficulty closes its whole home village with a rectangular wall ring
around its home anchor (Keep, or a Base Camp when the Keep has fallen) plus
exactly one gate on the side facing the nearest explored enemy start. The ring
radius grows to enclose every own non-passage building (forward Base Camps
excluded) and may shift a few tiles to clear terrain, veins and buildings. One
side is built per cooldown from the surplus above the reserve, the gate goes
first, and destroyed segments are rebuilt. A flood-fill connectivity check
rejects any ring/gate plan that would seal own units or gold carts away from
the gate, and new standard buildings are always placed inside the established
ring with gate approaches kept clear. Walls are only planned once the AI has an
active Barracks and at least `attack threshold + 2` military companies, and unit
production gets gold priority, so walls never delay the opening economy or the
advanced tech tree. Own and allied units pass through the gate.
All difficulties select targets through the same fog-filtered view as the human:
current enemies must be visible, buildings may be remembered only as last-seen
positions, and unexplored starts are not attack destinations. Scouts explore the
frontier between explored and unknown tiles. Explicit attack orders clear a
hidden target and retain only its last-seen point.

## Damage matrix (`balance.ts`)

Multiplier applied when a damage type hits an armor class. Weapon `bonusVs`
multipliers and defender `incomingDamageMultipliers` apply on top of this matrix.

| Damage type \ Armor class | Unarmored | Light | Heavy | Structure |
|---|---|---|---|---|
| Melee | 1 | 1 | 0.85 | 0.5 |
| Piercing | 1 | 1 | 1.25 | 0.75 |
| Ranged | 1.15 | 1 | 0.7 | 0.4 |
| Siege | 1 | 1 | 1 | 1.5 |

Design intent: melee is strong against structures only via numbers, piercing is the
anti-armor tool, ranged fire is weak against heavy armor and structures, and siege is
the dedicated structure-breaker.

Fortifications follow one extra central rule (`nonSiegeVsPassage`): weapons on units
without the `siege` tag have their effective wall/gate bonus multiplied by **0.15
(walls) / 0.35 (gates)**, so regular companies barely scratch fortifications while
siege-tagged units (rams, trebuchet, golem, ballista) keep their full data-derived
damage. Automatic target acquisition never selects walls or gates at all: companies
only engage buildings and enemy units on their own, and breaking a fortification
always requires an explicit attack order.

## Factions (`factions.ts`)

| Faction | Playstyle | Bonus |
|---|---|---|
| The Ironbound Crown (`humans`) | Reliable combined arms, heavy cavalry and ranged siege. | Towers and gates repair 25% faster (5 instead of 4 HP/tick) for the same gold per HP. No bonus on the Keep. |
| The Ashvein Clans (`orcs`) | Early pressure, gold-route raids and forced defenses. | Basic infantry and Wolf Scouts train 15% faster (×0.85 time), with no price discount. |
| The Thornveil Enclave (`elves`) | Information advantage, mobile ranged companies and guided war beasts. | Glade Scouts and Watchposts have 20% greater sight (×1.2). Shared team vision works the same for all factions. |

## Units (`units.ts`)

Regular companies field 10 visible members per order and share one health pool;
visible members fall as the pool drops, and damage scales with survivors. Scouts,
siege engines, war beasts and Gold Carts are single entities.

### The Ironbound Crown (humans)

| Unit | Role | Armor | Cost | Train | HP | Speed | Sight | Pop | Damage (type) | DPS | Range | Produced by |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Shieldguard | Line infantry | Heavy | 130 | 10 s | 1000 | 1.7 | 6 | 1 | 12 (melee) | 12.0 | 1.5 | Barracks |
| Royal Pikemen | Anti-cavalry spears | Light | 120 | 9 s | 900 | 1.6 | 6 | 1 | 10 (melee) | 8.3 | 1.5 | Barracks |
| Crossbow Company | Ranged company | Light | 150 | 11 s | 700 | 1.7 | 7 | 1 | 14 (piercing) | 9.3 | 6 | Barracks |
| Iron Knights | Heavy cavalry | Heavy | 260 | 16 s | 1400 | 3.4 | 8 | 1 | 22 (melee) | 20.0 | 1.5 | Royal Stables |
| Scout Rider | Scout | Light | 70 | 5 s | 220 | 4.6 | 11 | 1 | 5 (melee) | 5.0 | 1.5 | Barracks |
| Siege Ram | Siege ram | Heavy | 210 | 15 s | 600 | 1.3 | 6 | 1 | 60 (siege) | 30.0 | 1.5 | Siege Workshop |
| Field Trebuchet | Siege artillery | Light | 320 | 21 s | 380 | 1.0 | 8 | 1 | 90 (siege) | 20.0 | 12 (min 4) | Siege Workshop |
| Firepot Company | Splash ranged company | Light | 170 | 13 s | 650 | 1.5 | 7 | 1 | 22 (ranged) | 9.8 | 4.5 | Barracks |
| Gold Cart | Gold harvester | Unarmored | 200 | 6 s | 300 | 2.6 | 6 | 0 | — | — | — | Gold Yard |

### The Ashvein Clans (orcs)

Training times include the 15% orc bonus where it applies.

| Unit | Role | Armor | Cost | Train | HP | Speed | Sight | Pop | Damage (type) | DPS | Range | Produced by |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Axe Mob | Light infantry | Unarmored | 105 | 6.8 s | 800 | 2.1 | 6 | 1 | 9 (melee) | 11.3 | 1.5 | War Camp |
| Hook Spears | Anti-cavalry spears | Light | 120 | 7.7 s | 850 | 1.7 | 6 | 1 | 10 (melee) | 8.3 | 1.5 | War Camp |
| Ash Slingers | Light ranged company | Unarmored | 125 | 8.5 s | 650 | 1.8 | 7 | 1 | 8 (ranged) | 6.2 | 5 | War Camp |
| Boar Riders | Light cavalry | Light | 205 | 14 s | 1100 | 3.6 | 8 | 1 | 16 (melee) | 16.0 | 1.5 | Runeforge |
| Wolf Scout | Scout | Unarmored | 65 | 4.3 s | 180 | 4.8 | 11 | 1 | 4 (melee) | 4.4 | 1.5 | War Camp |
| Stone Golem | Living siege beast | Heavy | 330 | 30 s | 2200 | 1.0 | 6 | 2 | 45 (siege) | 18.0 | 1.5 | Runeforge |
| Ironjaw Ram | Siege ram | Heavy | 230 | 17 s | 750 | 1.4 | 6 | 1 | 80 (siege) | 44.4 | 1.5 | Scrapworks |
| Marrow Ogre | Heavy melee beast | Heavy | 240 | 18 s | 1500 | 1.4 | 6 | 2 | 32 (melee) | 20.0 | 1.6 | Runeforge |
| Spoils Cart | Gold harvester | Unarmored | 200 | 6 s | 300 | 2.6 | 6 | 0 | — | — | — | Spoils Yard |

### The Thornveil Enclave (elves)

| Unit | Role | Armor | Cost | Train | HP | Speed | Sight | Pop | Damage (type) | DPS | Range | Produced by |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Grove Blades | Light infantry | Light | 115 | 8.5 s | 750 | 2.2 | 7 | 1 | 9 (melee) | 12.0 | 1.5 | Warden Hall |
| Thorn Wardens | Anti-cavalry spears | Light | 135 | 9.5 s | 900 | 1.8 | 6 | 1 | 11 (melee) | 9.2 | 1.5 | Warden Hall |
| Longbow Company | Ranged company | Light | 165 | 11.5 s | 680 | 1.8 | 8 | 1 | 13 (ranged) | 9.3 | 7 | Warden Hall |
| Stag Riders | Light cavalry | Light | 215 | 14.5 s | 1000 | 3.8 | 8 | 1 | 14 (melee) | 15.6 | 1.5 | Beast Grove |
| Glade Scout | Scout | Unarmored | 75 | 5.5 s | 160 | 5.0 | 14.4 | 1 | 4 (melee) | 4.0 | 1.5 | Warden Hall |
| War Elephant | War beast platform | Heavy | 350 | 32 s | 2600 | 1.5 | 7 | 2 | 30 (ranged) | 15.0 | 5 | Beast Grove |
| Thorn Ballista | Siege artillery | Light | 260 | 19 s | 420 | 1.1 | 8 | 1 | 70 (piercing) | 17.5 | 9 | Thornwright Lodge |
| Briar Colossus | Heavy guardian beast | Heavy | 310 | 24 s | 2000 | 0.9 | 7 | 2 | 38 (melee) | 16.9 | 1.8 | Beast Grove |
| Gold Wain | Gold harvester | Unarmored | 200 | 6 s | 300 | 2.6 | 6 | 0 | — | — | — | Gold Exchange |

Glade Scout sight shows the elven ×1.2 bonus (base 12). The three Gold Cart variants
have identical economy stats; only the name differs.

### Weapon details

| Unit | Cooldown | Setup | Splash | Fire while moving | Bonus / penalty vs target roles |
|---|---|---|---|---|---|
| Shieldguard | 1.0 s | — | — | no | light infantry ×1.25 |
| Royal Pikemen | 1.2 s | — | — | no | light cavalry ×2, heavy cavalry ×2, beasts ×2 |
| Crossbow Company | 1.5 s | — | — | no | heavy infantry ×1.75, spear infantry ×1.5, beasts ×1.5; structures/walls/gates ×0.75 |
| Iron Knights | 1.1 s | — | — | no | ranged ×1.5, siege ×1.75, harvesters ×1.75, light infantry ×1.25, light cavalry ×1.5 |
| Scout Rider | 1.0 s | — | — | no | none (limited target list: light/ranged infantry, scouts, harvesters) |
| Siege Ram | 2.0 s | — | — | no | walls ×1.5, gates ×2; **structures only** — cannot attack mobile units |
| Field Trebuchet | 4.5 s | 2 s | 1.5 tiles | no | structures ×1.5, walls/gates ×1.25, beasts ×1.5, heavy infantry/cavalry ×1.25, siege ×1.25; light infantry ×0.75, scouts ×0.5; min range 4 |
| Firepot Company | 2.25 s | — | 1.25 tiles | no | light infantry ×1.2, heavy infantry ×1.35, beasts ×1.25; structures ×0.35, walls/gates ×0.2; takes ×1.25 melee damage |
| Axe Mob | 0.8 s | — | — | no | ranged ×1.25, scouts ×1.25 |
| Hook Spears | 1.2 s | — | — | no | light cavalry ×2, heavy cavalry ×2, beasts ×2 |
| Ash Slingers | 1.3 s | — | — | no | light infantry ×1.5, scouts ×1.5; heavy infantry/cavalry ×0.75, beasts ×0.75, structures ×0.5 |
| Boar Riders | 1.0 s | — | — | no | harvesters ×1.75, siege ×1.75, ranged ×1.25 |
| Wolf Scout | 0.9 s | — | — | no | none (limited target list) |
| Stone Golem | 2.5 s | — | — | no | walls ×1.5, gates ×1.25, structures ×1.25, light infantry ×1.25 |
| Ironjaw Ram | 1.8 s | — | — | no | gates ×2.5, walls ×1.25; **structures only** |
| Marrow Ogre | 1.6 s | — | — | no | ranged infantry ×1.5, heavy infantry ×1.25, structures ×0.75; takes ×1.25 piercing and ×0.85 ranged damage |
| Grove Blades | 0.75 s | — | — | no | ranged ×1.25, siege ×1.25, harvesters ×1.25 |
| Thorn Wardens | 1.2 s | — | — | no | light cavalry ×2, heavy cavalry ×2, beasts ×2 |
| Longbow Company | 1.4 s | — | — | no | heavy infantry ×1.5, spear infantry ×1.25; structures/walls/gates ×0.5 |
| Stag Riders | 0.9 s | — | — | no | ranged ×1.5, harvesters ×1.5, siege ×1.25 |
| Glade Scout | 1.0 s | — | — | no | none (limited target list) |
| War Elephant | 2.0 s | — | — | **yes** | light infantry ×1.25, ranged ×1.25; structures/walls/gates ×0.5; cannot target heavy cavalry or other beasts |
| Thorn Ballista | 4.0 s | 1.5 s | — | no | heavy infantry/cavalry ×1.5, beasts ×1.5, siege ×1.25, structures ×1.5, walls/gates ×1.25; light infantry ×0.6, scouts ×0.6, ranged ×0.85 |
| Briar Colossus | 2.25 s | — | — | no | light/heavy cavalry ×1.5, siege ×1.25, structures ×0.8; takes ×1.2 piercing, ×0.75 ranged and ×0.9 melee damage |

Scouts have limited normal target lists. Their storage raid amounts are 45 gold
(Scout Rider), 60 (Wolf Scout) and 40 (Glade Scout) per successful attack; see the
finite-gold rules above.

### Defender-specific damage modifiers

Applied on top of the central damage matrix:

| Defender | Modifiers |
|---|---|
| Stone Golem | Ranged ×0.5 (resists arrows), piercing ×1.25, siege ×1.25 |
| War Elephant | Siege ×1.5 |

## Buildings (`buildings.ts`)

Twelve shared roles, each with a faction-flavored variant with identical role behavior.
All buildings have the `structure` armor class. Walls and gates are placed directly
from the map outside the shared build queue.

| Role | Humans | Orcs | Elves | Cost | Build | HP | Sight | Footprint | Requires | Build radius |
|---|---|---|---|---|---|---|---|---|---|---|
| Main | Keep | Warhold | Highgrove | — | — | 3000 | 10 | 3×3 | — | 14 |
| Gold drop-off | Gold Yard | Spoils Yard | Gold Exchange | 250 | 15 s | 1200 | 7 | 3×2 | Main | — |
| Basic production | Barracks | War Camp | Warden Hall | 180 | 12 s | 1000 | 7 | 2×2 | Main | — |
| Heavy production | Royal Stables | Runeforge | Beast Grove | 300 | 18 s | 1400 | 7 | 3×2 | Basic prod. | — |
| Siege production | Siege Workshop | Scrapworks | Thornwright Lodge | 320 | 20 s | 1100 | 7 | 3×2 | Basic prod. | — |
| Expansion | Base Camp | Raid Camp | Grove Camp | 300 | 10 s | 600 | 9 (10.8 elves) | 1×1 | — | 8 |
| Housing | House | Bone Hut | Grove Home | 100 | 9 s | 500 | 6 | 2×2 | Main | — |
| Storage | Treasury | Spoils Hoard | Gold Vault | 225 | 15 s | 900 | 7 | 3×2 | Gold drop-off | — |
| Light tower | Arrow Tower | Spike Tower | Thorn Tower | 150 | 10 s | 500 | 8 | 1×1 | Main | — |
| Heavy tower | Bolt Tower | Heavy Bolt Tower | Greatbow Tower | 280 | 15 s | 800 | 10 | 1×1 | Siege prod. | — |
| Wall | Stone Wall | Timber Wall | Living Wall | 20 | 2 s | 400 | 2 | 1×1 | Main | — |
| Gate | Iron Gate | Skull Gate | Thorn Gate | 100 | 6 s | 900 | 3 | 1×1 | Main | — |

- The **main building** is the starting building. Destroying it no longer eliminates
  its owner: a player is only eliminated when every building except **walls and
  gates** is destroyed (buildings under construction still count). A Keep-less
  player fights on from its remaining buildings and Base Camps. The Keep cannot be
  sold, moved or rebuilt within the match; eliminated players leave no structures
  behind, so surviving walls and gates are removed instead of blocking the map.
- A **Gold Yard** includes one free Gold Cart when it completes; replacement carts
  cost 100 gold and are trained at the yard.
- **Housing** adds 5 army places while active, up to the central maximum of 30.
  Destroying a House lowers the cap but does not delete existing units; new orders
  are blocked until used plus reserved places fit again.
- **Storage** adds 1,500 finite gold capacity while active. Storage is never
  infinite: a full player must spend gold or construct another storage building.
- **Base Camps / Raid Camps / Grove Camps** cost 300 gold and grant an 8-tile build
  radius. They may be placed **anywhere in currently visible territory**, even
  outside every friendly build range, so they work as a second main building.
  They also satisfy the main-building requirement of other buildings, which lets a
  Keep-less player keep constructing. Allied vision grants no building rights.
  Placement mode draws the actual range outline.
- **Gates** open automatically for own and allied units; enemies must use an open
  gate, destroy it, or drive around.
- Elven Grove Camp sight includes the ×1.2 faction bonus (base 9).

### Tower weapons

| Tower | Damage | Cooldown | Range | Type | Strong against | Weak against |
|---|---|---|---|---|---|---|
| Light tower | 10 | 1.2 s | 6 | Ranged | Light infantry/spears/ranged ×1.25, light cavalry ×1.5, scouts ×1.5 | Heavy infantry/cavalry ×0.5, beasts ×0.25, siege ×0.25 |
| Heavy tower | 34 | 3.0 s | 9 | Piercing | Heavy infantry/cavalry ×1.5, beasts ×1.75, siege ×1.5 | Light infantry ×0.75, scouts ×0.75, ranged ×0.85 |

Towers fire automatically; there is no manual crewing.

## Maps and gold (`maps.ts`)

All maps are handcrafted, deterministic and symmetric by construction (one half or
quadrant is written and mirrored). Gold veins are finite.

| Map | Size | Slots | Symmetry | Total gold | Base vein per start | Contested veins (total) |
|---|---|---|---|---|---|---|
| Ember Crossing | Small, 96×96 | 2 | Vertical mirror | 16,200 | 3,600 | 4 × 2,250 (both bridgeheads) |
| Hollowwood Basin | Medium, 128×128 | 4 | Vertical + horizontal mirror | 25,200 | 3,600 | 4 × 2,700 (center, around the pond) |
| The Broken March | Large, 160×160 | 8 | Vertical + horizontal mirror | 48,000 | 3,600 | 8 × 2,400 (wall passes and corridor) |

Terrain: grass (walkable, buildable), forest and rock (block movement and sight),
water (blocks movement, not sight), bridge (walkable, not buildable).

## Counter guidelines

These follow from the matrices above and the `strongAgainst`/`weakAgainst` lists in
the data (also shown in game tooltips):

- **Spear companies** (Royal Pikemen, Hook Spears, Thorn Wardens) deal ×2 to cavalry
  and beasts — the hard counter to Iron Knights, Boar Riders, Stag Riders, Stone
  Golems, War Elephants, Marrow Ogres and Briar Colossi.
- **Armor-piercing ranged** (Crossbow Company, Thorn Ballista, heavy towers) punishes
  heavy infantry and beasts; the Stone Golem instead resists normal ranged damage
  (×0.5) but takes extra piercing and siege damage.
- **Cavalry** runs down ranged companies, siege engines and Gold Carts, but dies to
  spears and heavy towers.
- **Rams** (Siege Ram, Ironjaw Ram) attack structures only and excel at gates; escort
  them with companies. **Trebuchets and ballistas** outrange towers but must set up,
  cannot fire while moving, and have blind spots (the trebuchet's minimum range).
- **Light towers** support an army against light units but cannot stop heavy armor or
  siege alone; **heavy towers** require siege production and punish slow heavy targets.
- **Firepot Companies** trade range and survivability for a small splash volley;
  **Marrow Ogres** pressure ranged infantry in melee, while **Briar Colossi** anchor
  against cavalry and siege. All three have explicit counters rather than hidden bonuses.
- **Gold Carts** cost no population and harvest automatically, but raiders get ×1.5–1.75
  against them — guard the gold road. Scout raids against storage are capped by both
  the vault's registered reserve and the raider's own free capacity.
