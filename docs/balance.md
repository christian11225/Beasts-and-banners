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
| Population cap | 20 | Fixed per player; Gold Carts cost 0 population. |
| Company size | 10 visible members | Regular infantry/ranged/cavalry orders field 10 members sharing one health pool. Scouts, siege, beasts and carts are single entities. |
| Cancel refund | 100% not started / 75% in progress | Applies to production orders. |
| Repair cost | 0.25 gold per HP | Identical for all factions; faction bonuses change speed only. |
| Repair speed | 4 HP/tick base | Humans: 5 HP/tick on towers and gates (see factions). |
| Gold Cart price | 100 gold | Replacement cart; the first cart is included with a Gold Yard. |
| Gold Cart cargo | 150 gold/trip | 60 ticks harvesting + 30 ticks unloading per trip. |
| Build queue | 5 shared build orders | Reservations are checked across every queue. |
| Production queue | 5 orders per building | |
| Match length target | 15–25 minutes (Normal) | Design target only; no timer ends the match. |

## AI pacing and information (`AI_BALANCE` in `balance.ts`)

AI difficulties change decisions and pacing only: no free gold, hidden stats or
extra vision. Military population includes active companies **and reserved
production orders**. Basic production reserves places for advanced units so a
capped army can still contain cavalry, beasts and siege.

| Setting | Easy | Normal | Hard |
|---|---:|---:|---:|
| Think interval | 90 ticks / 4.5 s | 45 ticks / 2.25 s | 25 ticks / 1.25 s |
| First military production | 600 ticks / 30 s | 300 ticks / 15 s | 180 ticks / 9 s |
| Production interval | 360 ticks / 18 s | 240 ticks / 12 s | 180 ticks / 9 s |
| Military population cap | 6 | 12 | 16 |
| Maximum queued military orders | 1 | 2 | 3 |
| First attack window | 1,800 ticks / 90 s | 600 ticks / 30 s | 300 ticks / 15 s |
| Attack interval | 1,800 ticks / 90 s | 720 ticks / 36 s | 480 ticks / 24 s |
| Attack threshold / group size | 2 / 1 | 4 / 5 | 3 / 7 |

Easy builds only basic infantry/ranged companies, uses a leashed defensive
attack-move near its Keep, may build a light tower when threatened, does not
assist allied attacks and only raids a visible unit within 14 tiles with one
company. Consequently, Easy can remain very passive against a distant idle player;
this defensive bias is intentional but remains a playtest-tuning point. Normal and
Hard retain a home reserve instead of sending every company.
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
| Gold Cart | Gold harvester | Unarmored | 100 | 6 s | 300 | 2.6 | 6 | 0 | — | — | — | Gold Yard |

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
| Spoils Cart | Gold harvester | Unarmored | 100 | 6 s | 300 | 2.6 | 6 | 0 | — | — | — | Spoils Yard |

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
| Gold Wain | Gold harvester | Unarmored | 100 | 6 s | 300 | 2.6 | 6 | 0 | — | — | — | Gold Exchange |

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
| Axe Mob | 0.8 s | — | — | no | ranged ×1.25, scouts ×1.25 |
| Hook Spears | 1.2 s | — | — | no | light cavalry ×2, heavy cavalry ×2, beasts ×2 |
| Ash Slingers | 1.3 s | — | — | no | light infantry ×1.5, scouts ×1.5; heavy infantry/cavalry ×0.75, beasts ×0.75, structures ×0.5 |
| Boar Riders | 1.0 s | — | — | no | harvesters ×1.75, siege ×1.75, ranged ×1.25 |
| Wolf Scout | 0.9 s | — | — | no | none (limited target list) |
| Stone Golem | 2.5 s | — | — | no | walls ×1.5, gates ×1.25, structures ×1.25, light infantry ×1.25 |
| Ironjaw Ram | 1.8 s | — | — | no | gates ×2.5, walls ×1.25; **structures only** |
| Grove Blades | 0.75 s | — | — | no | ranged ×1.25, siege ×1.25, harvesters ×1.25 |
| Thorn Wardens | 1.2 s | — | — | no | light cavalry ×2, heavy cavalry ×2, beasts ×2 |
| Longbow Company | 1.4 s | — | — | no | heavy infantry ×1.5, spear infantry ×1.25; structures/walls/gates ×0.5 |
| Stag Riders | 0.9 s | — | — | no | ranged ×1.5, harvesters ×1.5, siege ×1.25 |
| Glade Scout | 1.0 s | — | — | no | none (limited target list) |
| War Elephant | 2.0 s | — | — | **yes** | light infantry ×1.25, ranged ×1.25; structures/walls/gates ×0.5; cannot target heavy cavalry or other beasts |
| Thorn Ballista | 4.0 s | 1.5 s | — | no | heavy infantry/cavalry ×1.5, beasts ×1.5, siege ×1.25, structures ×1.5, walls/gates ×1.25; light infantry ×0.6, scouts ×0.6, ranged ×0.85 |

### Defender-specific damage modifiers

Applied on top of the central damage matrix:

| Defender | Modifiers |
|---|---|
| Stone Golem | Ranged ×0.5 (resists arrows), piercing ×1.25, siege ×1.25 |
| War Elephant | Siege ×1.5 |

## Buildings (`buildings.ts`)

Ten shared roles, each with a faction-flavored variant with identical role behavior.
All buildings have the `structure` armor class. Walls and gates are placed directly
from the map outside the shared build queue.

| Role | Humans | Orcs | Elves | Cost | Build | HP | Sight | Footprint | Requires | Build radius |
|---|---|---|---|---|---|---|---|---|---|---|
| Main | Keep | Warhold | Highgrove | — | — | 5000 | 10 | 3×3 | — | 14 |
| Gold drop-off | Gold Yard | Spoils Yard | Gold Exchange | 250 | 15 s | 1200 | 7 | 3×2 | Main | — |
| Basic production | Barracks | War Camp | Warden Hall | 180 | 12 s | 1000 | 7 | 2×2 | Main | — |
| Heavy production | Royal Stables | Runeforge | Beast Grove | 300 | 18 s | 1400 | 7 | 3×2 | Basic prod. | — |
| Siege production | Siege Workshop | Scrapworks | Thornwright Lodge | 320 | 20 s | 1100 | 7 | 3×2 | Basic prod. | — |
| Expansion | Outpost | War Post | Watchpost | 160 | 9 s | 600 | 9 (10.8 elves) | 1×1 | Main | 10 |
| Light tower | Arrow Tower | Spike Tower | Thorn Tower | 150 | 10 s | 500 | 8 | 1×1 | Main | — |
| Heavy tower | Bolt Tower | Heavy Bolt Tower | Greatbow Tower | 280 | 15 s | 800 | 10 | 1×1 | Siege prod. | — |
| Wall | Stone Wall | Timber Wall | Living Wall | 20 | 2 s | 400 | 2 | 1×1 | Main | — |
| Gate | Iron Gate | Skull Gate | Thorn Gate | 100 | 6 s | 900 | 3 | 1×1 | Main | — |

- The **main building** is the starting building and the elimination target: destroying
  it eliminates its owner. It cannot be sold, moved or rebuilt within the match.
- A **Gold Yard** includes one free Gold Cart when it completes; replacement carts
  cost 100 gold and are trained at the yard.
- **Gates** open automatically for own and allied units; enemies must use an open
  gate, destroy it, or drive around.
- Elven Watchpost sight includes the ×1.2 faction bonus (base 9).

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
| Ember Crossing | Small, 64×64 | 2 | Vertical mirror | 36,000 | 8,000 | 4 × 5,000 (both bridgeheads) |
| Hollowwood Basin | Medium, 96×96 | 4 | Vertical + horizontal mirror | 56,000 | 8,000 | 4 × 6,000 (center, around the pond) |
| The Broken March | Large, 128×128 | 8 | Vertical + horizontal mirror | 96,000 | 8,000 | 8 × 4,000 (wall passes and corridor) |

Terrain: grass (walkable, buildable), forest and rock (block movement and sight),
water (blocks movement, not sight), bridge (walkable, not buildable).

## Counter guidelines

These follow from the matrices above and the `strongAgainst`/`weakAgainst` lists in
the data (also shown in game tooltips):

- **Spear companies** (Royal Pikemen, Hook Spears, Thorn Wardens) deal ×2 to cavalry
  and beasts — the hard counter to Iron Knights, Boar Riders, Stag Riders, Stone
  Golems and War Elephants.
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
- **Gold Carts** cost no population and harvest automatically, but raiders get ×1.5–1.75
  against them — guard the gold road.
