# VRSI user manual — source

`../VRSI-Medora-User-Manual.pdf` is built from these files.

- `build.py` + `manual.css` — the manual's text and layout (A4). Run `python build.py` here to produce `manual.html`.
- `shots/` — screenshots of a demonstration hospital with made-up patients (never real patient data).
- `scripts/demo-data.ts` — fills a throwaway `medora_demo` database with that demonstration data.
- `scripts/screenshots.ts` — captures the screenshots from the running portals (copy into `backend/src/qa/` to run; it uses `cdp.ts`).
- `scripts/print-pdf.ts` — prints `manual.html` to PDF with page numbers (same: run from `backend/src/qa/`).

When a screen changes, re-take its screenshot, adjust the text in `build.py`, and rebuild.
