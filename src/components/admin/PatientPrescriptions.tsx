import { html } from "@/lib/html-escape";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import SendDocumentButton from "./SendDocumentButton";
import { Plus, Trash2, Printer, Pencil, Sparkles } from "lucide-react";
import { ToothSelect, TreatmentSelect, type MedicineCatalogOption, type TreatmentCatalogOption } from "./ClinicalSelectors";
import { PrescriptionMedicineSelect } from "./PrescriptionMedicineSelect";

type Drug = { name: string; dose: string; frequency: string; duration: string; notes?: string };

const PatientPrescriptions = ({ patientId, patientName, patientPhone }: { patientId: string; patientName: string; patientPhone: string }) => {
  const [rows, setRows] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<TreatmentCatalogOption[]>([]);
  const [medicines, setMedicines] = useState<MedicineCatalogOption[]>([]);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; template_type: string; treatment_name: string | null; drugs: unknown; instructions_en: string | null; instructions_ta: string | null; body_text: string | null }>>([]);
  const [open, setOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState<any>({ prescribed_date: new Date().toISOString().slice(0, 10), drugs: [] as Drug[] });

  const load = async () => {
    const [{ data, error }, { data: treatments }, { data: med }, { data: templateRows }] = await Promise.all([
      supabase.from("prescriptions").select("*").eq("patient_id", patientId).order("prescribed_date", { ascending: false }),
      supabase.from("treatment_catalog").select("id,name,category,default_price").eq("is_active", true).order("name"),
      supabase.from("medicine_catalog").select("*").eq("is_active", true).order("name"),
      supabase.from("clinical_templates").select("*").eq("is_active", true).in("template_type", ["prescription", "advice"]).order("name"),
    ]);
    if (error) { toast.error(error.message); return; }
    setRows(data ?? []);
    setCatalog((treatments as TreatmentCatalogOption[]) ?? []);
    setMedicines((med as MedicineCatalogOption[]) ?? []);
    setTemplates(templateRows ?? []);
  };
  useEffect(() => { load(); }, [patientId]);

  const openNew = () => {
    setEditing(null);
    setForm({ prescribed_date: new Date().toISOString().slice(0, 10), drugs: [], chief_complaint: "" });
    setOpen(true);
  };
  const openEdit = (r: any) => {
    setEditing(r);
    setForm({ ...r, drugs: Array.isArray(r.drugs) ? r.drugs : [] });
    setOpen(true);
  };

  const addDrug = () => setForm((f: any) => ({ ...f, drugs: [...(f.drugs ?? []), { name: "", dose: "", frequency: "", duration: "" }] }));
  const updateDrug = (i: number, k: keyof Drug, v: string) =>
    setForm((f: any) => ({ ...f, drugs: f.drugs.map((d: Drug, idx: number) => (idx === i ? { ...d, [k]: v } : d)) }));
  const removeDrug = (i: number) => setForm((f: any) => ({ ...f, drugs: f.drugs.filter((_: any, idx: number) => idx !== i) }));

  const aiDraft = async () => {
    if (!form.diagnosis && !form.chief_complaint) return toast.error("Enter a diagnosis or complaint first");
    setAiLoading(true);
    const { data, error } = await supabase.functions.invoke("clinical-copilot", {
      body: {
        task: "prescription",
        patient_id: patientId,
        diagnosis: form.diagnosis || undefined,
        chief_complaint: form.chief_complaint || undefined,
      },
    });
    setAiLoading(false);
    const err = (data as any)?.error ?? error?.message;
    if (err) return toast.error(typeof err === "string" ? err : "AI draft failed");
    const o = (data as any)?.output;
    if (!o) return toast.error("No draft returned");
    setForm((f: any) => ({
      ...f,
      diagnosis: f.diagnosis || o.diagnosis,
      drugs: [...(f.drugs ?? []), ...(o.drugs ?? [])],
      instructions_en: [o.instructions_en, o.red_flags].filter(Boolean).join("\n"),
      instructions_ta: o.instructions_ta ?? "",
    }));
    toast.success("Draft added — review before saving");
  };

  const save = async () => {
    const payload = {
      patient_id: patientId,
      prescribed_date: form.prescribed_date,
      diagnosis: form.diagnosis,
      treatment_name: form.treatment_name || null,
      tooth_number: form.tooth_number || null,
      drugs: form.drugs,
      notes: form.notes,
      doctor_name: form.doctor_name,
      instructions_en: form.instructions_en,
      instructions_ta: form.instructions_ta,
    };
    const { error } = editing
      ? await supabase.from("prescriptions").update(payload).eq("id", editing.id)
      : await supabase.from("prescriptions").insert(payload);
    if (error) return toast.error(error.message);
    toast.success("Prescription saved");
    setOpen(false);
    load();
  };

  const remove = async (r: any) => {
    if (!confirm("Delete prescription?")) return;
    await supabase.from("prescriptions").delete().eq("id", r.id);
    load();
  };

  const printRx = (r: any) => {
    const w = window.open("", "_blank");
    if (!w) return;
    const drugs = (r.drugs ?? []).map((d: Drug, i: number) =>
      html`<tr><td>${i + 1}</td><td>${d.name}</td><td>${d.dose}</td><td>${d.frequency}</td><td>${d.duration}</td></tr>`
    );
    w.document.write(String(html`
      <html><head><meta charset="utf-8"><title>Rx ${patientName}</title>
      <style>body{font-family:sans-serif;padding:24px;color:#111}h1{margin:0}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #ddd;padding:8px;text-align:left}.header{display:flex;justify-content:space-between;border-bottom:2px solid #0f766e;padding-bottom:8px;margin-bottom:16px}</style>
      </head><body>
      <div class="header"><div><h1>Tooth Haven Advanced Dental Care</h1><p>West Mambalam, Chennai · +91 89251 66149</p></div><div><strong>${r.doctor_name ?? "Dr. Karthik Srinivasan, BDS"}</strong></div></div>
      <p><strong>Patient:</strong> ${patientName} · <strong>Phone:</strong> ${patientPhone}</p>
      <p><strong>Date:</strong> ${r.prescribed_date} · <strong>Diagnosis:</strong> ${r.diagnosis ?? ""}${r.treatment_name ? html` · <strong>Treatment:</strong> ${r.treatment_name}` : ""}${r.tooth_number ? html` · <strong>Tooth:</strong> ${r.tooth_number}` : ""}</p>
      <table><thead><tr><th>#</th><th>Drug</th><th>Dose</th><th>Frequency</th><th>Duration</th></tr></thead><tbody>${drugs}</tbody></table>
      ${r.instructions_en ? html`<h3 style="margin-top:20px;margin-bottom:4px">Instructions</h3><p style="white-space:pre-wrap;margin:0">${r.instructions_en}</p>` : ""}
      ${r.instructions_ta ? html`<h3 style="margin-top:16px;margin-bottom:4px">அறிவுரைகள்</h3><p style="white-space:pre-wrap;margin:0">${r.instructions_ta}</p>` : ""}
      <p style="margin-top:24px">${r.notes ?? ""}</p>
      <p style="margin-top:64px;text-align:right">Signature</p>
      </body></html>`));
    w.document.close();
    w.print();
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-3">
        <h3 className="font-bold text-foreground">Prescriptions</h3>
        <Button onClick={openNew} size="sm"><Plus className="w-4 h-4 mr-1" />New Rx</Button>
      </div>

      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="bg-card rounded-lg border border-border p-3 flex items-center justify-between gap-3">
            <div className="text-sm min-w-0">
              <p className="font-medium text-foreground">{r.prescribed_date} · {r.diagnosis || "No diagnosis"}</p>
              {(r.treatment_name || r.tooth_number) && <p className="text-xs text-primary">{r.treatment_name || "General advice"}{r.tooth_number ? ` · Tooth ${r.tooth_number}` : ""}</p>}
              <p className="text-xs text-muted-foreground truncate">
                {Array.isArray(r.drugs) && r.drugs.length
                  ? r.drugs.map((d: Drug) => d.name).filter(Boolean).join(", ")
                  : "No drugs listed"}
              </p>
            </div>
            <div className="flex gap-1 shrink-0">
              <Button variant="ghost" size="icon" onClick={() => printRx(r)}><Printer className="w-4 h-4" /></Button>
              <SendDocumentButton kind="prescription" id={r.id} />
              <Button variant="ghost" size="icon" onClick={() => openEdit(r)}><Pencil className="w-4 h-4" /></Button>
              <Button variant="ghost" size="icon" onClick={() => remove(r)}><Trash2 className="w-4 h-4 text-destructive" /></Button>
            </div>
          </div>
        ))}
        {rows.length === 0 && <p className="text-muted-foreground text-sm py-4">No prescriptions yet for {patientName}.</p>}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "Edit" : "New"} Prescription — {patientName}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Date</Label><Input type="date" value={form.prescribed_date ?? ""} onChange={(e) => setForm({ ...form, prescribed_date: e.target.value })} /></div>
              <div><Label>Doctor</Label><Input value={form.doctor_name ?? ""} onChange={(e) => setForm({ ...form, doctor_name: e.target.value })} placeholder="Dr. Karthik Srinivasan, BDS" /></div>
            </div>
            <div><Label>Chief complaint</Label><Input value={form.chief_complaint ?? ""} onChange={(e) => setForm({ ...form, chief_complaint: e.target.value })} placeholder="e.g. Pain in lower right molar" /></div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><Label>Treatment / advice for</Label><TreatmentSelect catalog={catalog} value={form.treatment_name} onValueChange={(treatment_name) => setForm({ ...form, treatment_name })} /></div>
              <div><Label>Tooth</Label><ToothSelect value={form.tooth_number} onValueChange={(tooth_number) => setForm({ ...form, tooth_number })} /></div>
            </div>
            <div><Label>Diagnosis</Label><Input value={form.diagnosis ?? ""} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} /></div>
            <div><Label>Prescription / advice template</Label><select aria-label="Clinical template" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" defaultValue="" onChange={(e) => { const selected = templates.find(t => t.id === e.target.value); if (selected) setForm((f: any) => ({ ...f, treatment_name: selected.treatment_name || f.treatment_name, drugs: selected.template_type === "prescription" && Array.isArray(selected.drugs) ? selected.drugs : f.drugs, instructions_en: selected.instructions_en || selected.body_text || f.instructions_en, instructions_ta: selected.instructions_ta || f.instructions_ta })); }}><option value="">Select a template (optional)</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name} · {t.template_type}</option>)}</select></div>
            <div>
              <div className="flex justify-between items-center mb-2"><Label>Drugs</Label><Button size="sm" variant="outline" onClick={addDrug}><Plus className="w-3 h-3 mr-1" />Add</Button></div>
              <div className="space-y-2">
                {form.drugs.map((d: Drug, i: number) => (
                  <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-12 items-end">
                    <div className="col-span-2 sm:col-span-4"><PrescriptionMedicineSelect catalog={medicines} value={d.name} onAdded={(item) => setMedicines((current) => [...current.filter((medicine) => medicine.id !== item.id), item].sort((a, b) => a.name.localeCompare(b.name)))} onValueChange={(name, item) => setForm((f: any) => ({ ...f, drugs: f.drugs.map((drug: Drug, index: number) => index === i ? { ...drug, name, dose: item?.default_dose || drug.dose, frequency: item?.default_frequency || drug.frequency, duration: item?.default_duration || drug.duration } : drug) }))} /></div>
                    <Input className="sm:col-span-2" placeholder="Dose" value={d.dose} onChange={(e) => updateDrug(i, "dose", e.target.value)} />
                    <Input className="sm:col-span-2" placeholder="Freq" value={d.frequency} onChange={(e) => updateDrug(i, "frequency", e.target.value)} />
                    <Input className="sm:col-span-3" placeholder="Duration" value={d.duration} onChange={(e) => updateDrug(i, "duration", e.target.value)} />
                    <Button variant="ghost" size="icon" className="sm:col-span-1" onClick={() => removeDrug(i)}><Trash2 className="w-4 h-4 text-destructive" /></Button>
                  </div>
                ))}
              </div>
            </div>
            <div className="grid md:grid-cols-2 gap-3">
              <div><Label>Patient instructions (English)</Label><Textarea rows={4} value={form.instructions_en ?? ""} onChange={(e) => setForm({ ...form, instructions_en: e.target.value })} /></div>
              <div><Label>நோயாளிக்கான அறிவுரைகள் (Tamil)</Label><Textarea rows={4} value={form.instructions_ta ?? ""} onChange={(e) => setForm({ ...form, instructions_ta: e.target.value })} /></div>
            </div>
            <div><Label>Notes</Label><Textarea value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="secondary" onClick={aiDraft} disabled={aiLoading}>
              <Sparkles className="w-4 h-4 mr-1" />{aiLoading ? "Drafting…" : "AI draft"}
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button onClick={save}>Save</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default PatientPrescriptions;
