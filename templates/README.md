# Partner templates

`zvonko-digital/` — place the partner's original Excel template (`excel_example_en.xlsx`) here.
It is not committed by default. The generator does not read this file at runtime; the template
contract is encoded in `packages/excel/src/zvonko-template.ts` (`zvonko-excel-v1`) and verified by
`tests/unit/excel.test.ts`. When the partner issues a new template, add a new contract version
instead of editing v1, and confirm `PROFILE_EXCEL_TEMPLATE` in Settings → Partner rules.
