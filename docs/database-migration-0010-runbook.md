# Runbook migrasi 0010 (PostgreSQL Tencent atau Neon)

Migrasi `0010_invitation_subdomain_addon` menambah nilai enum
`purchase_kind.invitation_subdomain` dan kolom nullable
`invitations.subdomain_activated_at`. Tidak ada data yang diubah atau dihapus,
dan `accounts.issuer` tetap dipertahankan.

**Urutan wajib: backup → inspect → apply → verifikasi → deploy aplikasi.**
Aplikasi yang memuat 0010 membaca kolom baru di hampir semua query undangan.
Bila di-deploy lebih dulu, `/api/ready` mengembalikan 503 dan controller deploy
memulihkan versi sebelumnya.

Jalankan hanya dengan persetujuan eksplisit pemilik production. Menyiapkan
runbook ini **bukan** bukti bahwa production sudah dimigrasikan.

## 1. Prasyarat

- Bundle dibangun dari commit **yang sama** dengan image yang akan di-deploy, dan
  commit itu memuat operator versi ini. Operator lama hanya menerima host
  `.neon.tech`, dan melaporkan `FAIL` **setelah** 0010 ter-commit.
- Role database adalah pemilik tabel dan tipe enum (`ALTER TABLE`/`ALTER TYPE`).
- PostgreSQL 12 atau lebih baru; koneksi langsung, bukan lewat pooler.
- Sertifikat publik database ada di `/etc/ngaturi/tls/db-server.crt`
  (lihat [database-tls.md](database-tls.md)).

File env khusus migrasi, root `0600`, tidak masuk Git:

```env
# /etc/ngaturi/migration-<tag>.env
DATABASE_URL=postgresql://<USER>:<PASSWORD>@db.ngaturi.com:5432/<DATABASE>
DATABASE_TLS_SERVERNAME=localhost.localdomain
NODE_EXTRA_CA_CERTS=/run/ngaturi/tls/db-server.crt
```

Untuk Neon cukup `DATABASE_URL` dengan **direct endpoint**. Dua variabel lain
tidak diisi. Karakter khusus pada password harus di-*percent-encode*. Parameter
query di URL (`sslmode`, dan lain-lain) diabaikan: TLS selalu diverifikasi.

## 2. Backup dan uji restore

`verify-full` tetap aktif: `PGHOST` adalah nama di sertifikat, `PGHOSTADDR`
adalah alamat server. Versi `pg_dump` harus sama atau lebih baru dari server.

```bash
export PGHOST=localhost.localdomain PGHOSTADDR=$(getent hosts db.ngaturi.com | awk '{print $1; exit}')
export PGSSLMODE=verify-full PGSSLROOTCERT=/etc/ngaturi/tls/db-server.crt
export PGUSER=<USER> PGDATABASE=<DATABASE>     # password lewat ~/.pgpass (0600)
umask 077
pg_dump -Fc -f "ngaturi-pre-0010-$(date -u +%Y%m%dT%H%M%SZ).dump"
```

Pulihkan ke PostgreSQL **terpisah yang sekali pakai**, lalu bandingkan jumlah
baris `users`, `invitations`, `payments`, dan `drizzle.__drizzle_migrations`:

```bash
pg_restore --exit-on-error --no-owner --no-privileges -d <DB_UJI> <FILE>.dump
```

Backup yang belum pernah berhasil dipulihkan tidak dihitung sebagai backup. Di
Neon, buat juga branch/snapshot.

## 3. Hitung fingerprint secara mandiri

Fingerprint harus dihitung dari target **yang dimaksud**, bukan disalin dari
output operator:

```bash
printf '%s' 'db.ngaturi.com/<DATABASE>' | sha256sum
```

Rumusnya `sha256(host + "/" + database)`. Port hanya ikut bila bukan 5432
(`host:port/database`), sehingga fingerprint Neon lama tetap berlaku.

## 4. Inspect (tidak menulis)

Bangun bundle seperti di
[panduan migrasi lanjutan](database-incremental-migration.md#4-build-bundle-dan-cek-isi-sql), lalu:

```bash
sudo env NGATURI_IMAGE="$IMAGE" RUNTIME_ENV_FILE="$MIG_ENV" \
  docker compose -f "$BUNDLE/compose.migrate.yml" -p ngaturi-migration run --rm migrate
```

Lanjut hanya bila `tls` = `verified`, `targetFingerprint` sama dengan hasil
langkah 3, `applied` = 10, dan `pending` = 1. Bila `applied` = 11 dan
`schema` = `verified`, 0010 sudah terpasang; langsung ke langkah 6.

## 5. Apply (menulis; butuh persetujuan)

```bash
sudo env NGATURI_IMAGE="$IMAGE" RUNTIME_ENV_FILE="$MIG_ENV" \
  MIGRATION_TARGET_SHA256="<FINGERPRINT_LANGKAH_3>" \
  docker compose -f "$BUNDLE/compose.migrate.yml" -p ngaturi-migration run --rm migrate --apply
```

SQL, journal, dan verifikasi skema berjalan dalam **satu transaksi**. Berhasil
bila baris terakhir `{"result":"PASS","journal":11,...,"schema":"verified"}`.
`ALTER TABLE` mengunci `invitations` sebentar; bila tidak mendapat kunci dalam
10 detik, operator gagal alih-alih menahan traffic.

## 6. Verifikasi lalu deploy

1. Ulangi langkah 4: `pending` = 0 dan `schema` = `verified`.
2. Periksa versi lama yang masih berjalan: login, buka undangan, dashboard.
3. Deploy sesuai [production-deployment.md](production-deployment.md), dengan
   `INVITATION_SUBDOMAINS_ENABLED=false`.
4. `/api/ready` harus 200. Kalau 503, log `[ready] database schema is behind
   this build` menyebutkan objek yang belum ada.

## 7. Bila gagal

| `phase` / pesan | Arti | Tindakan |
| --- | --- | --- |
| `configuration` | URL, flag, atau fingerprint salah; belum ada koneksi | Perbaiki env, jangan ubah kode |
| `connect`, `DEPTH_ZERO_SELF_SIGNED_CERT` | CA tidak terbaca | Periksa `NODE_EXTRA_CA_CERTS` dan mount TLS |
| `connect`, `ERR_TLS_CERT_ALTNAME_INVALID` | Nama sertifikat tidak cocok | Periksa `DATABASE_TLS_SERVERNAME` |
| `inspect`, history/ordering differs, ahead | Journal bukan dari bundle ini | **STOP**; jangan mengedit journal |
| `55P03` | Operator lain berjalan atau tabel sedang terkunci | Tunggu, lalu ulangi dari inspect |
| `42501` | Role bukan pemilik objek | Gunakan role pemilik |
| `apply`, `... differ from committed schema` | Skema nyata berbeda dari repo; sudah di-rollback | Selidiki nama objek yang disebut |
| `commit` atau koneksi putus saat apply | Hasil commit tidak pasti | Jalankan inspect untuk melihat keadaan sebenarnya |

Kegagalan pada fase `apply` tidak meninggalkan perubahan. Pastikan dengan inspect.

## 8. Rollback

- **Aplikasi:** `sudo ./rollback.sh` ke v1.2.2 aman dengan skema 0010 tetap
  terpasang. Kolom dan nilai enum baru tidak dipakai v1.2.2.
- **Pengecualian:** bila add-on subdomain sudah pernah dijual (ada baris
  `payments.kind = 'invitation_subdomain'`), v1.2.2 tidak mengenal pembelian itu.
  Matikan flag, tetap di versi baru, dan tinjau dulu.
- **Database:** jangan menghapus kolom atau nilai enum. Restore dari backup hanya
  untuk kerusakan data, dengan traffic dihentikan, karena perubahan setelah titik
  backup akan hilang.
