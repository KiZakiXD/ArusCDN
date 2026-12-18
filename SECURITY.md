# Security

- Set `ARUS_KEYS` before exposing ArusCDN anywhere. Without keys it
  runs in open dev mode and warns at startup.
- Use long random secrets, separate keys per client, and give bots
  the `upload` scope instead of `admin`.
- Set `ARUS_SIGNING_SECRET` to its own random value.
- Scriptable uploads (html/svg/js) are served with a sandboxed CSP
  and `nosniff`, but a dedicated hostname for the CDN is still the
  right call.
- Put a reverse proxy with TLS in front for anything public.
