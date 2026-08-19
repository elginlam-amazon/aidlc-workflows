---
inclusion: always
name: testing-standards
description: Testing standards enforced by the testing agent
---

# Testing Standards — Quality Gate

## Coverage Requirements

### Minimum Thresholds

- **Overall coverage:** Must not decrease from current baseline
- **New code coverage:** Minimum 80% line coverage for new/changed code
- **Critical paths:** 100% branch coverage for authentication, authorization, payment, and data mutation logic

### What Counts

- Unit tests: Function/method level isolation
- Integration tests: Component interaction verification
- Contract tests: API boundary validation

## Required Test Patterns

### Every Public API Must Have

- Happy path test (expected inputs → expected output)
- Error case test (invalid inputs → appropriate error)
- Boundary condition test (edge values, empty, null, max)

### Specific Requirements

- **Async operations:** Test both success and failure callbacks/promises
- **State mutations:** Verify before and after state
- **External dependencies:** Use mocks/stubs, verify interaction contracts
- **Error handling:** Verify error messages, codes, and recovery behavior

## Anti-Patterns to Flag

### Flaky Test Indicators (Medium severity)

- `setTimeout`/`sleep`/`time.sleep` in tests without explicit reason
- Tests that depend on execution order
- Tests sharing mutable state (global variables, shared DB records)
- Non-deterministic assertions (random values, timestamps without freezing)
- Network calls in unit tests without mocking

### Inadequate Tests (High severity)

- Tests that assert nothing meaningful (empty assertions)
- Tests that only test the happy path with no error cases
- Tests that test implementation details rather than behavior
- Snapshot tests without clear purpose or human review process

## Property-Based Testing

Flag opportunities for property-based tests when:

- Pure functions with well-defined input/output contracts
- Serialization/deserialization round-trips
- Mathematical properties (commutativity, associativity, idempotency)
- State machine transitions

## Test Naming Convention

Tests must clearly describe:

1. The unit being tested
2. The scenario/condition
3. The expected outcome

Example: `test_createUser_withDuplicateEmail_returnsConflictError`
