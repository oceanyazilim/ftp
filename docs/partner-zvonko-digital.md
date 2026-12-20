# Zvonko Digital — partner profile and open questions

Ocean Delivery delivers to Zvonko Digital only (Excel metadata + SFTP, or DDEX ERN 4.3.2 + SFTP — see
[ddex-ern4.md](ddex-ern4.md); the open questions below concern the Excel method). Zvonko distributes
to its stores (55 platforms captured from the partner account on 2026-12-05, see
`packages/metadata/src/data/zvonko-stores.json`).

## Fixed profile rules (seeded as PARTNER_CONFIRMED)

| Rule | Value |
|---|---|
| Delivery method | Excel + SFTP |
| Audio | WAV (header + container verified, extension ignored) |
| Artwork | JPG, exactly 1400 × 1400 px (separate copy only after user confirmation, never cropped) |
| Copyright share | 100 % → Excel numeric `1` with `0%` format |
| Instrumental | no lyricist |
| Default genre | Electronic (partner genre list enforced) |
| Worldwide | `WW` (never assumed) |
| Catalog number | max. 10 characters (counted as characters, not bytes) |
| Producer vs composer | separate roles; producers never written as composers |
| Excel template | `zvonko-excel-v1` — 17 columns, `Sheet1` + empty `Лист1`, frozen header, autofilter, text UPC/ISRC, `yyyy\-mm\-dd` dates |

## Rules awaiting partner confirmation

Each rule is versioned (`partner_rule_versions`, immutable). Status: `UNCONFIRMED`,
`TEST_ONLY`, `PARTNER_CONFIRMED`, `NOT_APPLICABLE`.

| Key | Blocks production when unconfirmed | Desktop test example (imported as TEST_ONLY) |
|---|---|---|
| PARTNER_RELEASE_FOLDER_RULE | yes | `{upc}` |
| PARTNER_ASSET_NAMING_RULE | yes | `track_{nnn}.wav;image.jpg` |
| PARTNER_EXCEL_FILENAME_RULE | yes | `{upc}.xlsx` |
| PARTNER_EXCEL_SUBMISSION_METHOD | yes | `sftp` |
| PARTNER_EXCEL_REMOTE_PATH_RULE | yes (if SFTP) | `{release_folder}` |
| PARTNER_MEDIA_REFERENCE_FORMAT | yes | `ftp://{host}{root}/{folder}/{file}` |
| PARTNER_IMPORT_TRIGGER | no (informational) | `automatic` |
| PARTNER_COMPLETION_MARKER_SPEC | only with marker trigger | not applicable |
| PARTNER_STAGING_POLICY | no | `none` |
| PARTNER_REDELIVERY_POLICY | same-UPC redelivery blocked | — (left unconfirmed on purpose) |
| PARTNER_ACKNOWLEDGEMENT_METHOD | no | `manual` |
| PARTNER_HOST_KEY_FINGERPRINT | sending requires a verified host key per connection | — |
| PARTNER_PRODUCER_MAPPING | no | not applicable |
| PARTNER_STORE_RESTRICTION_METHOD | only for releases with store restrictions | — (new; the template has no store column) |

## TEST vs PRODUCTION

A connection is flagged **Production** or **Test**. Deliveries through a Test connection run
in TEST mode and may use `TEST_ONLY` rule values; production deliveries require
`PARTNER_CONFIRMED` (or `NOT_APPLICABLE`). Test values are never promoted automatically.
Pointing a Test connection at the real partner server is possible but is an explicit,
audited administrator decision.

## Information still needed from the partner

1. **SFTP port** (never assumed to be 22).
2. **Host key SHA-256 fingerprint**, delivered through an independent channel.
3. Confirmation of every rule in the table above (folder, naming, Excel name/location,
   media link format, import trigger, staging, redelivery, acknowledgement channel).
4. How **store exclusions** must be communicated (Excel has no store column).
5. Accepted WAV encodings (sample rate / bit depth are *not* invented; non-PCM/float only warns).
6. The **original Excel template file** (`excel_example_en`) for byte-level comparison —
   place it in `templates/zvonko-digital/` (see `templates/README.md`). The current
   contract was derived from it by the desktop implementation and is verified by tests.
