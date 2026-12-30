# Subdomain undangan (add-on, #34 / #22)

`https://saya-kamu.ngaturi.com` menampilkan undangan `https://ngaturi.com/saya-kamu`
lewat rewrite internal di `src/proxy.ts`. URL di browser tetap subdomain, dan
link path lama tetap berlaku.

Subdomain adalah **add-on berbayar** per undangan (`purchase_kind =
invitation_subdomain`, harga `SUBDOMAIN_ADDON_PRICE` di
`src/lib/payments/plans.ts`). Add-on hanya bisa dibeli untuk undangan yang
sudah berbayar. Setelah dibayar, `invitations.subdomain_activated_at` terisi
dan berlaku selama undangan aktif. Jika slug diubah, subdomain ikut berubah.

## Perilaku

| Permintaan                                                        | Hasil                                                          |
| ----------------------------------------------------------------- | -------------------------------------------------------------- |
| `saya-kamu.ngaturi.com/` (add-on aktif)                           | rewrite ke `/saya-kamu`, guard published/expired seperti biasa |
| `saya-kamu.ngaturi.com/?to=andi`                                  | rewrite ke `/saya-kamu?to=andi`                                |
| `saya-kamu.ngaturi.com/` (tanpa add-on)                           | 307 ke `ngaturi.com/saya-kamu` (query `to` ikut)               |
| `unknown.ngaturi.com/`, undangan draft/kedaluwarsa                | 404 dari halaman undangan                                      |
| `saya-kamu.ngaturi.com/robots.txt`                                | `Disallow: /` (data pribadi, lihat #47)                        |
| font/musik/file publik (`/themes/...woff2`, `.mp3`)               | dilayani apa adanya                                            |
| path lain (`/pricing`, `/dashboard`, `/sitemap.xml`, ...)         | 308 ke `ngaturi.com/<path>`                                    |
| `/api/*`                                                          | tidak melewati proxy (matcher), API publik tetap global        |
| `www`, `dev`, `media-dev`, nama terlarang lain, `a.b.ngaturi.com` | tidak dianggap undangan                                        |

Daftar nama terlarang ada di `src/lib/invitation/reserved-slugs.ts`, dipakai
bersama oleh validator slug dan proxy. Proxy tidak melakukan query DB.

Proxy membaca hostname dari header `Host`, **bukan** `request.nextUrl.hostname`.
Di Next self-hosted, `nextUrl` dibangun dari alamat bind server
(`http://0.0.0.0:8080`), jadi hostname asli pengunjung hanya ada di header
`Host` (lihat `next/dist/server/lib/router-utils/resolve-routes.js`). Karena
itu Tunnel tidak boleh meng-override Host header.

Cookie Better Auth **tidak** diperlebar ke `.ngaturi.com`. Subdomain undangan
adalah permukaan publik, jadi pemilik yang membuka undangan draft lewat
subdomain akan mendapat 404. Pratinjau pemilik tetap lewat `ngaturi.com/<slug>`.

## Flag

```
INVITATION_SUBDOMAINS_ENABLED=false   # default
```

Domain diambil dari host `BETTER_AUTH_URL`. Selama flag `false`, proxy tidak
melakukan rewrite, semua link tetap `ngaturi.com/<slug>`, dan add-on tidak bisa
dibeli (API mengembalikan 400 dan tombol tidak tampil).

Untuk DEV (`dev.ngaturi.com`), biarkan `false`. `*.dev.ngaturi.com` adalah
subdomain tingkat dua dan tidak tercakup Universal SSL.

## Rollout production (Cloudflare Tunnel)

1. **Audit slug yang sudah ada** (read-only). Slug ini tetap berlaku sebagai
   path, tetapi tidak bisa dipakai sebagai subdomain sampai diubah:

   ```sql
   SELECT id, slug, is_paid
   FROM invitations
   WHERE slug !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
      OR slug LIKE 'xn--%'
      OR slug IN ('www','app','dev','staging','media','media-dev','legacy-media',
                  'cdn','assets','static','status','docs','blog','help',
                  'mail','email','send','bounce','smtp','autodiscover',
                  'kelola-tamu','billing','register','llms.txt');
   ```

   Daftar lengkapnya ada di `src/lib/invitation/reserved-slugs.ts`.

2. **Cocokkan zone DNS dengan daftar nama terlarang.** Buka Cloudflare →
   DNS → Records untuk `ngaturi.com`. Setiap nama yang punya record sendiri,
   **termasuk yang hanya MX/TXT** (mis. `send` dari verifikasi Resend), tidak
   ikut wildcard `*`. Bila ada nama yang belum tercantum di
   `RESERVED_SLUGS`, tambahkan dulu dan deploy sebelum fitur dinyalakan, agar
   add-on tidak terjual untuk subdomain yang tidak akan pernah terbuka. Ulangi
   setiap kali menambah record DNS baru.
3. **Migrasi DB**: `0010_invitation_subdomain_addon.sql` (hanya menambah nilai
   enum dan kolom nullable). Wajib **sebelum** deploy; ikuti
   [runbook 0010](database-migration-0010-runbook.md).
4. **DNS**: buat record `*` → tunnel (`<tunnel-id>.cfargotunnel.com`),
   **Proxied**. Record eksplisit (`dev`, `media-dev`, `www`, apex) tetap menang
   atas wildcard. Universal SSL sudah mencakup `*.ngaturi.com`.
5. **Tunnel**: tambahkan public hostname `*.ngaturi.com` ke service Next.js
   yang sama dengan `ngaturi.com`. **Jangan** isi "HTTP Host Header" override,
   karena proxy membutuhkan hostname asli.
6. **Cloudflare WAF/Bot rules**: pastikan rule yang hanya mengizinkan
   `ngaturi.com` juga mencakup `*.ngaturi.com` bila ada.
7. **Deploy** release yang memuat perubahan ini, lalu set
   `INVITATION_SUBDOMAINS_ENABLED=true` di env runtime dan restart container.
8. **Verifikasi**:
   - `curl -sI https://<slug-berbayar-dengan-add-on>.ngaturi.com/` → 200, `x-robots-tag: noindex...`
   - `curl -sI https://<slug-tanpa-add-on>.ngaturi.com/` → 307 ke `ngaturi.com/<slug>`
   - `curl -s https://<slug>.ngaturi.com/robots.txt` → `Disallow: /`
   - `curl -sI https://<slug>.ngaturi.com/pricing` → 308 ke `ngaturi.com/pricing`
   - Buka di HP: font tema, musik, RSVP, dan buku tamu berjalan.

**Rollback**: set `INVITATION_SUBDOMAINS_ENABLED=false` lalu restart. Link
kembali ke path dan subdomain jatuh ke perilaku biasa. Data add-on tetap
tersimpan.

## Uji lokal

```
BETTER_AUTH_URL=http://localhost:3030
INVITATION_SUBDOMAINS_ENABLED=true
```

Jalankan server dengan bind `0.0.0.0` seperti container production:

```
npx next dev -H 0.0.0.0 -p 3030
```

Tanpa `-H 0.0.0.0`, alamat bind server sama dengan `BETTER_AUTH_URL`, sehingga
Next mengubah redirect ke `http://localhost:3030/...` menjadi relatif dan
redirect dari subdomain akan berputar di subdomain itu sendiri. Di production
hal ini tidak terjadi karena alamat bind (`0.0.0.0:8080`) berbeda dari
`https://ngaturi.com`.

Buka `http://<slug>.localhost:3030/`. Browser modern meresolusikan
`*.localhost` ke 127.0.0.1 tanpa mengubah file hosts. Dengan curl:
`curl -H "Host: <slug>.localhost:3030" http://127.0.0.1:3030/`.
