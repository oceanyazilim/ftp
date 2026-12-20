# DDEX ERN 4.3.2 delivery (НЦА / Zvonko Digital)

Source: the partner manual "Инструкция по загрузке треков в НЦА: DDEX ERN 4" and its sample package
(received 2026-12-11). The manual's recipient DPID is the one Zvonko Digital uses.

## Switching it on
Settings → Partner rules:
1. `PROFILE_DELIVERY_METHOD` = `ddex-ern432+sftp` (`excel+sftp` switches back).
2. `PARTNER_DDEX_SENDER_DPID` = your own DDEX Party ID (`PADPIDA…`, no dashes). Production is blocked without it.
   The sample's `PADPIDA0000000001` is a placeholder; do not use it for real deliveries.
3. Optional: `PARTNER_DDEX_SENDER_NAME`.

The remote root of the SFTP connection must be the intake folder agreed with the partner.
Database migrations: `20261212000000_ddex_ern4`, `20261212000100_vocalist_role`.

## Package
```
{remote root}/{UPC}_{UTC timestamp}/
    resources/track_001.wav …, cover.jpg, track_001.txt (lyrics)
    metadata.xml
    delivery.complete        ← empty, always uploaded last
```
The folder is unique per delivery, because processed files stay on the server.
A successful import creates a **draft** in the partner account, not a store release.

## Result
*Check import result* on the delivery page reads (never changes) `metadata.xml.done`, `.error` and `.error.log`:
`.done` → Accepted, `.error` → Rejected with the log as note. The same UPC can be sent again only after Rejected.

## Checks
Generated XML is re-read and compared with the release and the package files before a package becomes PREPARED.
The official XSD is checked in the unit tests (`tests/unit/ddex-ern432.test.ts`), not at run time.
Partner limits enforced: WAV ≥ 4 s, mono/stereo, square JPEG 1400–6000 px, ≥ 72 dpi when declared.

## Release wizard and option lists
`apps/web/features/publish/`: type → track/album information → release settings → more options → review.
Options follow the partner account (captured 2026-12-12): 65 metadata languages, the genre tree
(`genre-tree.json`, names from the manual), seven person roles (performer, feat., composer, lyricist, producer,
remixer, vocalist) and four territory modes. With DDEX, UPC and ISRC may stay empty (the partner assigns them);
the Excel method still requires both. "All except" is written as `ExcludedTerritoryCode`.
The genre "Armenian" exists in the account but not in the manual's list, so it is not offered.

## Not supported
TTML (synchronised lyrics), FLAC upload, immersive audio, several releases in one delivery, pre-order dates,
per-release store selection, timed release, publishing/ISWC data, automatic polling of results.
