# Changelog

## 0.13.2 - 2026-12-09

- Require Paseo 0.20.2 or later on the daemon and app, and pin the development SDK to 0.20.2. No permission or desktop-control behavior changes.

## 0.13.1 - 2026-12-09

- Complete all agent pages before showing workspace-wide computer-use mode controls, including after reconnect.
- Reconcile live chat changes while pages load and discard stale page results. Incomplete or failed membership loading cannot apply a partial workspace-wide mode change.
- Release late subscription setup and pending page reads during plugin cleanup.
