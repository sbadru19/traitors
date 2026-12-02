# Design system: Traitors

Guidance for the design pass, not hard rules. Provided by Sameer on 2026-11-20 (drafted with Gemini), with adoption notes added at the end. The game rules and screen logic in SPEC.md win on any conflict.

## 1. Aesthetic thesis

"Ritualized Gothic Luxury." An invitation to a candlelit Scottish Highlands castle printed on heavy matte charcoal stock with gold foil, aged brass hardware, and crimson wax seals. Never sci-fi, never neon, never flat SaaS dark mode, never campy Halloween horror.

## 2. Color tokens

### Surfaces (warm obsidian and castle wood, never pure #000000)
- `--bg-void`: #0B0A09 (deepest vignette, night background)
- `--bg-manor`: #141210 (primary app canvas)
- `--bg-slate`: #1E1B18 (elevated cards, chalkboard vote slates)
- `--bg-emerald-turret`: #0F231E (ambient radial glow; see adoption note 1)

### Brand and ritual accents
- `--gold-foil`: #C8A253 (display headings, borders, Shields, scores)
- `--gold-shimmer`: #E6C980 (hover, focus rings, metallic gradient peak)
- `--candle-amber`: #E86A17 (tension accent, countdown urgency)
- `--wax-crimson`: #7A141E (wax seals, banishment and murder confirmations, irreversible actions)
- `--burgundy-velvet`: #3B0D14 (secondary panels, damask tint)

### Typography and borders
- `--ink-parchment`: #F2EAE0 (body text, warm bone, never #FFFFFF)
- `--ink-muted`: #9B9082 (secondary labels, timestamps, phase metadata)
- `--border-brass`: rgba(200, 162, 83, 0.28) (1px hairline framing)
- `--border-etched`: rgba(242, 234, 224, 0.08) (inner bevels)

## 3. Typography
- **Display, ceremonial headers:** Cinzel or Cormorant Garamond (SemiBold/Bold, uppercase, letter-spacing 0.12em to 0.18em). Phase titles ("THE ROUND TABLE"), player names on the TV, role reveals.
- **UI body and controls:** Plus Jakarta Sans or DM Sans, tabular numerals for timers and scores.
- **Handwritten vote slates:** Caveat or Reenie Beanie for chalk on slate at the Round Table reveal.
- **TV scale floor:** body text at least 24px, labels at least 18px, phase headers 64px to 96px.

## 4. Surface physics and texture
- 2% to 4% SVG fractal-noise grain over full-bleed backgrounds, so dark surfaces read as matte cardstock.
- Candlelight vignette on every TV screen: warm radial `rgba(232, 106, 23, 0.08)` top-center or center fading to `#0B0A09` at the edges.
- Borders over drop shadows: double-framed hairlines (outer 1px `--border-brass`, inner 4px inset 1px `--border-etched`), corners 2px to 4px. No bubbly 16px+ pills.
- Portraits in arched or gilt frames with `contrast(1.1) sepia(0.15)`.

## 5. Signature components
1. **Wax seal confirmation:** circular `--wax-crimson` trigger with a concentric embossed ring; a 1.2 s press-and-hold radial fill for high-stakes actions.
2. **Round Table ring (TV):** players evenly around a central compass-rose medallion; the active speaker gets a brass rim glow; out players desaturate to 20% with a thin crimson diagonal strike.
3. **Chalkboard vote slates (phone to TV):** dark slate cards with chalk type; on the TV reveal, slates flip in 3D one by one, left to right, at a 600 ms cadence.
4. **Decoy parity (phone):** during the night, Faithful and Traitor screens share identical visual density and require at least one tap, so neighbours can't spot Traitors by glow or thumb movement.

## 6. Motion and pacing
- Curve: `cubic-bezier(0.22, 1, 0.36, 1)`. Nothing bouncy or springy.
- Standard UI transitions 300 ms to 450 ms; ceremonial reveals (role card, murder reveal, slate flip) 800 ms to 1400 ms.

## Adoption notes (Jarvis, 2026-11-20)

1. **No emerald surfaces on phones.** A Traitor-only green glow is a tell from across the room, which rule 4 above forbids and which the identical Notes panel (SPEC) was built to prevent. Use `--bg-emerald-turret` only on the TV's night screen, or not at all.
2. **Hold-to-confirm:** use the 1.2 s wax-seal hold for the night lock-in (the murder/suspect choice). Round Table votes stay a tap, changeable until voting closes: 20 people voting twice a round can't each hold for a second.
3. **Portraits:** skip. There are no photos.
4. **Adopt as written:** the palette (map it onto the existing tokens in `app/globals.css`, one token set for all three screens), Cinzel display with Cormorant Garamond italic and Plus Jakarta Sans body via `next/font/google`, the grain overlay, the vignette, hairline brass borders with 4px corners instead of shadows and 10px+ radii, the chalk slates flipping one by one on the TV reveal, the Round Table ring with the 20-odd names around a medallion, the motion curve and durations, and the TV type floor.
5. **Keep every behaviour.** This pass changes CSS, fonts, and markup structure only. No engine, view, or API change. The 72+ tests stay green and `npm run build` stays clean.
6. **The underlying design judgment comes from the frontend-design skills, not from this file.** Whoever runs the pass loads `frontend-design`, `design-taste-frontend`, and `stop-slop` first and treats this document as the client's brief: a palette and a mood, applied with craft. Specifically avoid the AI-design tells: everything centered, every block a rounded card with the same shadow, accent bars on cards, gradient heroes, emoji as section markers, decorative 01/02/03 numbering, "not X but Y" copy, and identical padding on everything. Hierarchy comes from type scale and spacing. One bold move per screen, quiet everywhere else. The TV is read from ten feet; the phone is used one-handed in a dim room; the host screen is a tool, fast and plain.
