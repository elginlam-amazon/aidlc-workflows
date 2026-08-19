---
inclusion: always
name: documentation-standards
description: Documentation standards enforced by the documentation agent
---

# Documentation Standards — Quality Gate

## Required Documentation by Change Type

| Change Type | Required Documentation |
|-------------|----------------------|
| New public API | JSDoc/docstring + usage example + API docs update |
| New module/package | README.md with purpose, usage, and examples |
| Breaking change | CHANGELOG entry + migration guide |
| New feature | User-facing docs update + CHANGELOG entry |
| Bug fix | CHANGELOG entry (if user-facing) |
| Architecture decision | ADR (Architecture Decision Record) |
| Configuration change | Updated deployment/config docs |
| New dependency | Justification in PR + update to dependency docs |

## Documentation Quality Criteria

### JSDoc/Docstring Requirements

Every public interface must include:

- Brief description (what it does, not how)
- `@param` / parameter descriptions with types
- `@returns` / return value description
- `@throws` / exceptions that may be raised
- At least one usage example for non-trivial functions

### README Requirements for New Modules

- **Purpose:** What problem does this module solve?
- **Installation/Setup:** How to get started
- **Usage:** Basic usage examples
- **API:** Key functions/classes with descriptions
- **Configuration:** Available options

### CHANGELOG Format (Keep a Changelog)

```markdown
## [Unreleased]
### Added
- New feature description (#issue-number)
### Changed
- Change description (#issue-number)
### Fixed
- Bug fix description (#issue-number)
### Removed
- Removed feature description (#issue-number)
### Security
- Security fix description (CVE if applicable)
```

### Architecture Decision Records (ADR)

Required for:

- New technology/framework adoption
- Significant architecture changes
- Trade-off decisions affecting multiple components
- Deviations from established patterns

Format:

```markdown
# ADR-NNN: Title

## Status: Proposed | Accepted | Deprecated | Superseded

## Context
What is the problem or decision that needs to be made?

## Decision
What was decided and why?

## Consequences
What are the trade-offs? What becomes easier/harder?
```

## Compliance Checks

### Severity: High

- Public API with no documentation at all
- Breaking change with no CHANGELOG or migration guide
- New module with no README

### Severity: Medium

- Incomplete parameter documentation
- Missing usage examples
- Outdated docs that contradict current implementation

### Severity: Low

- Minor formatting inconsistencies
- Missing @since tags
- Documentation could be clearer (subjective)
