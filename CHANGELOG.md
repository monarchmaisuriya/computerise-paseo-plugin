# Changelog

## 0.14.1 - 2026-12-09

- Bound the workspace permission review to a readable desktop width and height, including when opened from a submenu. Compact layouts fit their available width.
- Keep confirmation and secondary actions visible while the coverage list scrolls. Distinguish the confirmation action and Bypass warning without changing permission behavior or hiding exact chat IDs.

## 0.14.0 - 2026-12-09

- Review exact workspace chat coverage, current and proposed modes, and exclusions before applying a bulk permission change. Preview makes no mode change.
- Recheck reviewed identities and modes at the server-owned conditional apply boundary. Stale reviews reject rather than retarget; save failures and intervening safer changes report explicit outcomes.
- Preserve immediate Off and Global Stop behavior and the original per-chat controls.

## 0.13.2 - 2026-12-09

- Require Paseo 0.20.2 or later on the daemon and app, and pin the development SDK to 0.20.2. No permission or desktop-control behavior changes.

## 0.13.1 - 2026-12-09

- Complete all agent pages before showing workspace-wide computer-use mode controls, including after reconnect.
- Reconcile live chat changes while pages load and discard stale page results. Incomplete or failed membership loading cannot apply a partial workspace-wide mode change.
- Release late subscription setup and pending page reads during plugin cleanup.
