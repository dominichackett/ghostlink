# UI Rules

Applies to `src/app/`, `src/driver/`, `src/dashboard/`, `src/ui/` and `src/design/`. Full detail is in the UI Design System section of `.kiro/specs/radio-kiro/design.md` (Req 41-50).

## Styling
- All visual values come from one token module, `src/design/tokens.ts`. `src/design/tokens.css` is generated from it, so do not hand-edit the CSS. Regenerate it with `npm run tokens` once that script exists.
- Components use React with CSS Modules (`*.module.css`) that read only `var(--...)` values. No raw colours, font sizes, radii, shadows, gradients or blurs outside `src/design/`.
- No utility-class framework (Tailwind) and no stock UI kit (MUI, Bootstrap, Chakra, antd, shadcn). Behaviour comes from Radix primitives wrapped in `src/ui/primitives/`.
- Themes: `driver-day`, `driver-night`, `dash-dark`, `dash-light`.

## Components and icons
- Shared components live in `src/ui/`. Reuse `StatusButton`, `StatusBadge`, `Button`, `DataTable`, `Panel` and the others before adding new ones.
- Icons come only from `src/ui/icons/registry.ts` (an allowlist of lucide icons plus custom ones). Do not import `lucide-react` directly in feature code. No emoji anywhere.
- Icon-only controls need a `label`, which becomes the `aria-label`.

## Copy
- Use `src/copy/terms.ts` and `src/copy/format.ts`. One term per concept (`ticket`, `call sign`, `pour`).
- Every quantity has a unit (`18.5 yd³`, `6.0 m³`). Times are 24-hour in `America/Port_of_Spain`. Money is `TTD 12.50`.
- Messages follow object, condition, action. Example: `Ticket 10482 is undelivered after 5 attempts. Resend the ticket or call the driver.`

## Accessibility and layout
- Target WCAG 2.2 AA. Convey status by text and shape as well as colour. Use `:focus-visible` outlines and respect `prefers-reduced-motion`.
- Driver App: touch targets of 44 px or more (status buttons 64 px), no scrolling at 360x640 or 640x360, works in both orientations.
- Dashboard: dense console, no scrolling of main screens at 1920x1080, panels need designed empty, loading, error and offline states.
- The apps must not request any host except the GhostLink server (offline LAN use).

## Done criteria for a screen
- A completed `docs/ui-review/<screen-id>.md` copied from `docs/ui-review-checklist.md`.
- axe-core passes with no serious or critical violations in every theme.
- Visual regression snapshots match the baselines.
- ESLint and Stylelint token rules pass.
