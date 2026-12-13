# Domain Docs

Single-context domain layout: [GLOSSARY.md](../../GLOSSARY.md) at repo root and [docs/adr/](../adr/) for architectural decisions.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/adr/`**: read ADRs touching the area you are about to work in.

## Use the glossary's vocabulary

When naming a domain concept (issue title, refactor proposal, hypothesis, test name), use the term defined in `GLOSSARY.md` and avoid its `_Avoid_` synonyms. If a needed concept is missing, reconsider inventing new language or flag the gap for `/domain-modeling`.

## Flag ADR conflicts

If your proposal contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-000N (...), worth reopening because…_
