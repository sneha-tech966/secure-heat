# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Secure-Heat, please report it responsibly by opening a private security advisory on GitHub or emailing the maintainers directly. Do **not** open a public issue with exploit details.

## Scope & Design Notes

- Sensor authentication uses per-sensor API keys (stored as SHA-256 hashes) and HMAC-SHA256 request signatures (secrets encrypted at rest with AES-256-GCM).
- Mutual TLS (mTLS) between edge sensors and the gateway is out of scope for this repository and should be terminated at a reverse proxy or API gateway in production.
- All datasets, model metrics, and seeded dashboard data are synthetic.
