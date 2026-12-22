# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`docs/GLOSSARY.md`** (single-context project glossary)
- **`docs/adr/`** (`0001`, `0002`, `0003` — read ADRs that touch the area you're about to work in)

## File structure

Single-context repo:

```
/
├── AGENTS.md
├── DESIGN.md
├── CONTEXT.md
└── docs/
    ├── GLOSSARY.md
    ├── adr/
    │   ├── 0001-online-store-scope-and-phased-ai.md
    │   ├── 0002-core-domain-policies.md
    │   └── 0003-tech-stack-architecture-and-paas-deployment.md
    ├── agents/
    ├── srs/
    └── ...
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `docs/GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding.
