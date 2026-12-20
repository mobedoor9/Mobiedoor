export type AdminEnquiry = {
  id: string;
  status: string;
  adminNotes?: string | null;
  createdAt: string;
  name?: string;
  customerName?: string;
  contactName?: string;
  companyName?: string;
  email?: string;
  phoneNumber?: string;
  message?: string;
  additionalDescription?: string | null;
  city?: string;
  deviceBrand?: string;
  deviceModel?: string;
  deviceCondition?: string;
  purchaseYear?: number | null;
};

export function phoneCallHref(phoneNumber: string) {
  const normalized = phoneNumber.trim().replace(/[\s().-]/g, "");
  return /^\+?\d+$/.test(normalized) && normalized.replace(/\D/g, "").length >= 7 ? `tel:${normalized}` : null;
}

export function AdminEnquiryDetails({ enquiry, categoryLabel }: { enquiry: AdminEnquiry; categoryLabel: string }) {
  const customerName = enquiry.contactName ?? enquiry.name ?? enquiry.customerName ?? enquiry.companyName ?? "Customer";
  const message = enquiry.message ?? enquiry.additionalDescription ?? "";
  const hasLongMessage = Array.from(message).length > 220;
  const messagePreview = hasLongMessage ? `${Array.from(message).slice(0, 220).join("").trimEnd()}…` : message;
  const deviceDescription = [enquiry.deviceBrand, enquiry.deviceModel].filter(Boolean).join(" ");
  const phoneHref = enquiry.phoneNumber ? phoneCallHref(enquiry.phoneNumber) : null;

  return <div className="enquiry-details">
    <div className="enquiry-details-heading">
      <strong>{customerName}</strong>
      {enquiry.companyName && enquiry.companyName !== customerName && <small>{enquiry.companyName}</small>}
    </div>
    <div className="enquiry-contact-meta">
      <span className="enquiry-category">{categoryLabel}</span>
      {enquiry.email ? <a href={`mailto:${enquiry.email}`}>{enquiry.email}</a> : <span>Email not provided</span>}
      {enquiry.phoneNumber && (phoneHref
        ? <a className="enquiry-phone" href={phoneHref}>{enquiry.phoneNumber}</a>
        : <span className="enquiry-phone">{enquiry.phoneNumber}</span>)}
      <small>Submitted {new Date(enquiry.createdAt).toLocaleString("en-IN")}</small>
    </div>
    {(deviceDescription || enquiry.deviceCondition || enquiry.city || enquiry.purchaseYear) && <p className="enquiry-extra-details">
      {deviceDescription && <span>Device: {deviceDescription}</span>}
      {enquiry.deviceCondition && <span>Condition: {enquiry.deviceCondition}</span>}
      {enquiry.purchaseYear && <span>Purchase year: {enquiry.purchaseYear}</span>}
      {enquiry.city && <span>City: {enquiry.city}</span>}
    </p>}
    <div className="enquiry-message">
      <p className="enquiry-message-preview">{messagePreview || "No additional description provided."}</p>
      {hasLongMessage && <details className="enquiry-message-full">
        <summary>View full message</summary>
        <p>{message}</p>
      </details>}
    </div>
  </div>;
}
