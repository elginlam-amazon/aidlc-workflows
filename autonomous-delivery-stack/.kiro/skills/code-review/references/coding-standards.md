---
inclusion: always
name: org-coding-standards
description: Organization-wide coding standards enforced by all quality gate agents
---

# Organization Coding Standards

## Code Quality Rules

### Complexity Limits

- **Cyclomatic complexity:** Maximum 15 per function
- **Cognitive complexity:** Maximum 20 per function
- **Function length:** Maximum 50 lines (excluding blank lines and comments)
- **File length:** Maximum 500 lines (flag as high if >300 without clear separation)
- **Nesting depth:** Maximum 4 levels

### Naming Conventions

- Classes: PascalCase
- Functions/methods: camelCase (TypeScript/JavaScript/Java) or snake_case (Python/Go)
- Constants: SCREAMING_SNAKE_CASE
- Private members: prefix with underscore (Python) or use access modifiers
- Boolean variables: prefix with is/has/should/can

### Error Handling

- All async I/O operations MUST have explicit error handling
- Never swallow exceptions silently (empty catch blocks = blocker)
- Use typed/specific errors over generic Error/Exception
- Always include error context (what operation failed, with what inputs)
- HTTP clients must handle timeout, network, and HTTP error responses

### API Contracts

- Breaking changes to public APIs require semver major version bump
- All public APIs must have input validation
- API responses must include appropriate error codes and messages
- Deprecation: mark with @deprecated annotation, document migration path

### Architecture

- Dependency direction: outer layers depend on inner (domain never depends on infra)
- No circular dependencies between modules/packages
- Single Responsibility: each module/class has one reason to change
- Interface segregation: prefer many small interfaces over few large ones

## Security Standards

### Authentication & Authorization

- Never store plaintext passwords or tokens in code
- All endpoints handling user data must verify authentication
- Use parameterized queries for all database operations
- Validate and sanitize all user input at system boundaries

### Secrets Management

- Secrets MUST come from environment variables or secret managers
- No API keys, passwords, or tokens in source code
- No secrets in commit history (even if later deleted)
- Configuration files must not contain production secrets

### Input Validation

- Validate input type, length, format, and range
- Reject unexpected input rather than trying to sanitize
- Use allowlists over denylists where possible

## Documentation Requirements

### Required Documentation

- Every public function/method: JSDoc/docstring with params and return
- Every new module: README or module-level documentation
- Breaking changes: CHANGELOG entry
- Architecture decisions: ADR for significant choices
- API changes: Updated API documentation

### Quality Criteria

- Documentation must be current (matches implementation)
- Include at least one usage example for public APIs
- Error scenarios must be documented
