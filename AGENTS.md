# Project decisions
- Messaging template administration reuses the existing clinic WhatsApp account; bearer-verified staff can view, active owners can submit changes, and edits preserve fetched components and workflow variable contracts with identifier-only audits.
- Bulk patient files are parsed locally and imported through staff-protected patient access after validation and duplicate review; exports paginate the full demographic directory and exclude clinical notes to minimize disclosure.
- Both staff appointment entry screens share the patient directory selector and paginated directory loader; patient linkage uses UUIDs and duplicate matching uses name plus normalized phone, never shared phone alone.
- Patient registration dates are separate from import timestamps, and database-generated clinic codes identify records without exposing contact numbers.

- Staff access changes use the owner-validated staff-management function and atomic service-only assignment RPC; user_roles is authoritative, linked inactive staff lose access, and record mutation audits store identifiers/changed fields rather than private clinical content.

- Public website and chat booking reuse verified patient sessions; appointment writes and availability checks stay in the appointment workflow, because anonymous inserts cannot safely confirm calendar availability or expose appointment records.
- Compressed DICOM decoding stays in a lazy-loaded, client-side viewer with explicit transfer-syntax allowlisting, because private signed scans must not leave the existing patient-media workflow.
- Email and WhatsApp patient sign-ins issue the same server-verified portal session; private patient records and media are resolved by the appointment workflow from that identity, never a client-supplied patient ID, to preserve staff-only table and storage access.
- WhatsApp booking uses a server-only deterministic conversation state with existing OTP verification and appointment workflow calls; booking codes never go to the language model, and signed Meta callbacks are required before processing sender identity.
- Doctor notification links open only authenticated admin review, never approve via GET; alert delivery/error tracking reuses the appointment notification ledger.
- Notification senders atomically claim each ledger event before external sends, because concurrent reviews must not send duplicate billed messages.
- Failed doctor alerts retry through the existing five-minute lifecycle worker with bounded attempts; sent or ambiguous in-flight sends are never reclaimed automatically, to prevent duplicate billed messages.
- WhatsApp verification codes are redacted from stored inbox payloads and excluded from AI history; general chat does not resolve private records by sender digits.
- Calendar availability rejects missing, malformed, or per-calendar error responses rather than interpreting them as empty busy periods, so connection failures cannot create false availability.
- Both prescription screens share catalogue-backed medicine selection and explicit new-medicine persistence through the existing staff-protected catalogue; patient regimens never become shared defaults.- The offline app shell uses vite-plugin-pwa generateSW registered only through src/lib/register-sw.ts, because service workers must never run in dev, preview, or iframes.

- Closed-app staff alerts use standard Web Push (VAPID) via public/push-sw.js imported into the generated service worker; subscriptions are per staff device and sends go through supabase/functions/_shared/web-push.ts, never Firebase.

- Video Tamil translation and voice-over run in the staff-only video-tamil function (AI Gateway SDK for text, ElevenLabs connector for speech); the player mutes the original track and syncs the Tamil audio, because API keys must stay server-side.
- Patients self-link a verified email to an existing phone record only when that record has no email and name plus date of birth match, with one generic mismatch reply; staff edit anything else, because the phone-OTP channel may be unavailable and records must not be claimable by phone alone.
- Public website services, homepage content, custom sections and pages use staff-editable website content tables with published-only visitor reads; static service content remains the fallback so a content-fetch failure cannot blank the site.
- Printed documents built with document.write use the `html` tag from src/lib/html-escape.ts, because stored patient and invoice text must never execute in the staff browser.
- Edge-function staff checks escape LIKE wildcards in the verified email (_shared/staff-auth.ts), and check-admin only reports on the signed-in caller, so staff status can neither be spoofed nor probed.
- Patient email self-linking also requires a WhatsApp code for the registered phone, and phone sign-in replies identically for unregistered numbers, so personal details alone never grant record access.
- Unused legacy notification/smoke-test functions were removed; appointment notifications go only through appointment-notification with service or staff auth.
