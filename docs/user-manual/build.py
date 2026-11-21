# Builds manual.html (A4, print-ready) for the VRSI / Medora user manual.
import html, os

H = html.escape
fig_no = [0]
parts = []

def add(s): parts.append(s)

def chapter(num, title, lead, color='#0b6b4f'):
    add(f'''<section class="chapter" id="ch{num}"><div class="ch-band" style="--c:{color}"><div class="ch-num">{num:02d}</div><div><div class="ch-kicker">Chapter {num}</div><h1>{H(title)}</h1></div></div><p class="lead">{lead}</p>''')

def end(): add('</section>')

def h2(t, anchor=None): add(f'<h2{f" id={chr(34)}{anchor}{chr(34)}" if anchor else ""}>{H(t)}</h2>')

def p(t): add(f'<p>{t}</p>')

def steps(items):
    add('<ol class="steps">' + ''.join(f'<li><span class="n">{i+1}</span><div>{t}</div></li>' for i, t in enumerate(items)) + '</ol>')

def bullets(items):
    add('<ul class="bul">' + ''.join(f'<li>{t}</li>' for t in items) + '</ul>')

def tip(t, kind='tip'):
    label = {'tip': 'Tip', 'warn': 'Important', 'info': 'Good to know'}[kind]
    add(f'<div class="callout {kind}"><b>{label}</b><span>{t}</span></div>')

def fig(name, caption, marks=(), small=False):
    fig_no[0] += 1
    pins = ''.join(f'<span class="pin" style="left:{x}%;top:{y}%">{i+1}</span>' for i, (x, y, _) in enumerate(marks))
    legend = ''
    if marks:
        legend = '<ol class="legend">' + ''.join(f'<li><span class="pin s">{i+1}</span><span>{t}</span></li>' for i, (_, _, t) in enumerate(marks)) + '</ol>'
    add(f'''<figure class="shot{' small' if small else ''}"><div class="frame"><div class="bar"><i></i><i></i><i></i></div><div class="img"><img src="shots/{name}.jpg">{pins}</div></div><figcaption><b>Figure {fig_no[0]}.</b> {caption}</figcaption>{legend}</figure>''')

def table(head, rows, cls=''):
    add(f'<table class="t {cls}"><thead><tr>' + ''.join(f'<th>{h}</th>' for h in head) + '</tr></thead><tbody>' + ''.join('<tr>' + ''.join(f'<td>{c}</td>' for c in r) + '</tr>' for r in rows) + '</tbody></table>')

def svg(s, caption):
    fig_no[0] += 1
    add(f'<figure class="diagram">{s}<figcaption><b>Figure {fig_no[0]}.</b> {caption}</figcaption></figure>')

def brk(): add('<div class="pb"></div>')

# ---------- diagrams ----------
def box(x, y, w, h, title, sub='', fill='#ffffff', stroke='#0b6b4f', tc='#12352a'):
    s = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{fill}" stroke="{stroke}" stroke-width="1.6"/>'
    if sub:
        s += f'<text x="{x+w/2}" y="{y+h/2-4}" text-anchor="middle" font-size="14" font-weight="700" fill="{tc}">{H(title)}</text>'
        s += f'<text x="{x+w/2}" y="{y+h/2+14}" text-anchor="middle" font-size="11.5" fill="#4a5d56">{H(sub)}</text>'
    else:
        s += f'<text x="{x+w/2}" y="{y+h/2+5}" text-anchor="middle" font-size="14" font-weight="700" fill="{tc}">{H(title)}</text>'
    return s

def arrow(d, color='#7a8f88', label='', lx=0, ly=0):
    s = f'<path d="{d}" fill="none" stroke="{color}" stroke-width="2" marker-end="url(#ah)"/>'
    if label: s += f'<text x="{lx}" y="{ly}" font-size="11.5" fill="#4a5d56" text-anchor="middle">{H(label)}</text>'
    return s

DEFS = '<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#7a8f88"/></marker></defs>'

def journey():
    s = f'<svg viewBox="0 0 760 520" class="dg">{DEFS}'
    s += '<text x="20" y="28" font-size="17" font-weight="700" fill="#12352a">One patient, one UHID, from the front desk to the final bill</text>'
    # lane labels
    s += '<rect x="14" y="48" width="732" height="236" rx="12" fill="#f2f8f5"/><text x="28" y="70" font-size="12" font-weight="700" fill="#0b6b4f" letter-spacing="1">OUT-PATIENT (OP)</text>'
    s += '<rect x="14" y="300" width="732" height="200" rx="12" fill="#f3f6fc"/><text x="28" y="322" font-size="12" font-weight="700" fill="#1f5fbf" letter-spacing="1">IN-PATIENT (IP) — WHEN ADMITTED</text>'
    s += box(30, 88, 150, 64, 'Reception', 'register · UHID')
    s += box(215, 88, 150, 64, 'Check-in', 'token + vitals')
    s += box(400, 88, 150, 64, 'Doctor queue', 'waiting list')
    s += box(585, 88, 150, 64, 'Consultation', 'diagnosis + Rx', fill='#e6f4ee', stroke='#0b6b4f')
    s += box(585, 196, 150, 64, 'Print Rx', 'letterhead copy')
    s += box(400, 196, 150, 64, 'Pharmacy · Lab', 'dispense · tests')
    s += box(215, 196, 150, 64, 'OP bill', 'pay at cashier')
    s += box(30, 196, 150, 64, 'Check-out', 'visit closed')
    s += arrow('M180 120H213') + arrow('M365 120H398') + arrow('M550 120H583') + arrow('M660 152V194')
    s += arrow('M585 228H552') + arrow('M400 228H367') + arrow('M215 228H182')
    # IP
    s += box(585, 340, 150, 64, 'Admission', 'same UHID · bed', fill='#e8f0fd', stroke='#1f5fbf', tc='#12305f')
    s += box(400, 340, 150, 64, 'Ward care', 'nursing · meds')
    s += box(215, 340, 150, 64, 'IP charges', 'room · services')
    s += box(30, 340, 150, 64, 'Discharge', 'summary', )
    s += box(30, 424, 150, 56, 'IP final bill', '', fill='#e8f0fd', stroke='#1f5fbf', tc='#12305f')
    s += arrow('M690 152 C 760 200, 760 300, 690 338', color='#1f5fbf', label='doctor admits', lx=725, ly=250)
    s += arrow('M585 372H552') + arrow('M400 372H367') + arrow('M215 372H182') + arrow('M105 404V422')
    s += '<text x="215" y="460" font-size="12" fill="#4a5d56">Only that admission\'s charges are billed here —</text><text x="215" y="476" font-size="12" fill="#4a5d56">the OP visit, OP pharmacy and OP bill never appear on it.</text>'
    return s + '</svg>'

def uhid():
    s = '<svg viewBox="0 0 760 210" class="dg">'
    s += '<text x="20" y="28" font-size="17" font-weight="700" fill="#12352a">Reading a UHID: 2611 0001</text>'
    parts_ = [('26', 'Year', '2026', '#0b6b4f'), ('11', 'Month', 'November', '#1f5fbf'), ('0001', 'Running number', '1st patient that month', '#b45309')]
    x = 120
    for digits, label, meaning, c in parts_:
        w = 90 if len(digits) == 2 else 170
        s += f'<rect x="{x}" y="52" width="{w}" height="70" rx="10" fill="#fff" stroke="{c}" stroke-width="2.5"/><text x="{x+w/2}" y="100" text-anchor="middle" font-size="38" font-weight="700" fill="{c}" font-family="Consolas, monospace">{digits}</text>'
        s += f'<text x="{x+w/2}" y="148" text-anchor="middle" font-size="14" font-weight="700" fill="#12352a">{label}</text><text x="{x+w/2}" y="168" text-anchor="middle" font-size="12" fill="#4a5d56">{meaning}</text>'
        x += w + 18
    s += '<text x="20" y="198" font-size="12" fill="#4a5d56">The next patient is 26110002. In December the count starts again: 26120001. Past 9,999 in a month it simply grows to 5 digits.</text>'
    return s + '</svg>'

def dose():
    s = '<svg viewBox="0 0 760 250" class="dg">'
    s += '<text x="20" y="28" font-size="17" font-weight="700" fill="#12352a">How to read 1-0-1 (Morning – Afternoon – Night)</text>'
    slots = [('Morning', '#f59e0b', 'sun'), ('Afternoon', '#ea580c', 'sun'), ('Night', '#1e3a8a', 'moon')]
    for i, (name, c, ic) in enumerate(slots):
        cx = 170 + i * 150
        if ic == 'sun':
            s += f'<circle cx="{cx}" cy="72" r="15" fill="{c}"/>' + ''.join(f'<line x1="{cx}" y1="72" x2="{cx + 24 * __import__("math").cos(a)}" y2="{72 + 24 * __import__("math").sin(a)}" stroke="{c}" stroke-width="3" stroke-linecap="round" opacity=".7"/>' for a in [k * 0.785 for k in range(8)])
            s += f'<circle cx="{cx}" cy="72" r="15" fill="{c}"/>'
        else:
            s += f'<circle cx="{cx}" cy="72" r="17" fill="{c}"/><circle cx="{cx+8}" cy="66" r="15" fill="#fff"/>'
        s += f'<text x="{cx}" y="114" text-anchor="middle" font-size="13" font-weight="700" fill="#12352a">{name}</text>'
    rows = [('1-0-1', [1, 0, 1], 'Twice a day: morning and night'), ('1-1-1', [1, 1, 1], 'Three times a day'), ('0-0-1', [0, 0, 1], 'Once, at night')]
    for r, (code, on, words) in enumerate(rows):
        y = 140 + r * 34
        s += f'<text x="40" y="{y+18}" font-size="17" font-weight="700" fill="#0b6b4f" font-family="Consolas, monospace">{code}</text>'
        for i, v in enumerate(on):
            cx = 170 + i * 150
            s += f'<rect x="{cx-22}" y="{y}" width="44" height="26" rx="13" fill="{"#0b6b4f" if v else "#fff"}" stroke="#0b6b4f" stroke-width="1.5"/><text x="{cx}" y="{y+18}" text-anchor="middle" font-size="14" font-weight="700" fill="{"#fff" if v else "#0b6b4f"}">{v}</text>'
        s += f'<text x="560" y="{y+18}" font-size="13" fill="#12352a">{words}</text>'
    return s + '</svg>'

def consult_flow():
    s = f'<svg viewBox="0 0 760 170" class="dg">{DEFS}'
    s += '<text x="20" y="28" font-size="17" font-weight="700" fill="#12352a">The doctor\'s loop: five taps per patient</text>'
    xs = [20, 170, 320, 470, 620]
    labels = [('Call next', 'token opens'), ('Check', 'vitals · allergies'), ('Write', 'diagnosis + pad'), ('Save & print', 'one step'), ('Next patient', 'loop again')]
    for i, (x, (t, sub)) in enumerate(zip(xs, labels)):
        s += box(x, 52, 122, 62, t, sub, fill='#e6f4ee' if i == 3 else '#fff')
        if i < 4: s += arrow(f'M{x+122} 83H{x+148}')
    s += arrow('M681 116 C 681 160, 81 160, 81 118')
    s += '<text x="380" y="160" text-anchor="middle" font-size="12" fill="#4a5d56">The queue refreshes by itself every 15 seconds</text>'
    return s + '</svg>'

def bills():
    s = f'<svg viewBox="0 0 760 230" class="dg">{DEFS}'
    s += '<text x="20" y="28" font-size="17" font-weight="700" fill="#12352a">Which bill does a charge go on?</text>'
    s += '<rect x="20" y="48" width="350" height="168" rx="12" fill="#f2f8f5" stroke="#0b6b4f"/><text x="195" y="76" text-anchor="middle" font-size="15" font-weight="700" fill="#0b6b4f">OP bill  (Hospital Cashier)</text>'
    for i, t in enumerate(['Consultation fee', 'OP pharmacy sale', 'OP lab and scans', 'Procedures done in OP']):
        s += f'<text x="44" y="{108+i*26}" font-size="13" fill="#12352a">•  {t}</text>'
    s += '<rect x="390" y="48" width="350" height="168" rx="12" fill="#f3f6fc" stroke="#1f5fbf"/><text x="565" y="76" text-anchor="middle" font-size="15" font-weight="700" fill="#1f5fbf">IP bill  (Inpatient Billing)</text>'
    for i, t in enumerate(['Room / bed charges per day', 'Ward services and nursing', 'Doctor visit fees', 'Ward medicines issued', 'Less advances paid']):
        s += f'<text x="414" y="{108+i*24}" font-size="13" fill="#12352a">•  {t}</text>'
    return s + '</svg>'

def lab_flow():
    s = f'<svg viewBox="0 0 760 150" class="dg">{DEFS}'
    xs = [20, 170, 320, 470, 620]
    labels = [('Order', 'doctor / desk'), ('Sample', 'collect & label'), ('Result', 'enter values'), ('Release', 'verify'), ('Print', 'report copy')]
    for i, (x, (t, sub)) in enumerate(zip(xs, labels)):
        s += box(x, 20, 122, 62, t, sub, fill='#e6f4ee' if i == 3 else '#fff')
        if i < 4: s += arrow(f'M{x+122} 51H{x+148}')
    s += arrow('M531 84 C 531 130, 600 130, 640 118', label='correction = addendum, approved by 2nd person', lx=430, ly=138)
    return s + '</svg>'

def module_map():
    groups = [
        ('Front office', '#0b6b4f', ['Patients & UHID', 'Appointments', 'OP check-in', 'Queue tokens', 'Channelling', 'Memberships', 'Certificates']),
        ('Doctors', '#0e7490', ['Patient queue', 'Consultation', 'Prescription pad', 'Patient chart']),
        ('Wards & clinical', '#1f5fbf', ['Inpatient & beds', 'Nursing station', 'Emergency', 'Theatre', 'Laboratory', 'Radiology', 'Vaccination', 'Blood bank', 'Ambulance', 'Optician']),
        ('Pharmacy & stores', '#7c3aed', ['Pharmacy', 'Suppliers & POs', 'General stores', 'Ward requests']),
        ('Billing & finance', '#b45309', ['OP billing', 'Inpatient billing', 'Cash & petty cash', 'Credit companies', 'Referral partners', 'Supplier payments', 'Doctor payments', 'Expenses']),
        ('HR & admin', '#475569', ['HR & attendance', 'Payroll', 'Reports', 'Users & roles', 'Hospital profile', 'Audit logs']),
    ]
    s = '<svg viewBox="0 0 760 360" class="dg"><text x="20" y="28" font-size="17" font-weight="700" fill="#12352a">Everything in Medora, by department</text>'
    for i, (g, c, items) in enumerate(groups):
        x = 20 + (i % 3) * 247; y = 46 + (i // 3) * 158
        s += f'<rect x="{x}" y="{y}" width="233" height="146" rx="12" fill="#fff" stroke="{c}" stroke-width="1.6"/><rect x="{x}" y="{y}" width="233" height="30" rx="12" fill="{c}"/><rect x="{x}" y="{y+16}" width="233" height="14" fill="{c}"/><text x="{x+14}" y="{y+20}" font-size="13.5" font-weight="700" fill="#fff">{g}</text>'
        for j, it in enumerate(items):
            col, row = j % 2, j // 2
            s += f'<text x="{x+14+col*112}" y="{y+52+row*20}" font-size="11.5" fill="#12352a">• {it}</text>'
    return s + '</svg>'

# ---------- content ----------
add('''<section class="cover"><div class="cover-top"><div class="brand">VRSI</div><div class="brand-sub">Hospital Information System</div></div>
<div class="cover-mid"><div class="kicker">User Manual</div><h1 class="cover-title">Medora at VRSI</h1><p class="cover-sub">Step-by-step guide for reception, doctors, nurses, pharmacy, laboratory, billing, HR and administrators</p>
<div class="cover-chips"><span>Front office</span><span>Doctors</span><span>Wards</span><span>Pharmacy</span><span>Billing</span><span>HR</span><span>Admin</span></div></div>
<div class="cover-shot"><img src="shots/50-doctor-queue.jpg"></div>
<div class="cover-foot"><span>Edition 1 · November 2026</span><span>For internal use by VRSI staff</span></div></section>''')

toc = [(1, 'Getting started'), (2, 'The patient journey'), (3, 'Front office and reception'), (4, 'Doctors'), (5, 'Wards and clinical services'), (6, 'Pharmacy and stores'), (7, 'Billing and finance'), (8, 'HR and payroll'), (9, 'Dashboard, reports and audit'), (10, 'Administration'), (11, 'Quick reference and help')]
add('<section class="toc"><h1>Contents</h1><ol>' + ''.join(f'<li><a href="#ch{n}"><span class="tn">{n:02d}</span>{t}</a></li>' for n, t in toc) + '</ol>')
add('<div class="how"><h3>How to use this manual</h3><p>Read Chapters 1 and 2 first — they explain the screen and how a patient moves through the hospital. Then go to the chapter for your job. Numbered circles on a screenshot match the numbered list under it.</p></div>')
svg(module_map(), 'The six areas of Medora. You only see the menus your job needs.')
add('</section>')

# 1 Getting started
chapter(1, 'Getting started', 'Medora runs in a web browser (Chrome or Edge) on a PC, laptop or tablet. Everyone has their own username and password.')
h2('Two portals')
table(['Portal', 'Who uses it', 'What it is for'], [
    ['<b>Staff portal</b>', 'Reception, nurses, pharmacy, lab, billing, accounts, HR, managers, administrators', 'Every department\'s work'],
    ['<b>Doctor portal</b> (address ends in <code>/doctor</code>)', 'Doctors', 'Today\'s patient queue, consultation, prescriptions, patient chart, certificates'],
])
h2('Signing in')
fig('01-login', 'The sign-in page shows the hospital name.', small=True)
steps(['Open the Medora address given by your IT team.', 'Type your <b>Username</b> and <b>Password</b>, then click <b>Sign in</b>.', 'If asked, change your temporary password to one only you know.', 'When you finish, click your initials (top right) → <b>Logout</b>. Always sign out on shared computers.'])
h2('The main screen')
fig('02-dashboard', 'The home dashboard after signing in.', [(8, 9.3, '<b>Search menu</b> — type any screen\'s name to jump to it.'), (8, 40, '<b>Sidebar</b> — Clinical work at the top, Management (billing, stores, HR, settings) below.'), (75, 3.5, '<b>Patient search</b> — UHID, name or mobile opens the full patient record.'), (90, 3.5, '<b>Chat and notifications</b> — the red number shows unread notifications.'), (96.5, 3.5, '<b>Your account</b> — account security and Logout.'), (55, 25, '<b>Today at a glance</b> — click any card to open that list.')])
tip('You see only the menus your role allows. If a screen is missing, or you see "You do not have permission", ask the administrator to update your role (Chapter 10).', 'info')
h2('The UHID — one number for life')
svg(uhid(), 'Every patient gets one UHID at registration and keeps it for OP visits, admissions, lab, pharmacy and bills.')
tip('Patients registered before this numbering keep their older number (for example MRD-26-0001). Both kinds can be searched.', 'info')
h2('Printing')
p('Print buttons open the browser\'s print window showing only the document — prescription, bill, receipt or certificate — on the VRSI letterhead. Choose the printer and A4 paper there. The letterhead uses the name, address and logo saved in <b>Hospital Profile</b>.')
end()

# 2 Journey
chapter(2, 'The patient journey', 'This map shows who does what, in order. Each step is explained in the chapter for that department.', '#0e7490')
svg(journey(), 'How an out-patient moves through VRSI, and what happens when a doctor admits them.')
table(['Step', 'Who', 'Screen', 'Chapter'], [
    ['Register patient, get UHID', 'Reception', 'Patients → Register Patient', '3'],
    ['Check in to a doctor with vitals', 'Reception', 'OPD Queue → Create New', '3'],
    ['See patient, prescribe, print', 'Doctor', 'Doctor portal → My patients', '4'],
    ['Dispense medicines', 'Pharmacy', 'Pharmacy POS', '6'],
    ['Collect payment, check out', 'Cashier / Reception', 'Hospital Cashier, OPD Queue', '7, 3'],
    ['Admit, ward care, discharge', 'Doctor, nurses', 'Inpatient & Beds', '5'],
    ['Final inpatient bill', 'Billing', 'Inpatient Billing', '7'],
])
end()

# 3 Front office
chapter(3, 'Front office and reception', 'Reception registers patients, books appointments, checks patients in to a doctor with a token and their vitals, and checks them out after billing.')
h2('Register a new patient')
steps(['Search first by mobile or name — the patient may already be registered.', 'Go to <b>Patients → Register Patient</b> (or <b>Register new OP patient</b> on the check-in screen).', 'Fill <b>A. Patient Basic Information</b>: name, gender, date of birth or approximate age. Fields with * are required.', 'Add <b>B. Contact</b> (mobile), and if available <b>C. Identification</b> (Aadhaar, ABHA), <b>D. Emergency contact</b>, <b>E. Additional information</b> and a photo.', 'Click <b>Save</b>. The UHID is created and shown — note it on the patient\'s card.'])
fig('04-register-patient', 'Patient registration form.')
tip('Registered someone twice? <b>Patients → Merge patient records</b> moves visits, bills and records onto one UHID.')
fig('03-patients', 'The patient list. Click a UHID to open the patient\'s full record.')
h2('Check a patient in to a doctor')
fig('07-checkin-form', 'OPD Queue → Create New: check-in with complaint and vitals.', [(28, 30, 'Find the patient by <b>UHID, name or mobile</b>.'), (47, 40.5, 'Choose the <b>Consultant</b> (doctor). Pick the appointment if they booked one.'), (57, 60, 'Type the <b>chief complaint</b> in the patient\'s words.'), (40, 69.5, 'Enter what you measured: BP (both values), pulse, temperature °F, SpO2, weight… BMI is worked out. Leave blank what was not measured.'), (51, 95, '<b>Check in</b> — or <b>Check in and open bill</b> to take the fee now.')])
p('The patient gets that doctor\'s next <b>token number</b> and appears at once on the doctor\'s screen with the complaint and vitals. A patient can have only one open OP visit a day.')
tip('Tick <b>MLC</b> for medico-legal cases.', 'warn')
h2('Check-in list and check-out')
fig('08-checkin-list', 'OPD Queue: today\'s visits with token, doctor, status and bill.')
bullets(['<b>Start consultation</b> — for a doctor working from the staff portal.', '<b>Quick bill / Print bill</b> — open the visit\'s bill.', '<b>Check Out</b> — when the patient leaves. Closes the visit.', '<b>Doctor queue</b> (top right) — every doctor\'s live queue.'])
h2('Appointments')
steps(['<b>Appointments → Book Appointment</b>.', 'Select the patient, then date, department and doctor.', 'Pick a free slot and save. Use the row actions to reschedule or cancel.', 'When the patient arrives, check them in and choose the appointment so it is marked checked in.'])
fig('06-appointments', 'Appointments in list view; switch to Calendar for the day plan.')
h2('Queue tokens and display board')
steps(['One-time setup (<b>Setup</b> tab): create a service point (pharmacy, cashier, lab…) with a token prefix, and add a counter for each window.', '<b>Issue Token</b> for a patient and print the slip.', 'At the counter: call next → <b>Start serving</b> → <b>Complete</b>. Or <b>Recall</b>, <b>Requeue</b>, skip, transfer or cancel.', '<b>Open display board</b> on the waiting-area TV.'])
fig('10-queue-console', 'Queue Console.', small=True)
h2('Channelling — visiting consultants')
steps(['<b>Schedule session</b>: doctor, date, time, slots and fees. Open it for booking; close it when full.', '<b>New Booking</b> puts a patient in a session; give the booking slip.', 'On the day, mark each booking <b>Arrived</b>, <b>Consulted</b> or <b>Absent</b>.', 'Print the booking list for the doctor and the daily summary. Fees are paid out in Doctor Payments (Chapter 7).'])
fig('29-channelling', 'Channelling sessions.', small=True)
h2('Memberships and discounts')
steps(['<b>Schemes</b>: set the fee, validity and discount rules (for example 10% on lab).', '<b>Enrol patient</b>, add family members or bulk upload; print the membership card.', '<b>Renew</b> or cancel when needed. Discounts apply on bills automatically.'])
h2('Medical certificates')
steps(['<b>Issue Certificate</b>: patient, template (fitness, sick leave…), doctor, dates and diagnosis. Check the live preview.', 'Issue and <b>Print</b> on the letterhead.', '<b>Issued Certificates</b> lists all; a wrong one is revoked with a reason. Templates are set up by administrators.'])
fig('31-medical-certificates', 'Medical certificates.', small=True)
end()

# 4 Doctors
chapter(4, 'Doctors', 'Doctors work in the doctor portal. The day\'s patients come in token order with reception\'s vitals; the prescription is written with taps and printed in one step. It works on a tablet.', '#0e7490')
svg(consult_flow(), 'The doctor\'s loop.')
h2('Your patient queue')
fig('50-doctor-queue', 'Doctor portal home: today\'s queue.', [(62, 9, 'Your counts for today: waiting, with doctor, seen, total.'), (94, 14.5, '<b>Call next</b> opens the next waiting token.'), (50, 29, 'Each patient: token, name, UHID, age/sex, complaint and vitals from reception.'), (96, 29, '<b>Start</b> / <b>Continue</b> / <b>View</b> / <b>Print Rx</b>.'), (35.5, 14.5, '<b>To see</b> or <b>All</b>; pick a date to look back.')])
tip('Managers and staff without a doctor profile open the same queue from <b>OPD Queue → Doctor queue</b> and choose a doctor.', 'info')
h2('The consultation screen')
fig('51-consult-open', 'Opening a patient marks them "With Doctor".', [(13, 23, 'Visit details and a link to the full patient record.'), (31, 35, 'Allergy status — red when allergies are recorded.'), (25, 55, 'Vitals from reception — correct or add, then Save vitals.'), (60, 37, 'Complaints (copied from reception), examination, diagnosis.')])
h2('Writing the prescription')
fig('52-consult-pad', 'The prescription pad — every choice is one tap.', [(72, 3, 'Type a few letters (“para 650”, “pantop”) and tap the medicine.'), (66, 16.5, '<b>Dose</b>: ½, 1, 2 — or type “5 ml”, “2 puffs”. Route on the right.'), (63, 22, '<b>When</b>: 1-0-1, 1-1-1, 1-0-0, 0-0-1, SOS, Stat, Weekly.'), (63, 33.5, '<b>Food</b>: after, before, with food, empty stomach, bedtime.'), (63, 39, '<b>Days</b>: tap or type.'), (86, 39, '<b>Qty</b> is worked out (dose × times a day × days). Change it if needed.'), (52.5, 97, '<b>Save &amp; print</b>, <b>Save only</b>, or <b>Seen, no prescription</b>.')])
svg(dose(), 'The “When” pattern printed on every prescription.')
steps(['Type the <b>diagnosis</b> (required) and examination findings.', 'Add medicines with the pad. Tap <b>Repeat medicines</b> on an earlier prescription to copy it, then check the doses.', 'Tap investigations (CBC, RBS, X-ray…), advice, and the <b>Review after</b> date.', 'Click <b>Save &amp; print</b>. The patient becomes <b>Seen</b> and the pharmacy sees the medicines to dispense.'])
tip('Medora refuses to save if the diagnosis is missing, a medicine is listed twice, or the patient is allergic to a medicine or any ingredient of a combination. Nothing is half-saved — fix the message and save again.', 'warn')
fig('54-rx-print', 'The printed OP prescription on the VRSI letterhead.')
h2('Correcting a mistake')
p('After saving, <b>Cancel it</b> (with a reason) withdraws a prescription written by mistake — as long as the pharmacy has not dispensed from it. Then write a new one. A cancelled prescription prints marked CANCELLED.')
fig('55-doctor-queue-after', 'At the end of the day: seen patients with Print Rx.', small=True)
end()

# 5 Wards & clinical
chapter(5, 'Wards and clinical services', 'These screens are under Clinical in the sidebar. Each starts by finding the patient by UHID or name.', '#1f5fbf')
h2('Inpatient and beds')
steps(['<b>New admission</b>: patient (same UHID), bed, admitting doctor and reason. The bed becomes occupied.', '<b>Bed Board</b> shows every ward and bed.', 'Row actions for each admitted patient: <b>Observations</b>, <b>Medications</b> (record each dose given), <b>Intake/output</b>, <b>Care plans</b>, <b>Handoffs</b> (next shift must acknowledge), <b>Transfers</b>.', '<b>Discharge</b>: summary, diagnosis, medicines, follow-up. The bed is freed and the final bill can be made (Chapter 7).'])
fig('11-inpatient', 'Inpatient & Beds: occupancy, care plans due and handoffs.')
fig('43-nursing', 'Nursing Station: admitted patients with every ward action.')
h2('Laboratory')
svg(lab_flow(), 'Laboratory workflow. Radiology follows the same steps.')
steps(['<b>Order a test</b> for a patient.', 'Collect the sample, enter the <b>result</b>, then <b>Release</b> the report and <b>Print report</b>.', 'A released report is corrected with <b>Add a correction</b> (an addendum approved by a second person). The original stays on record.', 'Critical results: <b>Record communication</b> — who was told and when.', '<b>Manage tests</b>: add tests with ranges and prices; revise, retire or reactivate.'])
fig('16-laboratory', 'Laboratory (LIS).', small=True)
h2('Radiology')
p('<b>Order imaging</b> → schedule on a scanner or room → <b>Mark performed</b> → write the report and impression → finalise → <b>Print report</b>. <b>Manage resources</b> adds scanners and rooms.')
h2('Emergency, theatre, blood bank, ambulance')
table(['Screen', 'Main steps'], [
    ['<b>Emergency (ER)</b>', '<b>New triage</b> with vitals and category → mark <b>in care</b> → <b>Disposition</b> (discharged, admitted, referred).'],
    ['<b>Operation Theatre</b>', '<b>Schedule surgery</b>: procedure, surgeon, room, start and end → track the case until completed.'],
    ['<b>Blood Bank</b>', '<b>Receive unit</b> → <b>Release</b> after testing → <b>Issue</b> to a patient, or <b>Discard</b> with a reason. <b>History</b> per unit.'],
    ['<b>Ambulance</b>', 'Set up <b>Vehicles</b> and <b>Drivers</b> → <b>Dispatch ambulance</b> → update the trip until completed.'],
])
fig('19-emergency', 'Emergency triage board.', small=True)
h2('Vaccination')
steps(['<b>Vaccine catalog</b>: enter a <b>Code</b> and <b>Name</b>, click <b>Add vaccine</b> (check spelling — vaccines can\'t be edited).', '<b>Record immunization</b>: patient, vaccine, dose number, date; optional next due date, lot number, remarks → <b>Save dose</b>.', '<b>Immunization list and report</b> shows doses between two dates.'])
fig('18-vaccination', 'Vaccination.', small=True)
h2('Optician')
p('<b>Examinations</b> records the eye test and spectacle prescription. <b>Orders/Sales</b> sells frames and lenses from <b>Products &amp; Stock</b> and collects payment. <b>Repairs</b> tracks repair jobs; <b>Reports</b> shows sales.')
end()

# 6 Pharmacy
chapter(6, 'Pharmacy and stores', 'The pharmacy dispenses what doctors prescribe and keeps medicine stock. General stores handle non-medical supplies.', '#7c3aed')
h2('Dispensing prescriptions')
fig('15-pharmacy', 'Pharmacy POS: prescriptions waiting to be dispensed, and stock alerts.', [(50, 18.5, '<b>Prescriptions to dispense</b> — appears as soon as a doctor saves.'), (88, 7, '<b>Dispense stock</b>, <b>Receive stock</b>, history.'), (50, 40, 'Low-stock, quarantined and expired-batch counts.')])
steps(['Pick the patient\'s prescription in <b>Prescriptions to dispense</b>.', 'Choose the batch (earliest expiry first) and quantity; dispense.', 'Bill the patient at the cashier.'])
tip('Medora will not release expired or quarantined batches for dispensing.', 'warn')
h2('Medicine list')
p('About 335 common medicines are already loaded by generic name and strength — tablets, capsules, syrups, injections, IV fluids, inhalers, drops and creams. Add brands or new items in the pharmacy catalog. A medicine must be in the list before a doctor can prescribe it.')
h2('Suppliers and purchase orders')
steps(['<b>Suppliers</b>: add suppliers.', '<b>New purchase order</b>: items and quantities; send to the supplier.', '<b>Receive stock</b> against the order with batch number, expiry and prices.', 'Supplier invoices are settled in Supplier Payments (Chapter 7).'])
fig('24-suppliers', 'Suppliers and purchase orders.', small=True)
h2('General stores')
p('For consumables and department supplies. Tabs: <b>Items</b> (with reorder level), <b>Stock</b>, <b>GRN</b> (goods received), <b>Requests/Issues</b> (departments request, stores issue), <b>Transfers</b> between stores, <b>Adjustments</b> and <b>Reports</b>.')
fig('23-stores', 'General Stores.', small=True)
h2('Ward medicine requests')
p('Nurses request medicines for an admitted patient; the pharmacy issues them; the ward receives and can return unused medicine. Issued medicines are charged to that patient\'s inpatient bill automatically.')
end()

# 7 Billing
chapter(7, 'Billing and finance', 'OP and IP are billed separately so each bill stays clear.', '#b45309')
svg(bills(), 'OP bill versus IP bill.')
h2('OP billing (Hospital Cashier)')
fig('14-billing', 'Billing & Payments: invoices, collections and dues.', [(73, 9.5, '<b>Create invoice</b>, charge master, receivables, cashier report, closeouts.'), (40, 17, 'Today\'s billed, collected and outstanding.'), (73, 39, '<b>Print bill</b>, <b>View / refund</b>, insurance <b>Claim</b>.')])
steps(['<b>Create invoice</b> for the patient (or use <b>Check in and open bill</b> at check-in).', 'Add the items; apply discounts.', '<b>Record payment</b>: cash, card, UPI, bank transfer or insurance. Print the receipt.', 'At shift end, do the cashier <b>closeout</b> and deposit.'])
h2('Inpatient billing and the final bill')
fig('12-inpatient-billing', 'Inpatient Billing: running charges, advances and final bill.', [(55, 6, 'Choose the <b>admission</b> (BHT).'), (32, 11, '<b>Post room charges</b> adds the daily bed charge.'), (82, 12, '<b>Add charge</b>: services, doctor fees, others.'), (82, 30, '<b>Record advance</b> payments.'), (82, 46, '<b>Final bill</b>: discount and tax; finalise after discharge.')])
steps(['Post room charges and add service and doctor charges during the stay. Ward medicines come in automatically.', 'Record advances as the family pays.', '<b>Print interim bill</b> at any time.', 'After discharge, enter any discount and <b>Finalize bill</b>. Advances are applied; the balance or refund is shown.'])
fig('13-ip-bill-print', 'Printed inpatient bill: grouped by category, advances, balance or refund.')
h2('Other finance screens')
table(['Screen', 'What it is for'], [
    ['<b>Cash Management</b>', 'Cash drawers per counter, cash in/out, transfers between drawers, <b>petty cash</b> vouchers, approvals and reports.'],
    ['<b>Credit Companies</b>', 'Insurers and corporates: coverage, credit bills, settlements and statements.'],
    ['<b>Referral Partners</b>', 'Collecting centres and agencies: referrals, bills, deposits and commission statements.'],
    ['<b>Supplier Payments</b>', 'Supplier dues by age, payment vouchers, approval, settlement.'],
    ['<b>Doctor Payments</b>', 'Fees due to doctors (e.g. channelling), payouts and period reports.'],
    ['<b>Activities &amp; Expenses</b>', 'Record hospital expenses by category and see spending.'],
])
fig('25-cash-management', 'Cash Management.', small=True)
end()

# 8 HR
chapter(8, 'HR and payroll', 'Employee records, attendance, leave and the monthly payroll.', '#475569')
h2('Employees, attendance and leave')
steps(['<b>Employees</b>: add each employee (code, name, department, designation, join date, contact).', '<b>Attendance</b>: mark daily or import from the attendance machine (paste the rows, then <b>Import</b>).', '<b>Leave</b>: record leave requests and approve them. No-pay leave reduces salary.', '<b>Reports</b>: attendance and leave summaries.'])
fig('32-hr', 'HR: employees, attendance, leave and reports.', small=True)
h2('Payroll')
steps(['<b>Components</b>: salary parts such as basic, allowances and statutory deductions (EPF/ETF).', 'Assign components to each employee; record <b>Loans</b> to be deducted.', '<b>Payroll Runs</b>: run the month, check, then approve.', '<b>Payslips</b>: print or share each employee\'s payslip. <b>Reports</b> gives the salary summary.'])
tip('Once a month\'s payroll is approved, attendance and no-pay leave for that month are locked.', 'warn')
fig('33-payroll', 'Payroll.', small=True)
end()

# 9 Reports
chapter(9, 'Dashboard, reports and audit', 'See how the hospital is doing today and over time, and who did what.', '#0b6b4f')
h2('Dashboard')
p('The home page shows today\'s patients, OP visits, in-patients and free beds, prescriptions and collections; a 7-day OP chart; today\'s appointments; each doctor\'s waiting and seen counts; recent activity; OP status; top doctors this month; and quick-action buttons. Each person sees only the figures their role allows. It refreshes every minute.')
h2('Reports')
p('<b>Reports</b> has tabs for Patients (registrations by source), Appointments, Billing, Pharmacy, Doctor &amp; Pharmacy Activity and Operations. Choose the date range and click <b>Refresh</b>; print or export where offered.')
fig('34-reports', 'Reports.', small=True)
h2('Audit logs')
p('<b>Audit Logs</b> records every change: who, what, when and from where. Filter by user, method, status and date. Use it to answer “who changed this bill?”.')
fig('42-audit', 'Audit logs.', small=True)
end()

# 10 Admin
chapter(10, 'Administration', 'For the administrator: hospital details, staff accounts and what each role may do.', '#475569')
h2('Hospital profile')
p('Enter VRSI\'s full name, registration and GST numbers, contact number, email, address and <b>logo</b>. These print on every prescription, bill and certificate and show on the login page.')
fig('36-hospital-profile', 'Hospital Profile.', small=True)
h2('Users and roles')
steps(['<b>Users → Add User</b>: name, username, department, and one or more <b>roles</b> (Front Desk, Physician, Ward Nurse, Pharmacist, Cashier…). Give a temporary password.', 'To link a doctor\'s login to their doctor record: <b>Doctors</b> → the doctor → <b>Account</b>. Only linked doctors see their queue.', '<b>Roles</b>: each role is a set of permissions. Add a permission to a role to open a screen for everyone in it.', 'Deactivate users who leave — never share accounts.'])
fig('37-users', 'User Management.', small=True)
fig('38-roles', 'Role Management: permissions per role.', small=True)
h2('Masters')
p('<b>Departments</b>, <b>Specializations</b>, <b>Services</b> (with prices) and <b>Doctors</b> (qualification, registration number, fee, schedule) are set up once and used everywhere. <b>Menus</b> controls the sidebar. <b>Automation</b> sets reminders.')
h2('Your own account')
p('Everyone can change their password under their name → <b>Account security</b>. Changing it signs you out of other devices.')
end()

# 11 Quick reference
chapter(11, 'Quick reference and help', 'Keep this page at the front desk and nursing station.', '#0e7490')
h2('Who does what')
table(['Job', 'Main screens'], [
    ['Reception', 'Patients · Appointments · OPD Queue (check-in, check-out) · Queue Console · Channelling · Memberships'],
    ['Doctor', 'Doctor portal: My patients · Consultation · Prescriptions · Medical certificates'],
    ['Nurse', 'Nursing Station · Inpatient & Beds · Ward Medicine Requests · Vaccination'],
    ['Pharmacist', 'Pharmacy POS · Suppliers · Ward Medicine Requests'],
    ['Lab / radiology', 'Laboratory · Radiology'],
    ['Cashier / billing', 'Hospital Cashier · Inpatient Billing · Cash Management · Credit Companies'],
    ['Accounts', 'Supplier Payments · Doctor Payments · Expenses · Reports'],
    ['HR', 'HR · Payroll'],
    ['Administrator', 'Hospital Profile · Users · Roles · Doctors · Departments · Services · Audit Logs'],
])
h2('Common problems')
table(['What you see', 'What to do'], [
    ['A menu or page is missing, or “You do not have permission”', 'Ask the administrator to add the permission to your role.'],
    ['“Patient already checked in today”', 'The patient has an open visit. Continue from OPD Queue, or check out the old visit first.'],
    ['Doctor\'s queue is empty', 'Check the patient was checked in to that doctor. A doctor\'s login must be linked to their doctor record.'],
    ['“Recorded allergy to …” when saving a prescription', 'The patient is allergic to that medicine or an ingredient. Choose another medicine.'],
    ['Medicine not found on the pad', 'Ask pharmacy to add it to the catalog.'],
    ['“Please check: …” under a form', 'The message names the field to correct (for example SpO2 above 100).'],
    ['Signed out unexpectedly', 'Sign in again. Sessions end when your password is changed or after a long idle time.'],
    ['Print shows the wrong hospital name or no logo', 'Update Hospital Profile, then reprint.'],
])
tip('Never share your password. Everything you do is recorded under your name in the audit log.', 'warn')
add('<div class="end-note">VRSI · Medora Hospital Information System · User Manual, Edition 1, November 2026.<br>Screenshots show a demonstration hospital with made-up patients.</div>')
end()

CSS = open('manual.css', encoding='utf-8').read()
open('manual.html', 'w', encoding='utf-8').write(f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>VRSI — Medora User Manual</title><style>{CSS}</style></head><body>{"".join(parts)}</body></html>')
print('figures', fig_no[0])
