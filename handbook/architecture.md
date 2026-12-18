# How ArusCDN is put together

```text
upload -> hash while streaming -> blob stored once by SHA-256
       -> index maps a short id to name/visibility/expiry
download -> /f/<id>/<name> -> ETag, range, immutable cache
private  -> same path, but needs an HMAC signed link or admin key
```

- `core/` — blob store, MIME map, API-key auth, link signer.
- `edge/` — the HTTP server: upload API, delivery, panel hosting,
  rate limiting, CORS.
- `panel/` — drag-and-drop dashboard, plain HTML/CSS/JS.
- `bin/` — CLI: `serve`, `prune`, `stats`.
- `spec/` — node:test suite.

The index is a single JSON file written atomically; blobs are
plain files. Backing up ArusCDN means copying the data directory.
