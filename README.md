# MLBB Live Draft Coach v17

Changes from v16:
- **No Duplicate Roles:** Pick recommendations now strictly exclude already-filled roles (`allyLanes`) until all 5 roles are covered—it will never recommend a second Jungler (or duplicate Gold/Mid/EXP/Roam).
- **Balanced Meta + Counter + Comp Analysis:** Rebalanced meta weights (`SS: +36`, `S+: +28`, `S: +22`, `A: +12`) against stronger counter bonuses (`H: +24`, `M: +15`, `L: +8`), synergy bonuses (`H: +18`, `M: +11`), and whole-team comp analysis (magic/physical damage balance, needed frontline, needed CC, tank-shredding vs 2+ tanks, lockdown vs high-mobility drafts).
- **Guaranteed Mix in Top Recommendations:** When enemies are on the board, the recommendation list guarantees slots for the top overall pick, the best meta counter, and the best meta synergy hero.
