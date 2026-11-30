# Hard-coded colors in `src/renderer/styles/`

Input for a later token-migration PR (M3-04 follow-up). Nothing here was replaced yet.
Counted with `#rgb`, `#rrggbb` and `#rrggbbaa` literals (case-insensitive); `rgba()`/`rgb()` literals are not counted.
Total: 799 hex literals, 463 distinct values (21 of them are the token definitions in `tokens.css`).

## Count per file

| File                       | Hex literals |
| -------------------------- | -----------: |
| `subtitle-studio.css`      |          113 |
| `intro-studio.css`         |          110 |
| `youtube-output.css`       |           75 |
| `bgm-studio.css`           |           63 |
| `preview-modal.css`        |           63 |
| `concat-render.css`        |           53 |
| `material-render.css`      |           52 |
| `settings-dialogs.css`     |           34 |
| `ai-assistant.css`         |           32 |
| `photo-insertion.css`      |           28 |
| `asset-card.css`           |           27 |
| `audio-bgm.css`            |           27 |
| `workspace.css`            |           23 |
| `tokens.css` (definitions) |           21 |
| `clip-editor.css`          |           19 |
| `topbar.css`               |           19 |
| `library.css`              |           12 |
| `publish.css`              |           12 |
| `buttons.css`              |            8 |
| `status.css`               |            7 |
| `responsive-overrides.css` |            1 |
| `base.css`                 |            0 |

## Top 20 repeated values and suggested tokens

Suggested names are proposals; "near" means the value is close to but not equal to an existing token, so adopting
it changes pixels slightly and needs a visual review.

| #   | Value     | Uses | Suggested token                                                    |
| --- | --------- | ---: | ------------------------------------------------------------------ |
| 1   | `#0b141a` |   16 | `--surface-sunken` (new; near `--bg` `#081016`)                    |
| 2   | `#101b22` |   15 | `--panel` (near `#101a22`)                                         |
| 3   | `#14222b` |   14 | `--panel-soft` (near `#14212b`)                                    |
| 4   | `#fff`    |   14 | `--text-on-strong` / `--white` (new)                               |
| 5   | `#71838e` |   12 | `--muted-dim` (new; darker than `--muted`)                         |
| 6   | `#ffaaa0` |   11 | `--danger-soft` (new; light text on danger tint)                   |
| 7   | `#111c23` |    9 | `--surface-sunken-2` (new) or `--panel`                            |
| 8   | `#14212a` |    9 | `--panel-soft` (near `#14212b`)                                    |
| 9   | `#0d171e` |    8 | `--surface-sunken` (new)                                           |
| 10  | `#030608` |    8 | `--scrim-strong` (new; near black overlays/video backdrop)         |
| 11  | `#000`    |    8 | `--black` (new)                                                    |
| 12  | `#111d25` |    7 | `--panel` (near)                                                   |
| 13  | `#81939d` |    7 | `--muted` (near `#92a2af`) or `--muted-dim`                        |
| 14  | `#0d161d` |    7 | `--surface-sunken` (new)                                           |
| 15  | `#83949e` |    7 | `--muted-dim` (near)                                               |
| 16  | `#ffc369` |    7 | `--warning-soft` (new; light text on warning tint, near `#f5a524`) |
| 17  | `#ffb4a9` |    6 | `--danger-soft` (near `#ffaaa0`)                                   |
| 18  | `#eef3f5` |    6 | `--text-primary` (near `#edf2f6`)                                  |
| 19  | `#a8bac2` |    6 | `--text-secondary` (new; between `--text-primary` and `--muted`)   |
| 20  | `#cceca2` |    6 | `--accent-soft` (new; light tint of `--accent` `#c6f36b`)          |

Observations: many near-duplicate dark surfaces (`#0b141a`, `#0d161d`, `#0d171e`, `#111c23`, `#111c24`, `#111d25`,
`#101b22`, `#14212a`, `#14222b`, `#15232c`) differ by 1-2 RGB steps. Collapsing them onto three surface tokens
(`--surface-sunken`, `--panel`, `--panel-soft`) is the biggest win. Likewise `#71838e`/`#778994`/`#81939d`/`#83949e`
collapse onto one or two muted greys.
