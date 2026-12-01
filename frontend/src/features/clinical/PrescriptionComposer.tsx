import { useEffect, useState, type FormEvent } from 'react'
import { Alert } from '../../components/ui/Alert'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { getErrorMessage } from '../../lib/api'
import { clinicalApi } from './clinical.api'
import { prescriptionsApi } from './prescriptions.api'
import { useAuth } from '../auth/AuthContext'
import { opConsultApi, type Medicine, type SafetyReview } from '../op-consult/opConsult.api'
import { RxPad, linesToItems, validateLines, type RxLine } from '../op-consult/RxPad'
import { MIN_SAFETY_REASON, RxSafety } from '../op-consult/RxSafety'
import './PrescriptionComposer.css'
import '../op-consult/OpConsult.css'

/**
 * Prescription from the patient chart. Medicines are added with the same pad the doctor uses in "My patients":
 * type to search, tap to add, then dose / when / food / days chips; quantity fills in by itself.
 */
export function PrescriptionComposer({ patientId, patientName, visitId, onSaved }: { patientId: number; patientName?: string; visitId?: number; onSaved: (ids: number[]) => void }) {
  const { user } = useAuth()
  const [medicines, setMedicines] = useState<Medicine[]>([])
  const [lines, setLines] = useState<RxLine[]>([])
  const [encounterId, setEncounterId] = useState<number | null>(null)
  const [diagnosis, setDiagnosis] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // Live prescribing-safety review; a serious alert needs the prescriber's reason (kept in the audit log).
  const [safety, setSafety] = useState<SafetyReview | null>(null)
  const [safetyReason, setSafetyReason] = useState('')

  useEffect(() => {
    let active = true
    setLoaded(false)
    Promise.all([opConsultApi.medicines(), clinicalApi.listByPatient(patientId)])
      .then(([medications, encounters]) => {
        if (!active) return
        setMedicines(medications)
        const matching = visitId ? encounters.filter((row) => row.visitId === visitId) : []
        setEncounterId(matching.length === 1 ? matching[0].id : null)
      })
      .catch((err) => { if (active) setError(getErrorMessage(err, 'Unable to load prescription options')) })
      .finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [patientId, visitId])

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    if (!diagnosis.trim()) { setError('Enter the diagnosis before saving.'); return }
    if (!lines.length) { setError('Add at least one medicine.'); return }
    const problem = validateLines(lines)
    if (problem) { setError(problem); return }
    if (safety?.overrideRequired && safetyReason.trim().length < MIN_SAFETY_REASON) { setError('There is a serious safety alert. Change the medicines, or write why you are going ahead.'); return }
    setBusy(true)
    const items = linesToItems(lines)
    let savedCount = 0
    const savedIds: number[] = []
    try {
      for (const [i, item] of items.entries()) {
        const instructions = [`Diagnosis: ${diagnosis.trim()}`, item.instructions ?? '', notes.trim() ? `Notes: ${notes.trim()}` : ''].filter(Boolean).join(' | ')
        const saved = await prescriptionsApi.create({ patientId, encounterId, medicationId: item.medicationId ?? null, medicineName: lines[i].medicine.brandName, dosage: item.dosage, frequency: item.frequency, durationDays: item.durationDays, quantityPrescribed: item.quantity, route: item.route, instructions, safetyOverrideReason: safetyReason.trim() || null })
        savedCount += 1
        savedIds.push(saved.id)
      }
      onSaved(savedIds)
      setLines([])
      setDiagnosis('')
      setNotes('')
      setSafetyReason('')
    } catch (err) {
      setLines((current) => current.slice(savedCount))
      if (savedIds.length) onSaved(savedIds)
      setError(`${savedCount} medicine(s) saved. ${getErrorMessage(err, 'Unable to save remaining medicines')}`)
    } finally { setBusy(false) }
  }

  return <form className="rx-composer rx-sheet" onSubmit={(event) => void save(event)}>
    <header className="rx-sheet__head"><div><h3>New Prescription</h3><p>Review allergies and clinical history before prescribing.</p></div><span>Medora · Doctor Workspace</span></header>
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className="rx-sheet__identity"><div><span>Patient</span><strong>{patientName || `Patient ${patientId}`}</strong></div><div><span>Prescribing doctor</span><strong>{user?.fullName || 'Signed-in doctor'}</strong></div></div>
    <Input label="Diagnosis *" required maxLength={300} value={diagnosis} onChange={(event) => setDiagnosis(event.target.value)} placeholder="What is the diagnosis?" />
    <section className="rx-sheet__medicines"><h4>Medicines</h4>
      {loaded ? <><RxPad medicines={medicines} lines={lines} onChange={setLines} disabled={busy} /><RxSafety patientId={patientId} lines={lines} reason={safetyReason} onReason={setSafetyReason} onReview={setSafety} disabled={busy} /></> : <p className="rx-pad__hint">Loading medicines…</p>}
    </section>
    <label className="ui-field"><span className="ui-field__label">Additional instructions (optional)</span><textarea className="ui-field__input" rows={3} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    <div className="rx-sheet__footer"><Button type="submit" loading={busy} disabled={!loaded || !lines.length}>Save Prescription</Button></div>
  </form>
}
