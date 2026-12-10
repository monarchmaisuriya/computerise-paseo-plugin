# Current-layout shortcut resolution

- Status: approved for implementation under continuing desktop task; full because keyboard targeting semantics expand
- Scope: engine.ts/engine-scripts.ts/keys.ts/mcp.ts and tests/docs. Additive key layout argument only; no input source switching or helper.

## Context and problem

Physical US ANSI mappings are explicit today. Users of non-US layouts also need shortcuts by the character their active layout produces, without silently changing existing physical-key behavior. [verified: server/keys.ts:1-78; engine key method]

## Goals / Non-goals

Add key layout enum physical-us/current, default physical-us. Current mode resolves printable single characters read-only using native current-layout translation; special keys retain named key codes. Verify layout identity before every repeated key event. Do not change the input method or claim composition-input support. Unicode type remains the text-insertion mechanism. Success: read-only native resolution for current source, synthetic alternative mappings, stale-layout/no-input tests. Guardrail: unsupported/ambiguous mappings refuse, no silent US fallback. Check at increment completion.

## What is true today

NSEvent.charactersByApplyingModifiers uses the current keyboard layout without modifying dead-key state. Official Apple characters(byApplyingModifiers:) docs, installed AppKit NSEvent.h:366-371, and native keycode-0 read-only probe returning a verified in this task. API macOS10.15+. TISCopyCurrentKeyboardInputSource gives active source identity; ABC-India observed. UCKeyTranslate is discouraged in installed SDK and unavailable directly in bridge; no use proposed.

## Options considered

| Aspect | Native event translation | Static mappings for many layouts |
| --- | --- | --- |
| How | Enumerate physical keycodes read-only, compare translated character | Maintain keyboard-specific tables |
| Fit | Existing fixed native bridge | Duplicates platform truth |
| Cost/risk | Assumption one day; nil/ambiguous mapping tested | Ongoing drift/missing layouts |
| Gives up | No composition/dead-key guarantee | Correct active layout behavior |
| Completeness | 8/10 for direct printable shortcuts | 4/10 for unknown layouts |

RECOMMENDATION: native translation with explicit refusal, never guessed fallback.

## Decision

Add internal resolveKey script accepting combo base character and original modifiers, return {code,flags,sourceId}. Parse modifier names in existing keys owner. Preserve literal underscore/plus and printable Unicode single code point. For current mode, determine requested key character independent of Command/Control/Option semantics, search unmodified then Shift-translated current-layout keycodes 0..127. Preserve requested modifier bits and add Shift only when required by resolved character. Prefer lowest matching keycode within each modifier tier, no duplicate ambiguity claim for equivalent physical outputs. Unsupported null/multi-character/dead-key input refuses. Special named keys bypass character resolution but still bind source identity in current mode.

Native resolver loads AppKit/Carbon only inside invoked function. Uses TIS active-source ID and NSEvent read-only characters translation. Keyboard script current mode rechecks active source before each event pair, in addition to existing receiver/pid checks. No direct input-source mutation. Automatic shortcut approval remains derived from explicit combo modifiers and current shared policy. Physical-us unchanged, not relabeled layout-aware.

## Cost and scope

One day assumption; no dependencies/persisted data/migration. Blast radius optional key path. Undo by omitting additive argument. Defer composition handling rather than invent committed text through shortcuts. New layout source metadata only, no typed text in errors/logs.

## Design

Existing parseKeyCombo supports physical syntax; new parseCurrentKeyCombo shares modifier parser and returns key/flags plus optional physical special code. Printable matching is native; result validates code0..127, flags allowed modifier mask, nonempty source ID. Source change during resolution/dispatch refuses. Empty/invalid combo, huge character, unsupported source, native timeout fail loudly; no repeated input on failure. Privacy unchanged. No UI/new tool name. Default false behavior unchanged. Tests actual fixed script with controlled bridge doubles, engine argument propagation, MCP layout option, read-only native resolver and keyboard stale-source refusal. No desktop typing trial during active user input.

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Input method lacks direct layout | Explicit unsupported, type for text |
| Layout changes while shortcut waits | Resolve during action then source check per event |
| Command changes translation semantics | Character matching ignores shortcut modifiers, preserves explicit bits, document contract |
| Native cache stale | No persistent mapping cache, source identity checked |

## Acceptance criteria

- Existing key calls preserve physical-US behavior.
- Current-layout printable key resolves from platform data; missing mapping refuses without input.
- Layout change before/between repeated keys stops remaining event pairs.
- Explicit modifiers still trigger Automatic approval; no input-source change occurs.

## Rollout and rollback

Unit/native-boundary tests before read-only native resolution. Full suite/typecheck and independent review before publication. Source-level capability may remain development until non-US fixture key delivery is physically verified. Prior v0.17.0 rollback, no persisted state change.

## Parts

| Files | Operation | Purpose |
| --- | --- | --- |
| keys.ts/keys.test.ts | change | Explicit current-layout parser |
| engine.ts/engine-scripts.ts | change | Native resolver and repeated-key identity checks |
| mcp.ts/test-engine.ts/tests | change | Additive layout option |
| README.md/plugin.ts | change | Accurate physical/current/composition distinction |

- [x] Parser/resolver tests and implementation. Done: unsupported/shift/current source cases pass.
- [x] Engine/endpoint/per-event identity tests. Done: no stale-layout key input.
- [x] Read-only native probe/full suite/typecheck/review. Done: evidence recorded without unsupported composition claim.

## Independent check

Pending.

Final focused safe-source review found no remaining blockers, confirmed direct-layout source and modifier/source-change checks, and independently ran 380 selected synthetic tests. Native direct-layout read-only resolution passed; no native key-delivery or composition claim follows. Whitespace-classification mutation was caught and source restored exactly.

Independent review found one blocking whitespace classification issue, two must-verify coverage/input-method issues and one modifier-mask note. Fixed whitespace before classification; only named special keys receive physical codes, printable aliases remain native character requests. Added actual fixed-script boundary tests for alternate positions, Shift, nil/multicharacter results, source change during resolution and between repeated event pairs. Direct-layout source type is required; composition input sources refuse explicitly. Native modifier result uses an allowed-bit mask. Applied, not re-checked. Read-only actual current-layout resolver passed; no alternate-layout delivery or composition-completion claim.

## Changes made

None.

Implemented explicit current-layout resolution and source identity checks, preserving physical-US default. Independent parser/coverage findings addressed as above. Native source type required the literal public returned value TISTypeKeyboardLayout because the named constant was undefined in this bridge; actual source probe verified ABC-India and that type, and corrected native test passed. Three read-only native display/layout cases passed; 31 parser/input/native-resolver boundary tests passed. No posted-key alternate-layout trial or composition support claim. Combined default suite before the final literal correction had 536 passes; final whole-suite run remains recorded in the development evidence.

## Open questions

Composition input methods and cross-layout real key-delivery compatibility need dedicated isolated workstation trials. No claim those are completed by direct printable resolution.
