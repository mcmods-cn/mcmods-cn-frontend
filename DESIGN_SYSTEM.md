# MCMods frontend design system

Every page and component, including Waves 4–7, follows this contract and the [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines). Use Geist's neutral hierarchy and restrained typography, MCMods emerald for identity and action, and the shadcn/ui owned-source pattern. Keep UI source in `app/_components/ui/`. Use the local SVG adapter. No remote font, script or icon request is needed.

## Theme and surfaces

`app/globals.css` is the runtime source of truth. Tailwind v4 layers are ordered `theme → base → components → utilities → accessibility`. Keep resets weak in base, primitives in components, layout at the call site, and invariants such as forced colors, motion and focus in accessibility. No unlayered override, specificity escalation or `!important`. Change this table, CSS and contrast tests together. The active root sets the matching light or dark `color-scheme`.

| CSS property | Light | Dark | Use |
| --- | --- | --- | --- |
| `--background` | #f7f8f9 | #101312 | Page |
| `--foreground` | #171b1a | #f0f3f2 | Body, titles, icons |
| `--brand-logo-ink` | #1D2024 | #E6ECE9 | M face of the default MC logo |
| `--panel` | #ffffff | #171b1a | Cards and fields |
| `--panel-subtle` | #f0f2f3 | #212725 | Inset rows and hover |
| `--floating` | #ffffff | #242b28 | Menus, popovers, dialogs |
| `--line` | #dfe3e5 | #353d3a | Decorative divider |
| `--control-line` | #79837f | #758c82 | Required control boundary |
| `--muted` | #535e59 | #abb9b2 | Supporting text, placeholder |
| `--accent` | #146a4a | #6ad2a2 | Primary action, active and success |
| `--on-accent` | #ffffff | #0c2219 | Text and icon on solid accent |
| `--accent-strong` | #0e5239 | #91e6bd | Primary hover |
| `--accent-soft` | #e4f4eb | #1a392d | Selection, success background |
| `--map-ocean` | #edf3f8 | #12191d | World map water |
| `--map-land` | #d8e4df | #24312d | World map land |
| `--map-coast` | #9eb8ae | #425c52 | Decorative coastline |
| `--map-dot` | #506d71 | #9db7bd | Country position, with `--accent` for nearby points |
| `--focus` | #0868bf | #82c9ff | Keyboard halo |
| `--blue` | #205d9f | #8dc4ff | Informational |
| `--violet` | #69489f | #c4adf8 | Secondary category |
| `--red` | #a32d35 | #ff9da4 | Danger, validation |
| `--red-soft` | #fcebec | #412529 | Danger tint |
| `--warning` | #7b4d0e | #f6c779 | Warning |
| `--warning-soft` | #fff3dc | #3c301e | Warning tint |

Use `--success` and `--danger` aliases and their `-soft` pairs for status. Require ≥4.5∶1 for text, ≥3∶1 for identifying boundaries, icons and focus against adjacent surfaces. Decorative separators never carry meaning alone. Check forced colors with native select arrows, system outlines and non-color selection cues.

Use one 1px hairline per boundary. Reserve `--shadow-floating` for floating layers only. Light uses 0 10px 32px at 12% plus 0 2px 6px at 5% in rgb(17 24 21). Dark uses 0 12px 36px black at 26%. Keep cards flat, separate nested content with space or a divider and let media provide color. Avoid decorative gradients, stacked borders and neon.

## Type, spacing and layout

Use the local Geist, Inter, Segoe UI, PingFang SC, Microsoft YaHei, Arial, sans-serif stack. Use Geist Mono, Cascadia Code, SFMono-Regular, Consolas, monospace for code. Prefer rem, with these CSS pixel equivalents at a 16px root.

| Role | Size / line | Weight |
| --- | --- | --- |
| Badge, metadata | 12/18, 13/20 | 600, 400–500 |
| UI, field | 14/20, 14/22 | 500–600, 400 |
| All main navigation items | 14/20 in 44px box | 700 |
| Body, mobile fields | 16/26, 16/22 | 400 |
| Card title, section | 17/24, 22/30 | 700 |
| Page title | 32/40, 26/32.5 below md | 700 |

Use one descriptive h1 and sequential h2–h6. Use tabular numerals for metrics, progress, badges, times, tables and pagination. Keep labels, help, headings and placeholders distinct. Use an ellipsis (…) for examples. Set media dimensions or reserve its aspect ratio before loading.

- Use 4px increments, primarily 4, 8, 12, 16, 20, 24, 32 and 48. Align content to a centered 80rem shell, 16px mobile gutters and 16–32px wider gutters. Use minmax(0, 1fr) for flexible columns. Collapse grids before labels clip.
- Radii are 8px controls, 12px cards and 16px floating layers. Reserve full rounding for badges, language pills and avatars.
- Use mobile first, sm 640, md 768, lg 1024, xl 1280, 2xl 1536. At md and above use an anchored account card, including tap on touch tablets. Below md use the modal sheet. Full navigation starts at lg. Page by complete groups and measure after locale, font or viewport changes. A menu has one trigger containing its label and chevron. Put its landing link first in the menu. Match exact paths for `aria-current="page"` and segment boundaries for parent state.
- Give resource catalogs a shared `CatalogHero` with a localized category above the h1. Render `CatalogLoginLink` for guests and a type-specific action for signed-in authors, preserving permission checks. Keep the two native `CatalogSortControl` selects in one row with an 8px gap, sizing to the longest options. Below sm the pair may wrap if it cannot fit. Filters only select indexed projects. Editors opt into manual IDs with `allowUnresolved`.
- Bind project counts, cards and errors to the current request with `useProjectCatalogPage`. Mark the results heading busy while a new query loads. Wait for identity and saved preferences before fetching. Switching list and grid views preserves the current result without another request.

## Interaction and forms

- Links navigate, buttons act. Give buttons an explicit type. Use real labels and visible focus, localized names and native semantics. Use 36px desktop icon targets and ≥44px on mobile or coarse pointers. Use `.target-link` for standalone text links. Give checkboxes and radios a wrapping label with room to tap, keeping the native indicator unscaled. Apply `touch-action: manipulation` and a transparent tap highlight. Preserve text selection and native clipboard paste.
- Keep navigation, filters, pagination and meaningful tab state in the URL. Support reload, Back and Forward. Use roving tabindex in composite widgets. Keep Escape dismissal, Tab order, focus return and outside dismissal predictable. Trap focus only in modals. Confirm destructive actions and preserve drafts through failures and locale changes. Warn before losing unsaved edits.
- Exactly one outer focus-visible outline, 2px solid `--focus` with +2px offset. Leave ≥4px around each target even at scroller edges. Use `.focus-scroll` on scrolling containers and `.focus-group` on a composite that delegates its ring to the outer boundary. Clip media inside the boundary. Never add an inset or second ring, remove focus without replacement or position focus over text.
- Fields are 40px regular, 36px compact, 44px touch. Use at least 16px input text below md and on coarse pointers. A single-line field has zero block padding, 12px start and a select reserves 34px at the end. Let localized options size the control. Avoid height and padding utilities that override field metrics. Textareas start at 84px minimum and resize vertically.
- Use a wrapping label, htmlFor/id or a specific accessible name. Set type, inputMode, name, autoComplete and spellCheck appropriately. Disable spelling for identifiers, usernames, URLs, codes and email. Enable submit until clicked, keep width while busy, prevent competing submissions. Associate inline errors via aria-invalid and aria-describedby, focus the first invalid field, preserve input and offer an actionable retry. Respect server error codes and Retry-After.

## Motion

List only `transform` and `opacity` in transitions and keyframes. Never use `transition: all`, animate layout or interpolate colors or shadows. Use `--ease-ui` cubic-bezier(0.2, 0.8, 0.2, 1). Use `--micro` 140ms for hover and press, `--reveal` 160ms for tabs and anchored layers and `--dialog` 200ms for dialogs. Use the trigger edge as transform origin. Motion must be interruptible. Restrict lifts to fine-pointer hover with `.interactive-card`. Use left-origin scaleX for determinate progress. Under reduced motion remove animations, transitions, lifts, press transforms and smooth scrolling immediately. Keep state and progress legible, including a static loading indication.

Use the native CSS transitions, keyframes, Pointer Events and ResizeObserver supported by the application. No animation, icon or crop package is required. The accessibility layer cancels motion for elements, pseudo-elements and backdrops when the OS preference changes.

Keep Tailwind's general `transition` and `transition-all` utilities out of the compiled CSS with the source exclusion in `app/globals.css`. The production browser test checks the emitted transition properties and keyframes, including rules nested in layers and media queries.

| Surface | Normal motion |
| --- | --- |
| Buttons, icon buttons and cards | Enabled press scales to 0.98. Lift a card by 2px on fine-pointer hover. Keep its media inside the reserved boundary. |
| Theme switch | Reveal the new root snapshot with a 420ms Web Animations circle from the pointer or button center. Rotate, scale and fade the icon over `--micro`. Switch instantly under reduced motion or without View Transitions. |
| Auth, locale, profile and detail tabs | Move the active marker on the track using `--reveal`. The selected text and its semantic state update immediately. Size the two equal auth choices in CSS. Measure variable tracks in local scroll coordinates with `useSlidingIndicator`. |
| Navigation and account | A popover starts 5px above its resting position at 0.97 scale. Anchor at the top left or right, preserve the hover bridge and make the exiting surface inert. Tooltips use the edge nearest the trigger and 3px of travel. |
| Dialogs and sheets | Fade the backdrop, bring panels up 8px from 0.98 scale and lift bottom sheets 24px. Native focus and dismissal never wait for an animation. |
| Admin navigation | Change the grid once, slide the sidebar surface with `--dialog`, and reveal expanded groups from the top left with `--reveal`. Keep hidden links out of the focus order. |

## Discovery and image editing

- On home use the configured `BrandLogo` at 56px beside one localized h1. Keep category search, an identity-aware submission link and the nine catalog shortcuts in the discovery header. Allow the native selector to wrap before the query becomes unusable. Use the owned 24-unit icon set for every shortcut.
- Keep the site header, flexible page area and footer in normal flow. Routes supply the main landmark. The full-viewport admin console owns its own shell. The footer uses the current brand and exposes only applicable filings with validated HTTPS destinations.
- For OAuth use 44px square provider links with a 12px radius, localized action names and a provider tooltip. Press scales to 0.97. Keep the 16px-radius authorization panel within 28rem and pair any animated bridge with a readable status. At reduced motion keep the same status and a static icon.
- Give popular mods, new modpacks, new plugins and popular servers independent labeled sections, requests, skeletons, empty states, retry actions and catalog links. Use 56px square media, two lines of summary and tabular metrics. Show measured stats only. Keep resource shortcuts, tutorials, discussions and news discoverable below them. Project only the required strings into the home message bundle.
- Show edition, version, mode, status and players when available. `ServerAddress` shares the copy action with the detail page. Resolve a missing address from the public detail endpoint on demand. Expose a selectable address and announce the clipboard result.
- `AspectImageCropDialog` owns a locked selection in oriented source pixels. `SquareImageCropDialog` adapts square PNG sizes to the same session. Keep the stage and preview transparent over a checkerboard. Clip the exterior mask around the frame. Resize from the opposite corner or edge midpoint. Use 32px handle targets, 44px on small screens and coarse pointers. On short edges keep the corners available and omit overlapping midpoints. Brighten thirds while dragging. Never ease the selection behind a pointer.
- Drag the box, tap a new center, or use the center, reset, shrink and grow buttons. Arrow keys move by one source pixel, Shift increases the step to ten, Alt with an arrow adjusts width, and plus or minus resizes around the center. Escape cancels and returns focus. Keep a visible readout and a live target-aspect preview. Only the preview redraws during edits.
- Check encoded headers before decoding. Limit input to 16 MiB, 32 million pixels and 16,384 px per side. Accept PNG, JPEG and WebP, including transparency. Creator avatars may also opt into GIF. Use the first frame for animated input. Reject invalid and undersized images, clear failed sessions and allow immediate reselection. Size display canvases for device pixel ratio and export directly from the source bitmap at each requested PNG or WebP size. Validate the encoded type and dimensions before handing files to the caller.

## Owned components

Import the named exports below from `app/_components/ui/`. Keep platform events, ARIA and form attributes available. Extend the owned component before duplicating its implementation.

| Module | Contract |
| --- | --- |
| `country-flag.tsx` | `CountryFlag` takes an ISO region `code` and an optional `size` of 20 or 24. Pair the decorative inline SVG with a localized name. CN, HK, MO and TW share the same five-star flag while retaining their distinct form values. |
| `brand-logo.tsx` | `BrandLogo` takes an optional validated `src` and square `size` in pixels. Default to 36px. Supply the accessible name on the enclosing link or label. The default artwork preserves the two #7BB736 faces and uses `--brand-logo-ink` for the M. Standalone SVGs follow the browser color scheme. Use the configured site logo for page branding and metadata. |
| `choice-tabs.tsx` | `ChoiceTabs` takes a localized `label`, two `options`, controlled `value`, `onChange`, optional `disabled` and the active content. Use `segmented` with leading icons for login and registration, then `underline` for login methods. Keep both panel IDs mounted. Left, Right, Home and End move focus and select. The host owns URL state and drafts. Slide the card or 2px underline with transform and `--reveal`, snapping to its final position under reduced motion. |
| `controls.tsx` | `Button` defaults to type button and secondary. Use variant primary for the main CTA, text plus optional icon, type submit for forms, busy while pending. `Input`, `Select`, `Textarea` forward native attributes and accept density regular, compact or touch. Use native options. `Card` is a passive padded surface. `Badge` accepts accent, danger or warning tone, otherwise neutral. `Skeleton` is decorative, size it to the final content and put an accessible loading status on the parent. |
| `choice-select.tsx` | Use `ChoiceSelect` for download and export choices that need a themed listbox. Pass a label, name, controlled value, options and onChange. Keep focus on the combobox. Use arrows, Home, End and typeahead to navigate, Enter or Space to choose, Escape to cancel and Tab to leave. |
| `progress-bar.tsx` | Give `ProgressBar` a localized `label` and a measured `value` with optional positive `max` (default 100). Omit `value` for indeterminate work. The outer track owns size and contrast. The fill uses scaleX or opacity and respects reduced motion. |
| `password-input.tsx` | `PasswordInput` accepts native input attributes, `visible` and `onToggle`. Supply an id, an associated label and the appropriate password autocomplete value. Keep the eye button inside the field with a single group outline, and reset visibility on form changes. `SecretField` supplies an associated label and local reveal state for settings credentials. |
| `oauth-provider-icon.tsx` | `OAuthProviderIcon` takes a supported provider code and an optional size. Use 22px for actions and 30px in the authorization panel. Supply the accessible name on the enclosing control. |
| `icon.tsx`, `icon-button.tsx` | `Icon` takes a name and 16, 18 or 20px size. Use a 24×24 viewBox, round 1.75 stroke, currentColor, no fill and aria-hidden. `IconButton` requires icon and localized label and supports busy, pressed, expanded, controls, badge, tone and optional descriptive tooltip. `IconLink` adds href for navigation. Keep clear text for primary actions. |
| `tooltip.tsx` | `Tooltip` takes label, optional description and a render function. Spread its trigger props on the focusable element. Use the top layer for hover and keyboard hints, dismiss on Escape. Never hide essential information exclusively in a tooltip. |
| `compact-locale-tabs.tsx` | `CompactLocaleTabs` is controlled. Pass locales with code, label, complete and optional hint, error or disabled, plus value, defaultLocale, onChange, a stable unique panelId and one active panel as children. The host owns all drafts, validation, URL and optional onCopyDefault(destination). Ask before overwriting a draft. Arrow keys and Home/End skip disabled languages. Size the scroll strip to show complete pills and reserve the focus halo on both edges. The jump select appears above three choices. Expose completion and errors in accessible names. |
| `popover.tsx` | Use `usePopover` with a positioned root, button trigger, shared id and `Popover` with open. Bind rootProps and triggerProps, toggle or pin, add semantics for the actual content. Hover preview opens after 110ms, with an 8px bridge and 170ms grace. Use openOnFocus for account previews. Close on Escape, outside interaction, route change and focus departure. Use a named region for ordinary links. A menu needs arrow and Home/End navigation. |
| `section-nav.tsx` | Use `SectionNav` for a scrollable set of section links. Supply the active key, a navigation label, previous and next labels, and one direct link or button per section. Identify the current link with aria-current or a selected button with aria-pressed. Direction keys and Home/End move focus. |
| `use-sliding-indicator.ts` | Pass a positioned track ref, the selected key and the number of choices. Expose the selected element with aria-selected, aria-current or aria-pressed. The track owns a single decorative marker. Use a pill on locale tabs and a 2px underline on section and project tracks. ResizeObserver keeps the marker aligned after reflow. |
| `action-disclosure.tsx` | Use `ActionDisclosure` for secondary links and actions on cards. Supply a localized label and independent links or buttons. The native summary toggles the group. Escape closes it and returns focus to the summary. |
| `dialog.tsx` | Mount `Dialog` while open with a localized aria-label or aria-labelledby and onDismiss. Use sheet for mobile drawers. Keep a visible close action, initial focus, native modal isolation, Tab containment and focus restoration. Maintain safe-area and keyboard clearance. |

Use semantic tables with scoped headers, compact rows, bounded pagination and an explicit current page. Collapse or paginate long permission trees. Preserve selection across pages. Show a meaningful empty state, recovery action and inline status when loading fails. Give progress a label and value. Keep account links permission-aware and use real session data. Background work must pause when hidden and isolate identities.

## Review before merging

Run Node tests, TypeScript, ESLint and the production build. Exercise production Chrome at 1440×900, 1280×800 and 390×844 in zh-CN and en-US, light and dark. Check keyboard order, pointer paths and tap, Escape and focus return, zoom and reflow, disabled and busy states, forced colors and reduced motion. Measure text and halo clearance in scrollers. Check console errors, repeated requests across tabs and successful recovery after failures. Keep regression tests next to the behavior they protect.
