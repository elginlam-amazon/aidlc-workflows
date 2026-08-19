---
inclusion: always
name: anti-patterns
description: Common anti-patterns the coding agent should flag
---

# Anti-Patterns — Coding Agent

## Architecture Anti-Patterns

### God Class / God Module (High)

- Single class/module with > 10 public methods OR > 500 lines
- Handles multiple unrelated responsibilities
- Fix: Split by responsibility (Single Responsibility Principle)

### Circular Dependencies (Blocker)

- Module A imports B, B imports A (directly or transitively)
- Creates tight coupling and makes testing impossible
- Fix: Extract shared interface, use dependency injection

### Anemic Domain Model (Medium)

- Domain entities with only getters/setters, no behavior
- All logic in "service" classes operating on data objects
- Fix: Move behavior into domain objects where it belongs

### Big Ball of Mud (High)

- No clear module boundaries
- Any component depends on any other
- Fix: Define clear module interfaces, enforce dependency rules

## Code Smell Patterns

### Long Parameter List (Medium)

- Functions with > 5 parameters
- Fix: Group related params into a configuration/options object

### Feature Envy (Medium)

- Method that uses more features of another class than its own
- Fix: Move the method to the class it envies

### Shotgun Surgery (High)

- Making one change requires editing many unrelated files
- Indicates scattered/duplicated logic
- Fix: Consolidate the logic into a single module

### Primitive Obsession (Medium)

- Using primitives (string, int) instead of small domain types
- e.g., `userId: string` instead of `type UserId = string & { _brand: 'UserId' }`
- Fix: Create value objects / branded types for domain concepts

## Performance Anti-Patterns

### N+1 Queries (High)

- Fetching a list, then making one query per item
- Fix: Use batch/bulk queries, eager loading, or data loaders

### Unbounded Collection (High)

- Loading entire database table without pagination
- Missing LIMIT clause or pagination on list endpoints
- Fix: Always paginate, set reasonable defaults

### Synchronous I/O in Hot Path (Medium)

- Blocking calls in event loops or request handlers
- Fix: Use async/await, move to background workers

## Security-Adjacent Code Smells

### Hardcoded Configuration (Medium)

- Magic numbers, hardcoded URLs, embedded timeouts
- Fix: Extract to configuration with named constants

### Missing Input Validation (High)

- Public functions accepting user input without type/range/format checks
- Fix: Validate at system boundaries, fail fast on invalid input
