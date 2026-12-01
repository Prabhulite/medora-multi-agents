import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AppConfig, ScenarioInput, Workflow, WorkflowStep } from '../types';
import { Badge, navigate } from '../components/ui';

const EXAMPLE_DESCRIPTION =
  'A 45-year-old male patient arrives at the hospital with fever and headache. He has no appointment. The receptionist must register the patient as a walk-in. The patient should wait for the general physician. The doctor must review the patient, record simulated consultation notes, and request a laboratory test according to this scenario. The nurse must record simulated vital signs. The laboratory technician must process the simulated test and update the results. The doctor should review the results. The pharmacy agent should process the simulated prescription. The billing agent should generate the invoice. Finally, the patient should complete the workflow and leave the hospital.';

const EMPTY: ScenarioInput = {
  title: '', test_case_id: '', patient_name: '', age: 30, gender: 'male', existing_patient_id: '', patient_type: 'OPD',
  arrival_type: 'Walk-in', symptoms: '', description: '', severity: 'Moderate', department: 'General Medicine', appointment_status: 'None',
  expected_workflow: '', special_instructions: '', expected_outcomes: '', error_policy: 'continue', fault_injection: [],
};

const EXAMPLE: ScenarioInput = {
  ...EMPTY, title: 'Walk-in fever with lab test', test_case_id: 'TC-OPD-001', patient_name: 'Ravi Synthetic', age: 45, gender: 'male',
  symptoms: 'Fever and headache for 2 days', description: EXAMPLE_DESCRIPTION,
  expected_outcomes: 'Patient registered with UHID; visit created; vitals saved; CBC ordered, resulted and verified; prescription saved; medicines dispensed; invoice generated.',
};

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={`block ${className}`}><span className="label">{label}</span>{children}</label>;
}

export function ScenarioEditor({ id, config }: { id: string | null; config: AppConfig }) {
  const [input, setInput] = useState<ScenarioInput>(EMPTY);
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [savedId, setSavedId] = useState<string | null>(id);
  const [mode, setMode] = useState<'auto' | 'rules' | 'claude'>('auto');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [addType, setAddType] = useState('');
  const [version, setVersion] = useState(0); // remounts step cards when the step list is replaced

  useEffect(() => {
    if (!id) return;
    api.scenario(id).then((s) => { setInput({ ...EMPTY, ...s.input }); setWorkflow(s.workflow); }).catch((e) => setMsg({ kind: 'err', text: String(e) }));
  }, [id]);

  const set = <K extends keyof ScenarioInput>(k: K, v: ScenarioInput[K]) => { setInput((p) => ({ ...p, [k]: v })); setDirty(true); };
  const staffName = (aid: string) => (aid === '@patient' ? `Patient (${input.patient_name || 'patient'})` : `${config.roles[aid.slice(1)]?.label ?? aid} (assigned on arrival)`);

  const interpret = async () => {
    setBusy('Interpreting scenario…'); setMsg(null);
    try {
      const wf = await api.interpret(input, mode);
      setWorkflow(wf); setProblems([]); setDirty(true); setVersion((v) => v + 1);
    } catch (e) { setMsg({ kind: 'err', text: `Interpretation failed: ${(e as Error).message}` }); }
    setBusy(null);
  };

  const updateSteps = async (steps: WorkflowStep[]) => {
    const renumbered = steps.map((s, i) => ({ ...s, id: `S${String(i + 1).padStart(2, '0')}` }));
    const wf = { ...(workflow ?? { interpreter: 'manual', notes: [] }), steps: renumbered };
    setWorkflow(wf); setDirty(true); setVersion((v) => v + 1);
    try { const v = await api.validate(wf); setWorkflow(v.workflow); setProblems(v.problems); } catch { /* keep local */ }
  };
  const patchStep = (i: number, patch: Partial<WorkflowStep>) => {
    if (!workflow) return;
    const steps = workflow.steps.map((s, j) => (j === i ? { ...s, ...patch } : s));
    setWorkflow({ ...workflow, steps }); setDirty(true);
  };
  const move = (i: number, d: number) => {
    if (!workflow) return;
    const steps = [...workflow.steps];
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    updateSteps(steps);
  };
  const addStep = async () => {
    if (!addType) return;
    const step = await api.newStep(input, addType);
    updateSteps([...(workflow?.steps ?? []), step]);
    setAddType('');
  };

  const save = async (): Promise<string | null> => {
    if (!input.title.trim() || !input.patient_name.trim()) { setMsg({ kind: 'err', text: 'Scenario title and patient name are required.' }); return null; }
    setBusy('Saving…');
    try {
      const s = savedId ? await api.updateScenario(savedId, input, workflow) : await api.createScenario(input, workflow);
      setSavedId(s.id); setWorkflow(s.workflow); setDirty(false);
      if (!savedId) history.replaceState(null, '', `#/scenario/${s.id}`);
      setMsg({ kind: 'ok', text: 'Scenario saved to the library.' });
      setBusy(null);
      return s.id;
    } catch (e) { setMsg({ kind: 'err', text: (e as Error).message }); setBusy(null); return null; }
  };

  const startTest = async () => {
    if (!workflow?.steps.length) { setMsg({ kind: 'err', text: 'Interpret the scenario and review the workflow preview first.' }); return; }
    const sid = await save();
    if (!sid) return;
    try { await api.startRun(sid); navigate('#/'); }
    catch (e) { setMsg({ kind: 'err', text: `Cannot start: ${(e as Error).message}` }); }
  };

  const faultOptions = workflow?.steps.map((s) => s.type) ?? [];

  return (
    <div className="h-full grid grid-cols-[minmax(380px,460px)_1fr] gap-3 p-3 min-h-0">
      {/* ---------------- scenario form */}
      <section className="card overflow-auto p-3 space-y-3">
        <div className="flex items-center gap-2">
          <h1 className="font-semibold">{savedId ? 'Edit scenario' : 'New test scenario'}</h1>
          {!savedId && <button className="ml-auto text-xs text-blue-600 underline" onClick={() => { setInput(EXAMPLE); setDirty(true); }}>Load example</button>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Scenario title *" className="col-span-2"><input className="input" value={input.title} onChange={(e) => set('title', e.target.value)} /></Field>
          <Field label="Test case ID"><input className="input mono" value={input.test_case_id} onChange={(e) => set('test_case_id', e.target.value)} placeholder="TC-OPD-001" /></Field>
          <Field label="Severity (simulation)">
            <select className="input" value={input.severity} onChange={(e) => set('severity', e.target.value as ScenarioInput['severity'])}>
              {['Low', 'Moderate', 'High', 'Critical'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Patient name * (synthetic)" className="col-span-2"><input className="input" value={input.patient_name} onChange={(e) => set('patient_name', e.target.value)} /></Field>
          <Field label="Age"><input type="number" className="input" value={input.age} min={0} max={150} onChange={(e) => set('age', Number(e.target.value))} /></Field>
          <Field label="Gender">
            <select className="input" value={input.gender} onChange={(e) => set('gender', e.target.value as ScenarioInput['gender'])}>
              {['male', 'female', 'transgender', 'other'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Existing synthetic patient ID / UHID" className="col-span-2">
            <input className="input mono" value={input.existing_patient_id} onChange={(e) => set('existing_patient_id', e.target.value)} placeholder="leave empty to register a new patient" /></Field>
          <Field label="Patient type">
            <select className="input" value={input.patient_type} onChange={(e) => set('patient_type', e.target.value as ScenarioInput['patient_type'])}>
              {['OPD', 'IPD', 'Emergency'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Arrival type">
            <select className="input" value={input.arrival_type} onChange={(e) => set('arrival_type', e.target.value as ScenarioInput['arrival_type'])}>
              {['Walk-in', 'Scheduled appointment', 'Emergency simulation', 'Referral'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Department"><input className="input" value={input.department} onChange={(e) => set('department', e.target.value)} /></Field>
          <Field label="Appointment status">
            <select className="input" value={input.appointment_status} onChange={(e) => set('appointment_status', e.target.value as ScenarioInput['appointment_status'])}>
              {['None', 'Booked', 'Checked-in'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Symptoms" className="col-span-2"><input className="input" value={input.symptoms} onChange={(e) => set('symptoms', e.target.value)} /></Field>
          <Field label="Scenario description (natural language)" className="col-span-2">
            <textarea className="input h-40" value={input.description} onChange={(e) => set('description', e.target.value)}
              placeholder="Describe how the patient moves through the hospital and what each staff member must do…" /></Field>
          <Field label="Expected workflow (optional)" className="col-span-2"><textarea className="input h-14" value={input.expected_workflow} onChange={(e) => set('expected_workflow', e.target.value)} /></Field>
          <Field label="Special test instructions" className="col-span-2"><textarea className="input h-14" value={input.special_instructions} onChange={(e) => set('special_instructions', e.target.value)} /></Field>
          <Field label="Expected outcomes" className="col-span-2"><textarea className="input h-14" value={input.expected_outcomes} onChange={(e) => set('expected_outcomes', e.target.value)} /></Field>
          <Field label="On step failure">
            <select className="input" value={input.error_policy} onChange={(e) => set('error_policy', e.target.value as ScenarioInput['error_policy'])}>
              <option value="continue">Continue (block dependents)</option><option value="stop">Stop the workflow</option><option value="retry">Retry 3× then continue</option>
            </select></Field>
          {config.hms_mode === 'mock' && (
            <Field label="Inject HMS fault (mock only)">
              <select className="input" value="" onChange={(e) => e.target.value && set('fault_injection', [...new Set([...input.fault_injection, e.target.value])])}>
                <option value="">+ add step type…</option>{faultOptions.map((t) => <option key={t}>{t}</option>)}</select>
              <div className="flex flex-wrap gap-1 mt-1">{input.fault_injection.map((f) => (
                <button key={f} className="text-[11px] bg-red-50 text-red-700 border border-red-200 rounded px-1" onClick={() => set('fault_injection', input.fault_injection.filter((x) => x !== f))}>{f} ✕</button>))}</div>
            </Field>
          )}
        </div>
      </section>

      {/* ---------------- workflow preview */}
      <section className="card flex flex-col min-h-0">
        <header className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-200">
          <h2 className="font-semibold text-sm">Workflow preview</h2>
          {workflow && <span className="text-xs text-slate-500">{workflow.steps.length} steps · interpreter: {workflow.interpreter}</span>}
          <div className="ml-auto flex items-center gap-2">
            <select className="input !w-auto" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} title="Interpreter">
              <option value="auto">Auto ({config.claude_available ? `Claude ${config.claude_model}` : 'rules — no API key'})</option>
              <option value="rules">Rule-based</option>
              <option value="claude" disabled={!config.claude_available}>Claude</option>
            </select>
            <button className="btn" disabled={!!busy} onClick={interpret}>{workflow ? '↻ Re-interpret' : '✨ Interpret scenario'}</button>
            <button className="btn" disabled={!!busy} onClick={save}>Save{dirty ? ' *' : ''}</button>
            <button className="btn btn-primary" disabled={!!busy || !workflow?.steps.length || !!config.target_problem || problems.length > 0} onClick={startTest}>▶ START TEST</button>
          </div>
        </header>
        {busy && <div className="px-3 py-1 text-xs bg-blue-50 text-blue-700">{busy}</div>}
        {msg && <div className={`px-3 py-1 text-xs ${msg.kind === 'ok' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`}>{msg.text}</div>}
        {problems.length > 0 && <div className="px-3 py-1 text-xs bg-red-50 text-red-800">{problems.join(' · ')}</div>}
        <div className="flex-1 overflow-auto p-3">
          {!workflow ? (
            <div className="text-sm text-slate-500 p-6 text-center">Fill in the scenario, then click <b>Interpret scenario</b> to generate the workflow. You can review and edit every step before the test starts.</div>
          ) : (
            <div className="max-w-4xl mx-auto">
              {workflow.notes.length > 0 && (
                <ul className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 mb-3 list-disc pl-5">{workflow.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              )}
              {workflow.steps.map((s, i) => (
                <div key={`${version}-${s.id}-${s.type}`}>
                  <StepCard step={s} index={i} total={workflow.steps.length} config={config} staffName={staffName}
                    onPatch={(p) => patchStep(i, p)} onMove={(d) => move(i, d)} onRemove={() => updateSteps(workflow.steps.filter((_, j) => j !== i))}
                    faulted={input.fault_injection.includes(s.type)} />
                  {i < workflow.steps.length - 1 && <div className="text-center text-slate-400 leading-4">↓</div>}
                </div>
              ))}
              <div className="flex gap-2 mt-3">
                <select className="input" value={addType} onChange={(e) => setAddType(e.target.value)}>
                  <option value="">Add a step from the catalog…</option>
                  {Object.entries(config.catalog).map(([k, v]) => <option key={k} value={k}>{k} — {v.title}</option>)}
                </select>
                <button className="btn" disabled={!addType} onClick={addStep}>+ Add</button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function StepCard({ step, index, total, config, staffName, onPatch, onMove, onRemove, faulted }: {
  step: WorkflowStep; index: number; total: number; config: AppConfig; staffName: (id: string) => string;
  onPatch: (p: Partial<WorkflowStep>) => void; onMove: (d: number) => void; onRemove: () => void; faulted: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [paramText, setParamText] = useState(() => JSON.stringify(step.params, null, 2));
  const [paramErr, setParamErr] = useState<string | null>(null);
  const eligible = step.agent_id === '@patient' ? ['@patient']
    : Object.entries(config.roles).filter(([, r]) => r.permissions.includes(step.type)).map(([role]) => `@${role}`);

  return (
    <div className={`border rounded-lg bg-white ${faulted ? 'border-red-300' : 'border-slate-200'}`}>
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="mono text-xs text-slate-400 w-8">{step.id}</span>
        <input className="font-medium text-sm flex-1 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-500 outline-none"
          value={step.title} onChange={(e) => onPatch({ title: e.target.value })} />
        <span className="text-[10px] mono bg-slate-100 rounded px-1">{step.type}</span>
        {faulted && <Badge status="FAIL" className="!text-[10px]" />}
        <select className="text-xs border border-slate-200 rounded px-1 py-0.5 max-w-48" value={step.agent_id} onChange={(e) => onPatch({ agent_id: e.target.value })}>
          {eligible.map((a) => <option key={a} value={a}>{staffName(a)}</option>)}
        </select>
        <button className="text-xs px-1 text-slate-500 disabled:opacity-30" disabled={index === 0} onClick={() => onMove(-1)}>▲</button>
        <button className="text-xs px-1 text-slate-500 disabled:opacity-30" disabled={index === total - 1} onClick={() => onMove(1)}>▼</button>
        <button className="text-xs px-1 text-slate-500" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Details'}</button>
        <button className="text-xs px-1 text-red-600" onClick={onRemove}>✕</button>
      </div>
      <div className="px-3 pb-2 text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
        <span>📍 {step.location === '@patient' ? 'goes to the patient' : step.location}{step.patient_location ? ` · patient → ${step.patient_location}` : ''}</span>
        {step.depends_on.length > 0 && <span>⛓ depends on {step.depends_on.join(', ')}</span>}
        <span className="mono text-slate-500">{step.operations.join(' · ') || 'movement only'}</span>
      </div>
      {open && (
        <div className="border-t border-slate-100 px-3 py-2 grid grid-cols-2 gap-3 text-xs">
          <div>
            <div className="label">Expected result</div><div>{step.expected}</div>
            <div className="label mt-2">Validation checks</div>
            <ul className="list-disc pl-4">{step.validations.map((v) => <li key={v}>{v}</li>)}</ul>
            <div className="label mt-2">Completion criteria</div><div>{step.completion}</div>
          </div>
          <div>
            <div className="label">Simulation data (predefined — editable JSON)</div>
            <textarea className="input mono !text-[11px] h-44" value={paramText} onChange={(e) => {
              setParamText(e.target.value);
              try { onPatch({ params: JSON.parse(e.target.value) }); setParamErr(null); } catch (err) { setParamErr((err as Error).message); }
            }} />
            {paramErr && <div className="text-red-600">Invalid JSON: {paramErr}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
