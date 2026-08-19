---
inclusion: always
name: security-policy
description: Security policies enforced by the security agent — ANY violation of severity high or above blocks merge
---

# Security Policy — Quality Gate Standards

## Classification

ALL security findings are classified with the following severity:

- **Blocker:** Confirmed vulnerability that is directly exploitable (RCE, auth bypass, data exposure)
- **High:** Likely vulnerability requiring specific conditions (SQL injection, XSS, SSRF, IDOR)
- **Medium:** Defense-in-depth issue (missing headers, overly permissive CORS, info disclosure)
- **Low:** Best practice deviation (not using latest crypto, verbose error messages in dev)

## OWASP Top 10:2021 Checks

### A01 — Broken Access Control (Blocker/High)

- Missing authorization checks on endpoints
- IDOR (Insecure Direct Object References) — user can access others' data by changing ID
- Privilege escalation — user can perform admin actions
- Missing CORS restrictions allowing cross-origin access
- Force browsing to authenticated/admin pages

### A02 — Cryptographic Failures (High)

- Hardcoded encryption keys or salts
- Use of deprecated algorithms (MD5, SHA1 for security, DES, RC4)
- Passwords stored without proper hashing (bcrypt/argon2/scrypt required)
- Sensitive data transmitted without encryption
- Missing TLS certificate validation

### A03 — Injection (Blocker/High)

- SQL injection (string concatenation in queries)
- Command injection (os.system, subprocess with shell=True)
- LDAP injection
- XPath injection
- Template injection (user input in template strings)
- Log injection (unsanitized data in log statements)

### A04 — Insecure Design (Medium/High)

- Missing rate limiting on authentication endpoints
- No account lockout mechanism
- Missing CSRF protection on state-changing operations
- Lack of input validation at trust boundaries

### A05 — Security Misconfiguration (Medium)

- Debug mode enabled in production configs
- Default credentials in configuration
- Unnecessary features/services enabled
- Missing security headers (CSP, X-Frame-Options, etc.)
- Overly permissive IAM policies

### A06 — Vulnerable Components (High)

- Dependencies with known HIGH/CRITICAL CVEs
- Outdated frameworks with security patches available
- Using abandoned/unmaintained libraries

### A07 — Authentication Failures (Blocker/High)

- Missing authentication on sensitive endpoints
- Weak password requirements
- Missing MFA on admin operations
- Session tokens in URLs
- Missing session invalidation on logout

### A08 — Data Integrity Failures (High)

- Insecure deserialization (pickle.loads, yaml.load without SafeLoader)
- Missing integrity checks on downloaded code/updates
- Untrusted data used in critical decisions without validation

### A09 — Logging & Monitoring (Medium)

- Sensitive data (passwords, tokens, PII) in logs
- Missing audit logging for security-relevant events
- Log injection vulnerabilities

### A10 — SSRF (High)

- User-controlled URLs used in server-side requests without validation
- Missing URL scheme/host allowlists
- Internal network access via SSRF

## Secrets Detection Rules

The following patterns are ALWAYS blocker severity:

- AWS access keys (`AKIA[0-9A-Z]{16}`)
- Private keys (`-----BEGIN.*PRIVATE KEY-----`)
- Connection strings with embedded passwords
- API tokens > 20 characters in string literals
- OAuth client secrets
- JWT signing keys

## Dependency Policy

- No dependencies with CRITICAL CVEs (within 30 days of disclosure)
- No dependencies with HIGH CVEs (within 90 days of disclosure)
- No dependencies from packages with < 100 weekly downloads (typosquat risk)
- Pin exact versions (no open ranges like `^` or `~` for production)
