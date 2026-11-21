# OP workflow, UHID and dashboard — 21 November 2026

Branch: `feature/vrsi-op-workflow`. Hospital: VRSI.

## How a patient moves through the hospital

1. **Reception** registers the patient (or finds them by UHID, name or mobile) and checks them in to a doctor at **OPD Queue → Create New**. The patient gets that doctor's next token number. Reception can enter the chief complaint and vitals (BP, pulse, temperature, SpO2, respiratory rate, weight, height, blood sugar) in the same form.
2. **Doctor** opens the doctor portal. The home page is today's token list with each patient's complaint and vitals. **Call next** or **Start** opens the consultation.
3. On the **consultation screen** the doctor sees visit details, allergies, the vitals from reception (editable) and earlier prescriptions (**Repeat medicines** copies an old prescription). The doctor writes complaints, findings and diagnosis, then adds medicines by typing a few letters and tapping the match. Dose, timing (1-0-1, 1-1-1, SOS…), food timing and days are one tap each; quantity fills in automatically and can be changed.
4. **Save & print** saves the whole prescription in one step and prints it on the VRSI letterhead. The patient is marked *seen* and the pharmacy's pending-dispense list shows the medicines. **Seen, no prescription** closes a consultation without medicines.
5. Reception bills and checks the patient out as before.
6. If the patient is **admitted**, the same UHID is used. The inpatient bill (Inpatient Billing → Print interim/final bill) lists only that admission's charges — room, services, professional fees and ward medicines — never the OP consultation or OP pharmacy items.

## UHID

New patients get an all-digit UHID: two-digit year, two-digit month, then a running number that restarts each month. The first patient in November 2026 is `26110001`, the second `26110002`. After 9,999 registrations in one month the number simply grows to five digits. Patients registered before this change keep their old number (for example `MRD-26-0001`); both kinds can be searched. Renumbering old patients was not done because printed cards and files may already carry the old number — say if you want it.

## Medicines

A starter catalog of 335 commonly used medicines is installed (tablets, capsules, syrups, injections, IV fluids, inhalers, drops, ointments and more), listed by generic name and strength. Pharmacy can add brands or new items as usual. Existing medicines are never changed.

## Dashboard

The home page follows the careloop layout with hospital data: patient, OP, in-patient, prescription and collection totals; a 7-day OP chart; today's appointments; each doctor's waiting and seen counts; recent activity; today's OP status; top doctors this month; and quick actions. Each section shows only what the signed-in user is allowed to see.

## Hospital name

"VRSI" is set as the hospital name if no hospital profile existed. It appears on the login page, the header of both portals, the browser tab and every new printout. Change the name, address, phone, registration number and logo under **Hospital Profile**; prints pick it up immediately.

## Database changes

Two migrations, both additive (nothing existing is changed or removed), both tested to roll back and re-apply:

- `1797300000000-OpConsultationWorkflow`: vitals and complaint columns on `patient_visits`, a consultation-completed time, new table `op_prescriptions`, link column `prescriptions.op_prescription_id`, and a VRSI hospital profile only when none exists.
- `1797310000000-EssentialMedicineCatalog`: inserts the medicine catalog; skips any code already present. Rolling back removes only catalog medicines never used.

Take a database backup before running migrations on the live server.

## Tests

- Integration suite: all existing checks plus a new `op-workflow` check covering UHID format and sequence, vitals validation, the doctor queue and its permissions, one-step prescription save (nothing saved when a medicine is duplicated, unknown or the patient is allergic to any ingredient), print count, cancel, letterhead, dashboard sections by permission, and the inpatient bill holding only that admission's charges.
- API sweep: 617 routes, 2,252 requests, 0 server errors.
- UI sweep: admin and doctor portals (see the QA report).
- `src/qa/doctor-flow.ts` drives a real prescription in the browser and screenshots each step.

## Not done

- WhatsApp patient messaging from careloop needs a paid WhatsApp Business (Twilio) account and number from the hospital.
- Patient ratings of doctors (a careloop marketplace feature) were not brought over; a single hospital does not need them.
- Old-format patient numbers are not renumbered (see UHID above).
