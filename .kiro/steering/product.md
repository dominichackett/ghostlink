# Product

RadioKiro (repo name: GhostLink) is an off-grid fleet and dispatch system for a construction supply chain in Trinidad (quarries, block/concrete plants, job sites).

- Drivers' phones plug into cab VHF radios. Delivery tickets, GPS beacons and status updates travel as 1200-baud Bell 202 AFSK audio frames, with no cellular or SIM dependency.
- Transport is hybrid and two-way. Each frame goes over HTTP when the backend is reachable and over VHF otherwise. The same frame bytes are used on both paths and deduplicated by Frame ID.
- Two browser apps: the **Driver App** (phone, in-cab, large targets, Day/Night themes) and the **Dispatch Dashboard** (dense dark console with fleet, offline map, alerts, billing, tickets).
- The **Kiro Crew Agent** is deterministic and rules-based (no LLM). It handles inventory and haul volume, demurrage billing, hydration timers, pour and returned-concrete tracking, and low-stock flags.
- Vehicle classes: dump trucks (aggregate from quarry to plant) and ready-mix trucks (concrete to pour sites).

## Source of truth

The spec in `.kiro/specs/radio-kiro/` (`requirements.md`, `design.md`, `tasks.md`) defines behavior. Code comments cite requirement numbers like `(Req 13.9)`. Read the relevant spec section before changing behavior, and keep the citation style when adding code.
