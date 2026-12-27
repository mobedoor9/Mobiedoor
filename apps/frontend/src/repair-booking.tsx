import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  LoaderCircle,
  LockKeyhole,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  Smartphone,
  TabletSmartphone,
  UserRound,
  Wrench,
} from "lucide-react";
import { ApiError, apiRequest } from "./api-client";

type RepairBookingFormValues = {
  customerName: string;
  phoneNumber: string;
  deviceBrand: string;
  deviceModel: string;
  repairIssue: string;
  issueDescription: string;
  customerAddress: string;
  preferredAppointmentDate: string;
  preferredAppointmentTime: string;
};

type RepairBookingField = keyof RepairBookingFormValues;
type RepairBookingErrors = Partial<Record<RepairBookingField, string>>;
type RepairBookingResponse = { bookingReference: string };

const EMPTY_FORM: RepairBookingFormValues = {
  customerName: "",
  phoneNumber: "",
  deviceBrand: "",
  deviceModel: "",
  repairIssue: "",
  issueDescription: "",
  customerAddress: "",
  preferredAppointmentDate: "",
  preferredAppointmentTime: "",
};

const REPAIR_TIME_SLOTS = Array.from({ length: 19 }, (_, index) => {
  const minutesAfterOpening = index * 30;
  const hour = 9 + Math.floor(minutesAfterOpening / 60);
  const minute = minutesAfterOpening % 60;
  const value = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const period = hour < 12 ? "AM" : "PM";
  const displayHour = hour % 12 || 12;
  return { value, label: `${String(displayHour).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${period}` };
});

export function normalizeRepairMobile(value: string) {
  const digits = value.trim().replace(/[\s-]/g, "").replace(/^\+/, "");
  if (/^[6-9]\d{9}$/.test(digits)) return digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return undefined;
}

export function getRepairBookingDateInIndia(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function getNextRepairBookingDateInIndia(date = new Date()) {
  const [year, month, day] = getRepairBookingDateInIndia(date).split("-").map(Number);
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
  return nextDate.toISOString().slice(0, 10);
}

export function validateRepairBooking(values: RepairBookingFormValues, today = getRepairBookingDateInIndia()): RepairBookingErrors {
  const errors: RepairBookingErrors = {};
  const customerName = values.customerName.trim();
  const phoneNumber = values.phoneNumber.trim();
  const deviceBrand = values.deviceBrand.trim();
  const deviceModel = values.deviceModel.trim();
  const repairIssue = values.repairIssue.trim();
  const customerAddress = values.customerAddress.trim();

  if (customerName.length < 2 || customerName.length > 100) errors.customerName = "Enter your name (2 to 100 characters).";
  if (!normalizeRepairMobile(phoneNumber)) errors.phoneNumber = "Enter a valid Indian mobile number, such as +91 98765 43210.";
  if (deviceBrand.length < 2 || deviceBrand.length > 80) errors.deviceBrand = "Enter a device brand (2 to 80 characters).";
  if (deviceModel.length < 1 || deviceModel.length > 120) errors.deviceModel = "Enter a device model (up to 120 characters).";
  if (repairIssue.length < 2 || repairIssue.length > 150) errors.repairIssue = "Describe the repair issue (2 to 150 characters).";
  if (values.issueDescription.trim().length > 5000) errors.issueDescription = "Keep the extra details under 5,000 characters.";
  if (customerAddress.length < 10 || customerAddress.length > 500) errors.customerAddress = "Enter a complete address (10 to 500 characters).";

  const appointmentDate = values.preferredAppointmentDate;
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(appointmentDate) ? new Date(`${appointmentDate}T00:00:00.000Z`) : undefined;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== appointmentDate || appointmentDate <= today) {
    errors.preferredAppointmentDate = "Choose a future date.";
  }
  if (!REPAIR_TIME_SLOTS.some(slot => slot.value === values.preferredAppointmentTime)) {
    errors.preferredAppointmentTime = "Choose an available time between 9:00 AM and 6:00 PM.";
  }
  return errors;
}

export function RepairBookingPage() {
  const [values, setValues] = useState<RepairBookingFormValues>(EMPTY_FORM);
  const [errors, setErrors] = useState<RepairBookingErrors>({});
  const [requestError, setRequestError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bookingReference, setBookingReference] = useState("");
  const submissionLock = useRef(false);
  const dateMinimum = getRepairBookingDateInIndia();
  const dateInputMinimum = getNextRepairBookingDateInIndia();

  function updateField(field: RepairBookingField, value: string) {
    setValues(current => ({ ...current, [field]: value }));
    setErrors(current => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current) return;
    setRequestError("");
    const validationErrors = validateRepairBooking(values, dateMinimum);
    setErrors(validationErrors);
    const firstInvalidField = Object.keys(validationErrors)[0] as RepairBookingField | undefined;
    if (firstInvalidField) {
      document.getElementById(firstInvalidField)?.focus();
      return;
    }

    submissionLock.current = true;
    setIsSubmitting(true);
    try {
      const payload = {
        customerName: values.customerName.trim(),
        phoneNumber: normalizeRepairMobile(values.phoneNumber)!,
        deviceBrand: values.deviceBrand.trim(),
        deviceModel: values.deviceModel.trim(),
        repairIssue: values.repairIssue.trim(),
        ...(values.issueDescription.trim() ? { issueDescription: values.issueDescription.trim() } : {}),
        customerAddress: values.customerAddress.trim(),
        preferredAppointmentDate: values.preferredAppointmentDate,
        preferredAppointmentTime: values.preferredAppointmentTime,
      };
      const result = await apiRequest<RepairBookingResponse>("/repair-bookings", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (!result.data?.bookingReference) {
        setRequestError("We received a response, but could not confirm your booking reference. Please contact Mobedoor before submitting again so we can avoid a duplicate request.");
        return;
      }
      setBookingReference(result.data.bookingReference);
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        setRequestError(error.message);
      } else {
        setRequestError("We couldn’t confirm whether your request was saved. Your details are still here; please contact Mobedoor before trying again so we can check and avoid a duplicate.");
      }
    } finally {
      submissionLock.current = false;
      setIsSubmitting(false);
    }
  }

  function startAnotherBooking() {
    setBookingReference("");
    setValues(EMPTY_FORM);
    setErrors({});
    setRequestError("");
  }

  return (
    <div className="repair-booking-page">
      <section className="repair-booking-section" aria-labelledby="repair-form-title">
        <div className="container repair-booking-layout">
          <aside className="repair-booking-aside">
            <p className="repair-booking-badge"><Wrench size={14} aria-hidden="true" /> Repair booking</p>
            <h1 id="repair-form-title">A little detail goes a long way.</h1>
            <p className="repair-booking-intro">Share your contact details, device information, and preferred appointment. We'll save your request and show you a unique reference.</p>
            <div className="repair-aside-note">
              <span className="repair-aside-note-icon"><Clock3 size={20} aria-hidden="true" /></span>
              <span>Choose a future appointment between 9:00 AM and 6:00 PM.</span>
            </div>
            <ul className="repair-trust-badges" aria-label="Repair service assurances">
              <li><BadgeCheck size={14} aria-hidden="true" /> Certified Technicians</li>
              <li><BadgeCheck size={14} aria-hidden="true" /> Genuine Replacement Parts</li>
              <li><ShieldCheck size={14} aria-hidden="true" /> Secure &amp; Encrypted Data</li>
            </ul>
          </aside>

          {bookingReference ? (
            <div className="repair-success-card" role="status" aria-live="polite">
              <span className="repair-success-icon"><Check size={25} aria-hidden="true" /></span>
              <p className="eyebrow">Request received</p>
              <h2>Your repair request is in good hands.</h2>
              <p>We’ve saved your booking. Keep this reference for your records.</p>
              <div className="repair-reference"><span>Booking reference</span><strong>{bookingReference}</strong></div>
              <button className="button outline repair-another-button" type="button" onClick={startAnotherBooking}>Book another repair <ArrowRight size={16} aria-hidden="true" /></button>
            </div>
          ) : (
            <form className="repair-booking-form" noValidate onSubmit={submit} aria-busy={isSubmitting}>
              <div className="repair-form-heading">
                <h2 className="repair-form-title"><CalendarDays size={19} aria-hidden="true" /> Your appointment request</h2>
                <div className="repair-form-heading-meta">
                  <span className="repair-required-note">Fields marked <span aria-hidden="true">*</span> are required</span>
                  <span className="repair-step-indicator">Step 1 of 1</span>
                </div>
              </div>

              <div className="repair-form-body">
                {Object.keys(errors).length > 0 && (
                  <div className="repair-error-summary" role="alert" aria-live="assertive">
                    <strong>Please check the highlighted fields.</strong>
                    <ul>{Object.entries(errors).map(([field, message]) => <li key={field}><a href={`#${field}`}>{message}</a></li>)}</ul>
                  </div>
                )}
                {requestError && <p className="repair-request-error" role="alert">{requestError}</p>}

                <div className="repair-form-grid">
                <RepairField label="Your name" id="customerName" error={errors.customerName} required icon={<UserRound size={16} aria-hidden="true" />}>
                  <input id="customerName" name="customerName" autoComplete="name" maxLength={100} placeholder="e.g., Jane Smith" required value={values.customerName} onChange={event => updateField("customerName", event.target.value)} aria-invalid={Boolean(errors.customerName)} aria-describedby={errors.customerName ? "customerName-error" : undefined} />
                </RepairField>
                <RepairField label="Mobile number" id="phoneNumber" error={errors.phoneNumber} required hint="Indian mobile number, with or without +91." icon={<Phone size={15} aria-hidden="true" />} prefix={<span className="repair-phone-prefix" aria-label="India country code"><span className="repair-indian-flag" aria-hidden="true"><i /><i /><i /><b /></span> +91</span>}>
                  <input id="phoneNumber" name="phoneNumber" type="tel" inputMode="tel" autoComplete="tel-national" maxLength={20} placeholder="98765 43210" required value={values.phoneNumber} onChange={event => updateField("phoneNumber", event.target.value)} aria-invalid={Boolean(errors.phoneNumber)} aria-describedby={errors.phoneNumber ? "phoneNumber-error" : "phoneNumber-hint"} />
                </RepairField>
                <RepairField label="Device brand" id="deviceBrand" error={errors.deviceBrand} required icon={<Smartphone size={16} aria-hidden="true" />}>
                  <input id="deviceBrand" name="deviceBrand" autoComplete="off" maxLength={80} placeholder="e.g., Apple, Samsung, Google" required value={values.deviceBrand} onChange={event => updateField("deviceBrand", event.target.value)} aria-invalid={Boolean(errors.deviceBrand)} aria-describedby={errors.deviceBrand ? "deviceBrand-error" : undefined} />
                </RepairField>
                <RepairField label="Device model" id="deviceModel" error={errors.deviceModel} required icon={<TabletSmartphone size={16} aria-hidden="true" />}>
                  <input id="deviceModel" name="deviceModel" autoComplete="off" maxLength={120} placeholder="e.g., iPhone 15 Pro, Galaxy S24" required value={values.deviceModel} onChange={event => updateField("deviceModel", event.target.value)} aria-invalid={Boolean(errors.deviceModel)} aria-describedby={errors.deviceModel ? "deviceModel-error" : undefined} />
                </RepairField>
                <RepairField label="Repair issue" id="repairIssue" error={errors.repairIssue} required icon={<Wrench size={16} aria-hidden="true" />}>
                  <input id="repairIssue" name="repairIssue" maxLength={150} placeholder="e.g., Screen damage, battery issue, liquid damage" required value={values.repairIssue} onChange={event => updateField("repairIssue", event.target.value)} aria-invalid={Boolean(errors.repairIssue)} aria-describedby={errors.repairIssue ? "repairIssue-error" : undefined} />
                </RepairField>
                <RepairField label="Preferred repair date" id="preferredAppointmentDate" error={errors.preferredAppointmentDate} required icon={<CalendarDays size={16} aria-hidden="true" />}>
                  <input id="preferredAppointmentDate" name="preferredAppointmentDate" type="date" min={dateInputMinimum} required value={values.preferredAppointmentDate} onChange={event => updateField("preferredAppointmentDate", event.target.value)} aria-invalid={Boolean(errors.preferredAppointmentDate)} aria-describedby={errors.preferredAppointmentDate ? "preferredAppointmentDate-error" : undefined} />
                </RepairField>
                <RepairField label="Preferred time slot" id="preferredAppointmentTime" error={errors.preferredAppointmentTime} required className="repair-field-wide" icon={<Clock3 size={16} aria-hidden="true" />} trailingIcon={<ChevronDown size={16} aria-hidden="true" />}>
                  <select id="preferredAppointmentTime" name="preferredAppointmentTime" required value={values.preferredAppointmentTime} onChange={event => updateField("preferredAppointmentTime", event.target.value)} aria-invalid={Boolean(errors.preferredAppointmentTime)} aria-describedby={errors.preferredAppointmentTime ? "preferredAppointmentTime-error" : undefined}>
                    <option value="">Choose a time (e.g., 10:00 AM)</option>
                    {REPAIR_TIME_SLOTS.map(slot => <option value={slot.value} key={slot.value}>{slot.label}</option>)}
                  </select>
                </RepairField>
                <RepairField label="Service address" id="customerAddress" error={errors.customerAddress} required className="repair-field-wide" hint="Include your area and city." icon={<MapPin size={16} aria-hidden="true" />} controlClassName="repair-control-textarea">
                  <textarea id="customerAddress" name="customerAddress" autoComplete="street-address" rows={2} maxLength={500} placeholder="Your full address, apartment, area, and city" required value={values.customerAddress} onChange={event => updateField("customerAddress", event.target.value)} aria-invalid={Boolean(errors.customerAddress)} aria-describedby={errors.customerAddress ? "customerAddress-error" : "customerAddress-hint"} />
                </RepairField>
                <RepairField label="Anything else we should know? (Optional)" id="issueDescription" error={errors.issueDescription} className="repair-field-wide" icon={<MessageSquare size={16} aria-hidden="true" />} controlClassName="repair-control-textarea">
                  <textarea id="issueDescription" name="issueDescription" rows={2} maxLength={5000} placeholder="Describe symptoms, damage, or any details that may help. Up to 5,000 characters." value={values.issueDescription} onChange={event => updateField("issueDescription", event.target.value)} aria-invalid={Boolean(errors.issueDescription)} aria-describedby={errors.issueDescription ? "issueDescription-error" : undefined} />
                </RepairField>
                </div>
              </div>
              <div className="repair-form-footer">
                <p><LockKeyhole size={15} aria-hidden="true" /> Your details are used securely to manage this repair request.</p>
                <button className="button primary repair-submit-button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? <><LoaderCircle size={17} className="repair-spinner" aria-hidden="true" /> Sending request…</> : <>Request a repair <ArrowRight size={17} aria-hidden="true" /></>}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

function RepairField({ label, id, error, required = false, hint, className = "", icon, trailingIcon, prefix, controlClassName = "", children }: {
  label: string;
  id: RepairBookingField;
  error?: string;
  required?: boolean;
  hint?: string;
  className?: string;
  icon?: ReactNode;
  trailingIcon?: ReactNode;
  prefix?: ReactNode;
  controlClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={`repair-field ${className}`}>
      <label htmlFor={id}>{label}{required && <span className="repair-required" aria-hidden="true"> *</span>}</label>
      <div className={`repair-control${error ? " repair-control-invalid" : ""}${controlClassName ? ` ${controlClassName}` : ""}`}>
        {prefix}
        {icon && <span className="repair-field-icon">{icon}</span>}
        {children}
        {trailingIcon && <span className="repair-field-trailing-icon">{trailingIcon}</span>}
      </div>
      {hint && <small className="repair-field-hint" id={`${id}-hint`}>{hint}</small>}
      {error && <small className="repair-field-error" id={`${id}-error`}>{error}</small>}
    </div>
  );
}
