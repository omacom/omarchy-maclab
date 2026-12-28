# Domain Docs

How contributors and coding agents consume this repository's domain documentation before editing code.

## Read before exploring

- **`GLOSSARY.md`** at the repo root: the canonical vocabulary of Omarchy Mac Lab, and the synonyms to avoid.
- **`docs/architecture.md`**: the high-level component map and trust boundaries.
- **`docs/adr/`**: read ADRs that touch the area you are changing.
- **`docs/spec/spec.md`**: the locked specification the lab is built from.

## Use the glossary's vocabulary

When naming a domain concept in an issue title, refactor proposal, doc, or test name, use the exact term defined in `GLOSSARY.md`. Never drift to synonyms the glossary explicitly avoids.

If a needed concept is missing from `GLOSSARY.md`, check whether an existing term already covers it before proposing a new glossary entry.

## Flag ADR conflicts

If a proposed change contradicts an existing ADR, surface the contradiction explicitly rather than overriding it silently, for example:

> _Contradicts ADR 0007 (Node is for the lab's web alone), but worth reopening because…_
