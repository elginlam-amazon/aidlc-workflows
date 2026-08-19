---
inclusion: always
name: architecture-patterns
description: Approved architecture patterns the coding agent validates against
---

# Architecture Patterns — Coding Agent

## Approved Patterns

### Layered Architecture

```text
┌─────────────────────────┐
│     Presentation        │  (Controllers, API handlers, CLI)
├─────────────────────────┤
│     Application         │  (Use cases, orchestration, commands/queries)
├─────────────────────────┤
│     Domain              │  (Entities, value objects, domain services)
├─────────────────────────┤
│     Infrastructure      │  (Database, HTTP clients, file system)
└─────────────────────────┘
```

**Rules:**

- Dependencies point inward only (presentation → application → domain)
- Domain layer has ZERO external dependencies
- Infrastructure implements interfaces defined in domain
- Application layer orchestrates domain operations

### Hexagonal Architecture (Ports & Adapters)

- Domain core defines ports (interfaces)
- Adapters implement ports for specific technologies
- Test adapters allow testing without infrastructure

### Event-Driven Architecture

- Commands trigger state changes
- Events are emitted after state changes
- Handlers react to events asynchronously
- Events are immutable facts (past tense naming)

## Dependency Rules

### Allowed

- Presentation → Application (use cases)
- Application → Domain (entities, services)
- Infrastructure → Domain interfaces (implementing ports)
- Application → Infrastructure interfaces (not concrete implementations)

### Forbidden (Flag as High/Blocker)

- Domain → Infrastructure (domain must not know about DB, HTTP, etc.)
- Domain → Presentation (domain must not know about controllers)
- Cross-module direct dependencies (use events or shared interfaces)
- Circular dependencies at any level

## Module Boundary Rules

### Each Module Must Have

- A clear public API (exported interfaces/functions)
- Internal implementation details not exported
- Its own test suite
- Documentation of its responsibility

### Module Communication

- Prefer: Events, shared interfaces, dependency injection
- Avoid: Direct imports of internal implementation from other modules
- Never: Reaching into another module's database tables or internal state
