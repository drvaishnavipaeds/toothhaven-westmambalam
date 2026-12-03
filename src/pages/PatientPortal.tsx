import { useState, useEffect, useRef } from "react";
import { LanguageProvider, useLanguage } from "@/contexts/LanguageContext";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { supabase } from "@/integrations/supabase/client";
import { Phone, Calendar, User, Clock, FileText, ChevronRight, Shield, LogOut, ArrowLeft, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import SuccessStoriesSection from "@/components/portal/SuccessStoriesSection";
import PortalTestimonials from "@/components/portal/PortalTestimonials";
import AchievementsWall from "@/components/portal/AchievementsWall";
import ClinicFeed from "@/components/portal/ClinicFeed";
import InvestigationsViewer from "@/components/portal/InvestigationsViewer";
import PortalVideos from "@/components/portal/PortalVideos";
import { Button } from "@/components/ui/button";
import { FunctionsHttpError } from "@supabase/supabase-js";

const appointmentError = async (error: unknown, fallback: string) => {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      return { message: typeof body?.error === "string" ? body.error : fallback, calendarAuthorizationRequired: Boolean(body?.calendarAuthorizationRequired), alternatives: Array.isArray(body?.alternatives) ? body.alternatives as string[] : undefined };
    } catch { /* An unavailable response body still has a safe fallback. */ }
  }
  return { message: fallback, calendarAuthorizationRequired: false, alternatives: undefined };
};

const functionErrorBody = async (error: unknown): Promise<Record<string, unknown> | null> => {
  if (!(error instanceof FunctionsHttpError)) return null;
  try { return await error.context.json(); } catch { return null; }
};

const SESSION_KEY = "portal_session_v1";

interface PortalSession { phone: string; token: string; expiresAt: number; patientId?: string | null; }
type FamilyProfile = { id: string; name: string };

const loadSession = (): PortalSession | null => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s.expiresAt < Date.now()) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return s;
  } catch { return null; }
};

const PatientPortalContent = () => {
  const { lang } = useLanguage();
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [method, setMethod] = useState<"whatsapp" | "email">("whatsapp");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp" | "link" | "in">("phone");
  const [linkToken, setLinkToken] = useState("");
  const [linkName, setLinkName] = useState("");
  const [linkPhone, setLinkPhone] = useState("");
  const [linkDob, setLinkDob] = useState("");
  const [linking, setLinking] = useState(false);
  const [linkCode, setLinkCode] = useState("");
  const [linkCodeSent, setLinkCodeSent] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [session, setSession] = useState<PortalSession | null>(null);
  const [patient, setPatient] = useState<any>(null);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [treatments, setTreatments] = useState<any[]>([]);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [booking, setBooking] = useState({ date: "", time: "", service: "General Dentistry", durationMinutes: 30, notes: "" });
  const [slots, setSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [calendarRequired, setCalendarRequired] = useState(false);
  const slotRequest = useRef(0);
  const [profiles, setProfiles] = useState<FamilyProfile[]>([]);
  const [profileCount, setProfileCount] = useState(0);
  const [choosingProfile, setChoosingProfile] = useState(false);

  // Registration form fields
  const [regName, setRegName] = useState("");
  const [regDob, setRegDob] = useState("");
  const [regGender, setRegGender] = useState("");
  const [regConsent, setRegConsent] = useState(false);

  // Restore session
  useEffect(() => {
    const s = loadSession();
    if (s) {
      setSession(s);
      setStep("in");
      loadPatientData(s);
    }
  }, []);


  const loadPatientData = async (portalSession: PortalSession) => {
    const { data, error } = await supabase.functions.invoke("appointment-workflow", {
      body: { action: "portal_data", portalToken: portalSession.token },
    });
    if (error || data?.error) {
      let body = data;
      if (error instanceof FunctionsHttpError) {
        try { body = await error.context.json(); } catch { /* keep default message */ }
      }
      if (body?.profileRequired && Array.isArray(body.profiles)) {
        setPatient(null);
        setProfiles(body.profiles);
        return;
      }
      toast.error(body?.error || error?.message || "Could not load patient records");
      return;
    }
    setProfiles([]);
    setProfileCount(data.profileCount ?? 1);
    setPatient(data.patient);
    setAppointments(data.appointments || []);
    setTreatments(data.treatments || []);
  };

  const loadSlots = async (date: string, durationMinutes = booking.durationMinutes) => {
    if (!session || !date) return;
    const request = ++slotRequest.current;
    setBooking({ ...booking, date, time: "", durationMinutes });
    setSlots([]);
    setLoadingSlots(true);
    setCalendarRequired(false);
    const { data, error } = await supabase.functions.invoke("appointment-workflow", {
      body: { action: "availability", portalToken: session.token, date, durationMinutes },
    });
    if (request !== slotRequest.current) return;
    setLoadingSlots(false);
    if (error || data?.error) {
      setSlots([]);
      const detail = error ? await appointmentError(error, "Could not check appointment times. Please try again.") : null;
      setCalendarRequired(Boolean(data?.calendarAuthorizationRequired || detail?.calendarAuthorizationRequired));
      toast.error(data?.error || detail?.message || "Could not check appointment times");
      return;
    }
    setSlots(data.slots || []);
  };

  const bookAppointment = async () => {
    if (!session || !booking.date || !booking.time) return;
    setBookingBusy(true);
    const { data, error } = await supabase.functions.invoke("appointment-workflow", {
      body: { action: "book", portalToken: session.token, ...booking },
    });
    setBookingBusy(false);
    if (error || data?.error) {
      const detail = error ? await appointmentError(error, "Could not request appointment. Please try again.") : null;
      const alternatives = data?.alternatives ?? detail?.alternatives;
      if (Array.isArray(alternatives)) { setSlots(alternatives); setBooking((current) => ({ ...current, time: "" })); }
      toast.error(data?.error || detail?.message || "Could not request appointment");
      return;
    }
    toast.success(lang === "en" ? "Appointment requested. The clinic has 10 minutes to review it." : "முன்பதிவு கோரப்பட்டது. மருத்துவமனை 10 நிமிடங்களில் பரிசீலிக்கும்.");
    setBookingOpen(false);
    setBooking({ date: "", time: "", service: "General Dentistry", durationMinutes: 30, notes: "" });
    setSlots([]);
    await loadPatientData(session);
  };

  const switchToSignIn = (prefill?: { phone?: string; email?: string }) => {
    setMode("signin");
    setStep("phone");
    setOtp("");
    if (prefill?.phone) { setPhone(prefill.phone); setMethod("whatsapp"); }
    if (prefill?.email) { setEmail(prefill.email); setMethod("email"); }
  };

  const sendRegisterOtp = async () => {
    const name = regName.trim();
    if (name.length < 2) {
      toast.error(lang === "en" ? "Please enter your full name" : "உங்கள் முழுப் பெயரை உள்ளிடவும்");
      return;
    }
    if (!/^\d{10}$/.test(phone.trim())) {
      toast.error(lang === "en" ? "Enter a valid 10-digit phone number" : "சரியான 10 இலக்க எண்ணை உள்ளிடவும்");
      return;
    }
    const e = email.trim().toLowerCase();
    if (method === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      toast.error(lang === "en" ? "Enter a valid email address" : "சரியான மின்னஞ்சலை உள்ளிடவும்");
      return;
    }
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      toast.error(lang === "en" ? "Enter a valid email address" : "சரியான மின்னஞ்சலை உள்ளிடவும்");
      return;
    }
    if (!regConsent) {
      toast.error(lang === "en" ? "Please accept the consent to continue" : "தொடர ஒப்புதலை ஏற்கவும்");
      return;
    }

    setSending(true);
    if (method === "whatsapp") {
      const { data, error } = await supabase.functions.invoke("portal-otp", {
        body: {
          action: "register_send",
          name, phone: phone.trim(),
          email: e || null,
          dob: regDob || null,
          gender: regGender || null,
        },
      });
      setSending(false);
      if (error || data?.error) {
        if (data?.already_exists) {
          toast.error(data.error);
          switchToSignIn({ phone: phone.trim() });
          return;
        }
        const detail = await functionErrorBody(error);
        if (detail?.already_exists) {
          toast.error(String(detail.error));
          switchToSignIn({ phone: phone.trim() });
          return;
        }
        const unavailable = detail?.configuration_required || !detail?.error;
        toast.error(data?.error || (unavailable
          ? (lang === "en" ? "WhatsApp code is temporarily unavailable — please use Email instead." : "WhatsApp குறியீடு தற்போது கிடைக்கவில்லை — மின்னஞ்சலைப் பயன்படுத்தவும்.")
          : String(detail.error)));
        if (unavailable) setMethod("email");
        return;
      }
      toast.success(lang === "en" ? "OTP sent via WhatsApp" : "OTP அனுப்பப்பட்டது");
      setStep("otp");
    } else {
      const { error } = await supabase.auth.signInWithOtp({ email: e, options: { shouldCreateUser: true } });
      setSending(false);
      if (error) { toast.error(error.message); return; }
      toast.success(lang === "en" ? "Verification code sent to your email" : "உங்கள் மின்னஞ்சலுக்கு குறியீடு அனுப்பப்பட்டது");
      setStep("otp");
    }
  };

  const sendOtp = async () => {
    if (mode === "register") return sendRegisterOtp();
    if (method === "whatsapp") {
      if (!/^\d{10}$/.test(phone.trim())) {
        toast.error(lang === "en" ? "Enter a valid 10-digit phone number" : "சரியான 10 இலக்க எண்ணை உள்ளிடவும்");
        return;
      }
      setSending(true);
      const { data, error } = await supabase.functions.invoke("portal-otp", {
        body: { action: "send", phone: phone.trim() },
      });
      setSending(false);
      if (error || data?.error) {
        const detail = await functionErrorBody(error);
        const unavailable = detail?.configuration_required || typeof detail?.error !== "string";
        toast.error(data?.error || (unavailable
          ? (lang === "en" ? "WhatsApp code is temporarily unavailable — please use Email instead." : "WhatsApp குறியீடு தற்போது கிடைக்கவில்லை — மின்னஞ்சலைப் பயன்படுத்தவும்.")
          : detail.error));
        if (unavailable) setMethod("email");
        return;
      }
      toast.success(lang === "en" ? "If this number is registered, a code has been sent on WhatsApp." : "இந்த எண் பதிவு செய்யப்பட்டிருந்தால், WhatsApp-இல் குறியீடு அனுப்பப்பட்டது.");
      setStep("otp");
    } else {
      const e = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
        toast.error(lang === "en" ? "Enter a valid email address" : "சரியான மின்னஞ்சலை உள்ளிடவும்");
        return;
      }
      setSending(true);
      const { error } = await supabase.auth.signInWithOtp({ email: e, options: { shouldCreateUser: true } });
      setSending(false);
      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success(lang === "en" ? "Verification code sent to your email" : "உங்கள் மின்னஞ்சலுக்கு குறியீடு அனுப்பப்பட்டது");
      setStep("otp");
    }
  };

  const sendLinkCode = async () => {
    if (!/^\d{10}$/.test(linkPhone.trim())) {
      toast.error(lang === "en" ? "Enter your registered 10-digit phone number" : "பதிவு செய்த 10 இலக்க எண்ணை உள்ளிடவும்");
      return;
    }
    setLinking(true);
    const { data, error } = await supabase.functions.invoke("portal-otp", { body: { action: "send", phone: linkPhone.trim() } });
    setLinking(false);
    if (error || data?.error) {
      const detail = await functionErrorBody(error);
      toast.error(data?.error || (typeof detail?.error === "string" ? detail.error : (lang === "en" ? "Could not send the code. Please call 8925166149." : "குறியீட்டை அனுப்ப முடியவில்லை. 8925166149 அழைக்கவும்.")));
      return;
    }
    setLinkCodeSent(true);
    toast.success(lang === "en" ? "If this number is registered, a code was sent on WhatsApp." : "இந்த எண் பதிவு செய்யப்பட்டிருந்தால், WhatsApp-இல் குறியீடு அனுப்பப்பட்டது.");
  };

  const linkEmail = async () => {
    if (!/^\d{10}$/.test(linkPhone.trim()) || linkName.trim().length < 2 || !linkDob || !/^\d{6}$/.test(linkCode.trim())) {
      toast.error(lang === "en" ? "Enter your registered phone, name and date of birth" : "பதிவு செய்த எண், பெயர், பிறந்த தேதியை உள்ளிடவும்");
      return;
    }
    setLinking(true);
    const { data, error } = await supabase.functions.invoke("portal-otp", {
      headers: { Authorization: `Bearer ${linkToken}` },
      body: { action: "link_email", phone: linkPhone.trim(), name: linkName.trim(), dob: linkDob, code: linkCode.trim() },
    });
    setLinking(false);
    if (error || data?.error || !data?.token) {
      const detail = await functionErrorBody(error);
      toast.error(data?.error || (typeof detail?.error === "string" ? detail.error : "Could not link this email"));
      return;
    }
    const sess: PortalSession = { phone: data.phone, token: data.token, expiresAt: data.expiresAt };
    localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
    setSession(sess);
    setLinkToken("");
    setStep("in");
    await loadPatientData(sess);
    toast.success(lang === "en" ? "Email linked. Next time just sign in with email." : "மின்னஞ்சல் இணைக்கப்பட்டது");
  };

  const verifyOtp = async () => {
    if (!/^\d{6,8}$/.test(otp)) {
      toast.error(lang === "en" ? "Enter the verification code" : "சரிபார்ப்பு குறியீட்டை உள்ளிடவும்");
      return;
    }
    setVerifying(true);

    if (mode === "register") {
      if (method === "whatsapp") {
        const { data, error } = await supabase.functions.invoke("portal-otp", {
          body: { action: "register_verify", phone: phone.trim(), code: otp },
        });
        setVerifying(false);
        if (error || data?.error || !data?.token) {
          toast.error(data?.error || error?.message || "Invalid code");
          return;
        }
        const sess: PortalSession = { phone: data.phone, token: data.token, expiresAt: Date.now() + 30 * 60 * 1000 };
        localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
        setSession(sess);
        setStep("in");
        await loadPatientData(sess);
        toast.success(lang === "en" ? "Welcome to Tooth Haven!" : "வரவேற்கிறோம்!");
      } else {
        const e = email.trim().toLowerCase();
        const { data: verifyData, error } = await supabase.auth.verifyOtp({ email: e, token: otp, type: "email" });
        if (error || !verifyData?.session) {
          setVerifying(false);
          toast.error(error?.message || "Invalid code");
          return;
        }
        const { data, error: fnErr } = await supabase.functions.invoke("portal-otp", {
          headers: { Authorization: `Bearer ${verifyData.session.access_token}` },
          body: {
            action: "register_finalize",
            name: regName.trim(), phone: phone.trim(), email: e,
            dob: regDob || null, gender: regGender || null,
          },
        });
        setVerifying(false);
        if (fnErr || data?.error || !data?.token) {
          toast.error(data?.error || fnErr?.message || "Registration failed");
          return;
        }
        const sess: PortalSession = { phone: data.phone, token: data.token, expiresAt: Date.now() + 30 * 60 * 1000 };
        localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
        setSession(sess);
        setStep("in");
        await loadPatientData(sess);
        toast.success(lang === "en" ? "Welcome to Tooth Haven!" : "வரவேற்கிறோம்!");
      }
      return;
    }

    // Sign-in verify
    if (method === "whatsapp") {
      const { data, error } = await supabase.functions.invoke("portal-otp", {
        body: { action: "verify", phone: phone.trim(), code: otp },
      });
      setVerifying(false);
      if (error || data?.error || !data?.token) {
        toast.error(data?.error || "Invalid code");
        return;
      }
      const sess: PortalSession = { phone: phone.trim(), token: data.token, expiresAt: Date.now() + 30 * 60 * 1000 };
      localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
      setSession(sess);
      setStep("in");
      await loadPatientData(sess);
      toast.success(lang === "en" ? "Welcome back!" : "மீண்டும் வரவேற்கிறோம்!");
    } else {
      const e = email.trim().toLowerCase();
      const { data: verifyData, error } = await supabase.auth.verifyOtp({ email: e, token: otp, type: "email" });
      if (error || !verifyData?.session) {
        setVerifying(false);
        toast.error(error?.message || "Invalid code");
        return;
      }
      const { data, error: exchangeError } = await supabase.functions.invoke("portal-otp", {
        headers: { Authorization: `Bearer ${verifyData.session.access_token}` },
        body: { action: "email_session" },
      });
      setVerifying(false);
      if (exchangeError || data?.error || !data?.token) {
        const detail = await functionErrorBody(exchangeError);
        if (detail?.link_available) {
          setLinkToken(verifyData.session.access_token);
          setStep("link");
          return;
        }
        toast.error(data?.error || (typeof detail?.error === "string" ? detail.error : "Could not verify patient account"));
        return;
      }
      const sess: PortalSession = { phone: data.phone, token: data.token, expiresAt: data.expiresAt };
      localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
      setSession(sess);
      setStep("in");
      await loadPatientData(sess);
      toast.success(lang === "en" ? "Welcome back!" : "மீண்டும் வரவேற்கிறோம்!");
    }
  };


  const chooseProfile = async (patientId: string) => {
    if (!session) return;
    setChoosingProfile(true);
    const { data, error } = await supabase.functions.invoke("appointment-workflow", {
      body: { action: "portal_select", portalToken: session.token, patientId },
    });
    setChoosingProfile(false);
    if (error || data?.error || !data?.token) {
      const detail = error ? await appointmentError(error, "Could not open this profile") : null;
      toast.error(data?.error || detail?.message || "Could not open this profile");
      return;
    }
    const sess: PortalSession = { phone: data.phone, token: data.token, expiresAt: data.expiresAt, patientId: data.patientId };
    localStorage.setItem(SESSION_KEY, JSON.stringify(sess));
    setSession(sess);
    setBookingOpen(false);
    await loadPatientData(sess);
  };

  const switchProfile = async () => {
    if (!session) return;
    const { data, error } = await supabase.functions.invoke("appointment-workflow", {
      body: { action: "portal_profiles", portalToken: session.token },
    });
    if (error || data?.error || !Array.isArray(data?.profiles)) {
      toast.error(data?.error || "Could not load family profiles");
      return;
    }
    setProfiles(data.profiles);
  };

  const signOut = () => {
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setPatient(null);
    setProfiles([]);
    setProfileCount(0);
    setAppointments([]);
    setTreatments([]);
    setPhone("");
    setEmail("");
    setOtp("");
    setRegName(""); setRegDob(""); setRegGender(""); setRegConsent(false);
    setStep("phone");
    setMode("signin");
  };


  const nextAppt = appointments.find(a => a.status !== "completed" && a.status !== "cancelled" && new Date(a.appointment_date) >= new Date(new Date().toDateString()));

  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-background pt-24 pb-16">
        <div className="container mx-auto px-4 max-w-2xl">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline mb-4"
          >
            <ArrowLeft className="w-4 h-4" />
            {lang === "en" ? "Back to Home" : "முகப்புக்குத் திரும்பு"}
          </Link>
          <div className="text-center mb-6">
            <h1 className="text-3xl font-bold text-primary mb-2">
              {lang === "en" ? "Patient Portal" : "நோயாளி போர்டல்"}
            </h1>
            <p className="text-muted-foreground text-sm">
              {lang === "en" ? "Your treatment journey, success stories & clinic updates" : "உங்கள் சிகிச்சை பயணம், வெற்றிக் கதைகள் & மருத்துவமனை செய்திகள்"}
            </p>
          </div>

          {step !== "in" && (
            <div className="bg-card rounded-2xl p-6 shadow-elevated mb-6">
              <div className="flex items-center gap-2 mb-4">
                <Shield className="w-5 h-5 text-primary" />
                <h2 className="font-semibold text-foreground">
                  {mode === "signin"
                    ? (lang === "en" ? "Secure Login" : "பாதுகாப்பான உள்நுழைவு")
                    : (lang === "en" ? "Create Your Account" : "கணக்கை உருவாக்கவும்")}
                </h2>
              </div>

              {/* Mode tabs */}
              <div className="grid grid-cols-2 gap-2 mb-4 p-1 bg-muted rounded-lg">
                <button
                  type="button"
                  onClick={() => { setMode("signin"); setStep("phone"); setOtp(""); }}
                  className={`py-2 rounded-md text-sm font-medium transition ${mode === "signin" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
                >
                  {lang === "en" ? "Sign In" : "உள்நுழை"}
                </button>
                <button
                  type="button"
                  onClick={() => { setMode("register"); setStep("phone"); setOtp(""); }}
                  className={`py-2 rounded-md text-sm font-medium transition ${mode === "register" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
                >
                  {lang === "en" ? "Register" : "பதிவு"}
                </button>
              </div>

              {step === "phone" && (
                <>
                  <div className="grid grid-cols-2 gap-2 mb-4 p-1 bg-muted rounded-lg">
                    <button
                      type="button"
                      onClick={() => setMethod("whatsapp")}
                      className={`py-2 rounded-md text-sm font-medium transition ${method === "whatsapp" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
                    >
                      {lang === "en" ? "WhatsApp" : "வாட்ஸ்அப்"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMethod("email")}
                      className={`py-2 rounded-md text-sm font-medium transition ${method === "email" ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}
                    >
                      {lang === "en" ? "Email" : "மின்னஞ்சல்"}
                    </button>
                  </div>

                  {mode === "register" && (
                    <div className="space-y-3 mb-4">
                      <div>
                        <label className="block text-sm font-medium text-foreground mb-1">
                          {lang === "en" ? "Full name" : "முழுப் பெயர்"} <span className="text-destructive">*</span>
                        </label>
                        <input
                          type="text"
                          value={regName}
                          onChange={(e) => setRegName(e.target.value)}
                          maxLength={100}
                          placeholder={lang === "en" ? "Your full name" : "உங்கள் முழுப் பெயர்"}
                          className="w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-muted-foreground mb-1">
                            {lang === "en" ? "Date of birth" : "பிறந்த தேதி"}
                          </label>
                          <input
                            type="date"
                            value={regDob}
                            onChange={(e) => setRegDob(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-muted-foreground mb-1">
                            {lang === "en" ? "Gender" : "பாலினம்"}
                          </label>
                          <select
                            value={regGender}
                            onChange={(e) => setRegGender(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                          >
                            <option value="">--</option>
                            <option value="male">{lang === "en" ? "Male" : "ஆண்"}</option>
                            <option value="female">{lang === "en" ? "Female" : "பெண்"}</option>
                            <option value="other">{lang === "en" ? "Other" : "மற்றவை"}</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  )}

                  <label className="block text-sm font-medium text-foreground mb-2">
                    {mode === "register"
                      ? (method === "whatsapp"
                          ? (lang === "en" ? "Phone number (WhatsApp)" : "தொலைபேசி எண் (WhatsApp)")
                          : (lang === "en" ? "Email address" : "மின்னஞ்சல்"))
                      : (method === "whatsapp"
                          ? (lang === "en" ? "Registered phone number" : "பதிவு செய்யப்பட்ட தொலைபேசி எண்")
                          : (lang === "en" ? "Registered email address" : "பதிவு செய்யப்பட்ட மின்னஞ்சல்"))}
                    {mode === "register" && <span className="text-destructive"> *</span>}
                  </label>
                  <div className="flex gap-3">
                    <div className="relative flex-1">
                      {method === "whatsapp" ? (
                        <>
                          <Phone className="absolute left-3 top-3 w-5 h-5 text-muted-foreground" />
                          <input
                            type="tel"
                            placeholder="9841703037"
                            maxLength={10}
                            value={phone}
                            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                            onKeyDown={(e) => e.key === "Enter" && sendOtp()}
                            className="w-full pl-10 pr-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </>
                      ) : (
                        <>
                          <User className="absolute left-3 top-3 w-5 h-5 text-muted-foreground" />
                          <input
                            type="email"
                            placeholder="you@example.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && sendOtp()}
                            className="w-full pl-10 pr-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                          />
                        </>
                      )}
                    </div>
                    <button
                      onClick={sendOtp}
                      disabled={sending}
                      className="bg-gradient-primary text-primary-foreground px-5 py-3 rounded-lg font-semibold hover:opacity-90 disabled:opacity-50"
                    >
                      {sending ? "..." : (lang === "en" ? "Send OTP" : "OTP அனுப்பு")}
                    </button>
                  </div>

                  {mode === "signin" && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => setShowHelp(v => !v)}
                        className="text-sm text-primary hover:underline"
                      >
                        {lang === "en" ? "Forgot password / can't sign in?" : "கடவுச்சொல் மறந்துவிட்டதா / உள்நுழைய முடியவில்லையா?"}
                      </button>
                      {showHelp && (
                        <div className="mt-2 rounded-lg border border-border bg-muted/50 p-3 space-y-2 text-xs text-muted-foreground">
                          <p>
                            {lang === "en"
                              ? "Good news — the patient portal has no password. You sign in with a one-time code (OTP) sent to your WhatsApp or email."
                              : "நல்ல செய்தி — நோயாளி போர்டலுக்கு கடவுச்சொல் தேவையில்லை. உங்கள் WhatsApp அல்லது மின்னஞ்சலுக்கு வரும் ஒரு முறை குறியீடு (OTP) மூலம் உள்நுழையலாம்."}
                          </p>
                          <p>
                            {lang === "en"
                              ? "Not receiving the code? Try the other method, or check that the number/email matches your clinic record."
                              : "குறியீடு வரவில்லையா? மற்றொரு முறையை முயற்சிக்கவும், அல்லது எண்/மின்னஞ்சல் சரியானதா எனப் பாருங்கள்."}
                          </p>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setMethod(method === "whatsapp" ? "email" : "whatsapp")}
                              className="px-3 py-1.5 rounded-md border border-primary text-primary font-medium"
                            >
                              {method === "whatsapp"
                                ? (lang === "en" ? "Use email instead" : "மின்னஞ்சலைப் பயன்படுத்து")
                                : (lang === "en" ? "Use WhatsApp instead" : "WhatsApp ஐப் பயன்படுத்து")}
                            </button>
                            <a
                              href="tel:+919841703037"
                              className="px-3 py-1.5 rounded-md border border-border font-medium text-foreground"
                            >
                              {lang === "en" ? "Call the clinic" : "மருத்துவமனையை அழைக்க"}
                            </a>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {mode === "register" && method === "whatsapp" && (
                    <div className="mt-3">
                      <label className="block text-xs font-medium text-muted-foreground mb-1">
                        {lang === "en" ? "Email (optional)" : "மின்னஞ்சல் (விருப்பம்)"}
                      </label>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    </div>
                  )}
                  {mode === "register" && method === "email" && (
                    <div className="mt-3">
                      <label className="block text-xs font-medium text-muted-foreground mb-1">
                        {lang === "en" ? "Phone number (WhatsApp)" : "தொலைபேசி எண் (WhatsApp)"} <span className="text-destructive">*</span>
                      </label>
                      <input
                        type="tel"
                        value={phone}
                        maxLength={10}
                        onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                        placeholder="9841703037"
                        className="w-full px-4 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    </div>
                  )}

                  {mode === "register" && (
                    <label className="flex items-start gap-2 mt-4 text-xs text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={regConsent}
                        onChange={(e) => setRegConsent(e.target.checked)}
                        className="mt-0.5 accent-primary"
                      />
                      <span>
                        {lang === "en"
                          ? "I agree to be contacted about appointments, treatment updates, and clinic communication."
                          : "முன்பதிவுகள், சிகிச்சை புதுப்பிப்புகள் மற்றும் மருத்துவமனை தொடர்பு பற்றி என்னைத் தொடர்பு கொள்ள ஒப்புக்கொள்கிறேன்."}
                      </span>
                    </label>
                  )}

                  <p className="text-xs text-muted-foreground mt-3">
                    {method === "whatsapp"
                      ? (lang === "en" ? "We'll send a one-time code to your WhatsApp." : "உங்கள் WhatsApp க்கு ஒரு முறை குறியீடு அனுப்பப்படும்.")
                      : (lang === "en" ? "We'll email you a one-time code." : "உங்கள் மின்னஞ்சலுக்கு ஒரு முறை குறியீடு அனுப்பப்படும்.")}
                  </p>
                </>
              )}


              {step === "otp" && (
                <>
                  <p className="text-sm text-muted-foreground mb-3">
                    {lang === "en" ? "Code sent to" : "குறியீடு அனுப்பப்பட்டது"}{" "}
                    <span className="font-semibold text-foreground">{method === "whatsapp" ? phone : email}</span>
                  </p>
                  <div className="flex gap-3">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="000000"
                      maxLength={8}
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                      onKeyDown={(e) => e.key === "Enter" && verifyOtp()}
                      className="flex-1 px-4 py-3 rounded-lg border border-input bg-background text-foreground text-center text-2xl tracking-[0.4em] font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                    <button
                      onClick={verifyOtp}
                      disabled={verifying}
                      className="bg-gradient-primary text-primary-foreground px-5 py-3 rounded-lg font-semibold hover:opacity-90 disabled:opacity-50"
                    >
                      {verifying ? "..." : (lang === "en" ? "Verify" : "சரிபார்")}
                    </button>
                  </div>
                  <button onClick={() => { setStep("phone"); setOtp(""); }} className="text-xs text-primary mt-3 hover:underline">
                    {lang === "en" ? "Change" : "மாற்று"}
                  </button>
                </>
              )}

              {step === "link" && (
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-foreground">
                    {lang === "en" ? "Already a Tooth Haven patient? Link this email to your record." : "ஏற்கனவே நோயாளியா? இந்த மின்னஞ்சலை உங்கள் பதிவுடன் இணைக்கவும்."}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {lang === "en" ? "Enter the details exactly as registered at the clinic." : "கிளினிக்கில் பதிவு செய்தபடி விவரங்களை உள்ளிடவும்."}
                  </p>
                  <input aria-label="Registered phone number" inputMode="numeric" maxLength={10} placeholder={lang === "en" ? "Registered phone number" : "பதிவு செய்த எண்"} value={linkPhone} onChange={(e) => setLinkPhone(e.target.value.replace(/\D/g, ""))} className="w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
                  <input aria-label="Patient name" placeholder={lang === "en" ? "Patient name" : "நோயாளி பெயர்"} value={linkName} onChange={(e) => setLinkName(e.target.value)} className="w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
                  <label className="block text-xs text-muted-foreground">{lang === "en" ? "Date of birth" : "பிறந்த தேதி"}
                    <input aria-label="Date of birth" type="date" value={linkDob} onChange={(e) => setLinkDob(e.target.value)} className="mt-1 w-full px-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
                  </label>
                  <div className="flex gap-2">
                    <input aria-label="WhatsApp code" inputMode="numeric" maxLength={6} placeholder={lang === "en" ? "6-digit WhatsApp code" : "6 இலக்க WhatsApp குறியீடு"} value={linkCode} onChange={(e) => setLinkCode(e.target.value.replace(/\D/g, ""))} className="min-w-0 flex-1 px-4 py-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
                    <button type="button" onClick={sendLinkCode} disabled={linking} className="shrink-0 px-4 py-3 rounded-lg border border-primary text-primary font-semibold disabled:opacity-50">
                      {linkCodeSent ? (lang === "en" ? "Resend" : "மீண்டும்") : (lang === "en" ? "Send code" : "குறியீடு அனுப்பு")}
                    </button>
                  </div>
                  <button onClick={linkEmail} disabled={linking} className="w-full bg-gradient-primary text-primary-foreground px-5 py-3 rounded-lg font-semibold hover:opacity-90 disabled:opacity-50">
                    {linking ? "..." : (lang === "en" ? "Link and sign in" : "இணைத்து உள்நுழை")}
                  </button>
                  <p className="text-xs text-muted-foreground">
                    {lang === "en" ? "New patient? " : "புதிய நோயாளியா? "}
                    <button onClick={() => { setStep("phone"); setMode("register"); setOtp(""); }} className="text-primary hover:underline">{lang === "en" ? "Register instead" : "பதிவு செய்யவும்"}</button>
                    {lang === "en" ? " · Date of birth not on file? Call 8925166149." : " · உதவிக்கு 8925166149"}
                  </p>
                </div>
              )}

            </div>
          )}

          {/* Public credibility content (always visible) */}
          {step !== "in" && (
            <div className="space-y-6">
              <ClinicFeed />
              <PortalVideos />
              <SuccessStoriesSection />
              <PortalTestimonials />
              <AchievementsWall />
            </div>
          )}

          {step === "in" && profiles.length > 0 && (
            <div className="bg-card rounded-2xl p-6 shadow-elevated space-y-4">
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Users className="w-5 h-5 text-primary" />
                {lang === "en" ? "Who is visiting today?" : "இன்று யார் வருகிறார்கள்?"}
              </h2>
              <p className="text-sm text-muted-foreground">
                {lang === "en" ? "Family members share this number. Choose whose records to open." : "இந்த எண்ணை குடும்ப உறுப்பினர்கள் பகிர்கிறார்கள். யாருடைய பதிவுகளைத் திறக்க வேண்டும் என்பதைத் தேர்ந்தெடுக்கவும்."}
              </p>
              <div className="grid gap-2">
                {profiles.map((p) => (
                  <Button key={p.id} variant="outline" className="h-12 justify-start gap-3" disabled={choosingProfile} onClick={() => chooseProfile(p.id)}>
                    <User className="w-4 h-4 text-primary" />
                    {p.name}
                  </Button>
                ))}
              </div>
              <div className="flex justify-between">
                {patient ? <Button variant="ghost" size="sm" onClick={() => setProfiles([])}>{lang === "en" ? "Cancel" : "ரத்து"}</Button> : <span />}
                <Button variant="ghost" size="sm" onClick={signOut}><LogOut className="w-4 h-4 mr-2" />{lang === "en" ? "Sign out" : "வெளியேறு"}</Button>
              </div>
            </div>
          )}

          {/* Logged in view */}
          {step === "in" && profiles.length === 0 && (
            <div className="space-y-6">
              {/* Hero greeting */}
              <div className="bg-gradient-primary text-primary-foreground rounded-2xl p-6 shadow-elevated">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm opacity-90">{lang === "en" ? "Hi" : "வணக்கம்"} 👋</p>
                    <h2 className="text-2xl font-bold mt-1">{patient?.name}</h2>
                    {nextAppt ? (
                      <p className="text-sm mt-3 flex items-center gap-2 bg-white/20 rounded-lg px-3 py-2">
                        <Calendar className="w-4 h-4" />
                        {lang === "en" ? "Next visit:" : "அடுத்த பார்வை:"} {nextAppt.appointment_date} • {nextAppt.appointment_time}
                      </p>
                    ) : (
                      <button type="button" onClick={() => setBookingOpen(true)} className="inline-flex items-center gap-2 mt-3 bg-primary-foreground/20 hover:bg-primary-foreground/30 rounded-lg px-3 py-2 text-sm">
                        {lang === "en" ? "Book appointment" : "முன்பதிவு செய்"} <ChevronRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {profileCount > 1 && (
                      <button onClick={switchProfile} className="p-2 rounded-lg bg-white/10 hover:bg-white/20" title={lang === "en" ? "Switch family member" : "குடும்ப உறுப்பினரை மாற்று"} aria-label={lang === "en" ? "Switch family member" : "குடும்ப உறுப்பினரை மாற்று"}>
                        <Users className="w-4 h-4" />
                      </button>
                    )}
                    <button onClick={signOut} className="p-2 rounded-lg bg-white/10 hover:bg-white/20" title="Sign out">
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Live clinic feed */}
              <ClinicFeed />

              {/* Treatment journey */}
              <section className="bg-card rounded-2xl p-5 shadow-elevated">
                <h3 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-primary" />
                  {lang === "en" ? "Your Treatment Journey" : "உங்கள் சிகிச்சை பயணம்"}
                </h3>
                {treatments.length === 0 ? (
                  <p className="text-center text-muted-foreground text-sm py-4">
                    {lang === "en" ? "No treatments recorded yet" : "சிகிச்சைகள் பதிவு செய்யப்படவில்லை"}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {treatments.map((tr) => (
                      <div key={tr.id} className="p-3 rounded-lg bg-muted/50 border border-border">
                        <div className="flex items-center justify-between mb-1">
                          <p className="font-medium text-foreground text-sm">{tr.treatment_name}</p>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                            tr.status === "completed" ? "bg-green-100 text-green-700" :
                            tr.status === "in_progress" ? "bg-blue-100 text-blue-700" :
                            "bg-yellow-100 text-yellow-700"
                          }`}>{tr.status}</span>
                        </div>
                        {tr.tooth_number && <p className="text-xs text-muted-foreground">Tooth: {tr.tooth_number}</p>}
                        {tr.description && <p className="text-xs text-muted-foreground mt-1">{tr.description}</p>}
                        {tr.treatment_date && <p className="text-[10px] text-muted-foreground mt-1">{tr.treatment_date}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Appointments */}
              <section className="bg-card rounded-2xl p-5 shadow-elevated">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h3 className="text-lg font-bold text-foreground flex items-center gap-2"><Calendar className="w-5 h-5 text-primary" />{lang === "en" ? "Appointments" : "முன்பதிவுகள்"}</h3>
                  <Button size="sm" onClick={() => setBookingOpen((value) => !value)}>{bookingOpen ? (lang === "en" ? "Close" : "மூடு") : (lang === "en" ? "Book Appointment" : "முன்பதிவு")}</Button>
                </div>
                {bookingOpen && (
                  <div className="mb-5 border-y border-border py-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div><label className="text-sm font-medium text-foreground">{lang === "en" ? "Date" : "தேதி"}</label><input type="date" min={new Date().toISOString().slice(0, 10)} value={booking.date} onChange={(e) => loadSlots(e.target.value)} className="mt-1 w-full h-10 rounded-md border border-input bg-background px-3 text-foreground" /></div>
                      <div><label className="text-sm font-medium text-foreground">{lang === "en" ? "Treatment" : "சிகிச்சை"}</label><select value={booking.service} onChange={(e) => setBooking({ ...booking, service: e.target.value })} className="mt-1 w-full h-10 rounded-md border border-input bg-background px-3 text-foreground"><option>General Dentistry</option><option>Dental Implants</option><option>Root Canal</option><option>Orthodontics</option><option>Cosmetic Dentistry</option><option>CBCT Imaging</option><option>Pediatric Dentistry</option><option>Oral Surgery</option><option>Home Visit</option></select></div>
                    </div>
                    {booking.date && new Date(`${booking.date}T12:00:00+05:30`).getUTCDay() === 0 ? <p className="text-sm text-destructive">{lang === "en" ? "Online booking is closed on Sundays. For emergencies, call or WhatsApp 8925166149." : "ஞாயிற்றுக்கிழமைகளில் ஆன்லைன் முன்பதிவு இல்லை. அவசரத்திற்கு 8925166149 ஐ அழைக்கவும் அல்லது WhatsApp செய்யவும்."}</p> : null}
                    {loadingSlots ? <p className="text-sm text-muted-foreground">{lang === "en" ? "Checking Dr. Karthik's calendar…" : "டாக்டர் கார்த்திக்கின் காலெண்டர் சரிபார்க்கப்படுகிறது…"}</p> : null}
                    {calendarRequired ? <p className="text-sm text-destructive">{lang === "en" ? "Online times are temporarily unavailable while the clinic calendar is being connected. Please call or WhatsApp 8925166149." : "மருத்துவமனை காலெண்டர் இணைக்கப்படும் வரை ஆன்லைன் நேரங்கள் கிடைக்காது. 8925166149 ஐ தொடர்பு கொள்ளவும்."}</p> : null}
                    {slots.length > 0 && <div><p className="text-sm font-medium text-foreground mb-2">{lang === "en" ? "Available time" : "கிடைக்கும் நேரம்"}</p><div className="grid grid-cols-3 sm:grid-cols-4 gap-2">{slots.map((slot) => <Button key={slot} type="button" size="sm" variant={booking.time === slot ? "default" : "outline"} onClick={() => setBooking({ ...booking, time: slot })}>{slot}</Button>)}</div></div>}
                    <textarea value={booking.notes} onChange={(e) => setBooking({ ...booking, notes: e.target.value })} maxLength={500} rows={2} placeholder={lang === "en" ? "Notes (optional)" : "குறிப்புகள் (விருப்பம்)"} className="w-full rounded-md border border-input bg-background px-3 py-2 text-foreground" />
                    <Button className="w-full" disabled={!booking.date || !booking.time || bookingBusy || calendarRequired} onClick={bookAppointment}>{bookingBusy ? (lang === "en" ? "Requesting…" : "கோரப்படுகிறது…") : (lang === "en" ? "Request this time" : "இந்த நேரத்தை கோரவும்")}</Button>
                    <p className="text-xs text-muted-foreground">{lang === "en" ? "The clinic reviews your request for 10 minutes. If no one responds, the time is held tentatively for 24 hours and still requires clinic confirmation." : "மருத்துவமனை 10 நிமிடங்கள் பரிசீலிக்கும். பதில் இல்லையெனில், நேரம் 24 மணி நேரம் தற்காலிகமாக வைக்கப்படும்; உறுதிப்படுத்தல் இன்னும் தேவை."}</p>
                  </div>
                )}
                {appointments.length === 0 ? (
                  <p className="text-center text-muted-foreground text-sm py-4">
                    {lang === "en" ? "No appointments yet" : "முன்பதிவுகள் இல்லை"}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {appointments.map((a) => (
                      <div key={a.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50 border border-border">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground text-sm truncate">{a.treatment_type || "General"}</p>
                          <p className="text-xs text-muted-foreground flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {a.appointment_date} • {a.appointment_time}
                          </p>
                        </div>
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${
                          a.status === "completed" ? "bg-green-100 text-green-700" :
                          a.status === "confirmed" ? "bg-blue-100 text-blue-700" :
                          a.status === "cancelled" ? "bg-red-100 text-red-700" :
                          "bg-yellow-100 text-yellow-700"
                        }`}>{a.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {patient && session && <InvestigationsViewer portalToken={session.token} />}

               <PortalVideos />
              <SuccessStoriesSection />
              <PortalTestimonials />
              <AchievementsWall />
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
};

const PatientPortal = () => (
  <LanguageProvider>
    <PatientPortalContent />
  </LanguageProvider>
);

export default PatientPortal;
