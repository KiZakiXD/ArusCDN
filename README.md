<div align="center">

<img src="brand/logo.svg" width="420" alt="ArusCDN">

**Your files, flowing fast.**

</div>

ArusCDN is a self-hosted file CDN with zero dependencies. Upload a
file, get a stable link, serve it with proper caching, ranges, and
access control — from one Node process and a folder on disk.

## Run it

Node 20+ is the only requirement.

```bash
git clone https://github.com/KiZakiXD/ArusCDN.git
cd ArusCDN
ARUS_KEYS="panel:change-this-long-secret:admin" npm start
```

Panel: http://127.0.0.1:8791

Without `ARUS_KEYS` it runs in open dev mode (anyone can upload and
delete) and warns you at startup. Set keys before exposing it.

## Upload

Raw-body PUT, no multipart dance:

```bash
curl -X PUT --data-binary @photo.png \
  -H "Authorization: Bearer change-this-long-secret" \
  http://127.0.0.1:8791/api/files/photo.png
```

```json
{
  "id": "9f2c1ab4e0d3a5f7",
  "name": "photo.png",
  "size": 48213,
  "visibility": "public",
  "deduped": false,
  "url": "http://127.0.0.1:8791/f/9f2c1ab4e0d3a5f7/photo.png"
}
```

Optional headers: `x-arus-visibility: private`,
`x-arus-ttl-hours: 24`.

## What you get

- **Content-addressed storage** — files are stored once by SHA-256;
  re-uploading the same bytes dedupes for free
- **API keys with scopes** — `upload` for bots, `admin` for you
- **Public and private files** — private ones need an HMAC signed,
  expiring link (`POST /api/files/:id/sign`)
- **Real delivery semantics** — ETag/`If-None-Match`, byte ranges
  (video seeking works), `immutable` caching for public files,
  `no-store` for private ones
- **Sandboxed scriptable uploads** — html/svg/js are served with a
  locked-down CSP so stored files can't run script on your origin
- **TTL expiry** with a `prune` command, rename, search, stats
- **Drag-and-drop panel** with copy-link, rename, delete
- **Rate limiting and optional CORS** for embedding in your sites
- **Zero dependencies** — Node standard library only

## API

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `PUT` | `/api/files/:name` | upload | raw body upload |
| `GET` | `/api/files?q=` | upload | list/search |
| `GET` | `/api/stats` | upload | counts and bytes |
| `PATCH` | `/api/files/:id` | admin | rename, visibility, TTL |
| `DELETE` | `/api/files/:id` | admin | delete |
| `POST` | `/api/files/:id/sign` | admin | signed link `{ttlMinutes}` |
| `GET`/`HEAD` | `/f/:id/:name` | public/signed | delivery, `?dl=1` forces download |
| `GET` | `/api/health` | — | liveness + stats |

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `ARUS_HOST` | `127.0.0.1` | bind address |
| `ARUS_PORT` | `8791` | port |
| `ARUS_DATA` | `./data` | blobs + index directory |
| `ARUS_MAX_MB` | `100` | max upload size |
| `ARUS_KEYS` | — | `name:secret:scope,...` |
| `ARUS_SIGNING_SECRET` | first key | HMAC secret for signed links |
| `ARUS_CORS_ORIGIN` | — | e.g. `https://your-site.example` |

## Layout

```text
bin/       CLI: serve, prune, stats
core/      blob store, MIME, API-key auth, link signer
edge/      HTTP server: upload API, delivery, rate limit
panel/     drag-and-drop dashboard
spec/      node:test suite
handbook/  architecture notes
```

Backing up is copying the data directory. There is no database
server to babysit.

## Tests

```bash
npm run check
```

## License

MIT

---

**Maintained by [@kizakixd](https://github.com/KiZakiXD)**

[GitHub](https://github.com/KiZakiXD) ·
[Instagram](https://instagram.com/iamkizakixd) ·
[Telegram](https://t.me/kizakixd)
