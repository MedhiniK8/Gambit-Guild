const MAX_DOCUMENT_SIZE = 2 * 1024 * 1024;
const MAX_TOTAL_DOCUMENT_SIZE = 5 * 1024 * 1024;
const DOCUMENT_KINDS = new Set(['AADHAAR', 'PAYMENT_SCREENSHOT', 'STATE_ASSOCIATION_ID']);

const text = (value) => typeof value === 'string' ? value.trim() : '';

export function validateRegistrationInput(body, tournament) {
  const fullName = text(body?.fullName);
  const address = text(body?.address);
  const mobile = text(body?.mobile);
  const alternativeMobile = text(body?.alternativeMobile);
  const submittedDob = new Date(body?.dob || '');
  if (!fullName || fullName.length > 200 || !address || address.length > 1000 || !/^\+?[0-9 ()-]{7,20}$/.test(mobile)) {
    return { error: 'Full name, address, and a valid mobile number are required.' };
  }
  if (alternativeMobile && !/^\+?[0-9 ()-]{7,20}$/.test(alternativeMobile)) return { error: 'Invalid alternative mobile number.' };
  if (!Number.isFinite(submittedDob.getTime()) || submittedDob > new Date()) return { error: 'A valid date of birth is required.' };
  const age = calculateAge(submittedDob, tournament.startsAt);
  const ageCategory = text(body?.ageCategory);
  if (Array.isArray(tournament.ageCategories) && tournament.ageCategories.length) {
    if (!ageCategory || !tournament.ageCategories.includes(ageCategory)) return { error: 'Select a valid age category for this tournament.' };
    const limit = Number(ageCategory.match(/^U(\d+)$/i)?.[1]);
    if (Number.isFinite(limit) && age >= limit) return { error: 'The player does not meet the selected age category.' };
  }
  const selectedSection = text(body?.selectedSection);
  if (Array.isArray(tournament.sections) && tournament.sections.length && !tournament.sections.includes(selectedSection)) return { error: 'Select a valid tournament section.' };
  const rating = Number(body?.standardRating || body?.rating || 0);
  for (const key of ['rapidRating', 'blitzRating', 'standardRating']) if (body?.[key] !== undefined && body[key] !== '' && numberOrNull(body[key]) === null) return { error: `Invalid ${key}.` };
  if (tournament.ratingEligibility && rating && !ratingMatchesEligibility(rating, tournament.ratingEligibility)) return { error: 'The player rating does not meet this tournament eligibility.' };
  const paid = Number(tournament.entryFee || 0) > 0;
  const amountPaid = body?.amountPaid === '' || body?.amountPaid === undefined ? null : Number(body.amountPaid);
  if (body?.amountPaid !== undefined && body.amountPaid !== '' && (!Number.isFinite(amountPaid) || amountPaid < 0)) return { error: 'Invalid amount paid.' };
  if (paid && (!Number.isFinite(amountPaid) || amountPaid < Number(tournament.entryFee))) return { error: 'The configured entry fee must be paid before submitting registration.' };
  if (body?.upiTransactionId && text(body.upiTransactionId).length > 200) return { error: 'UPI transaction ID is too long.' };
  if (paid && !text(body?.upiTransactionId)) return { error: 'UPI transaction ID is required for paid tournaments.' };
  return { values: {
    fullName, dob: submittedDob, ageAtTournament: age, fideId: text(body?.fideId) || null,
    gender: text(body?.gender) || null, stateFederation: text(body?.stateFederation) || null,
    address, rapidRating: numberOrNull(body?.rapidRating), blitzRating: numberOrNull(body?.blitzRating),
    standardRating: numberOrNull(body?.standardRating), mobile, alternativeMobile: alternativeMobile || null,
    amountPaid, upiTransactionId: text(body?.upiTransactionId) || null, senderUpiVpa: text(body?.senderUpiVpa) || null,
    refundDetails: text(body?.refundDetails) || null, selectedSection: selectedSection || null, ageCategory: ageCategory || null,
    paymentRequired: paid
  }};
}

export function validateRegistrationDocuments(documents, {
  paymentRequired,
  requireAadhaar = true,
  requireStateAssociationId = false,
  existingDocumentKinds = []
} = {}) {
  if (!Array.isArray(documents) || documents.length > 3) return { error: 'Upload no more than three registration documents.' };
  const seen = new Set(); let total = 0; const files = [];
  for (const document of documents) {
    if (!document || !DOCUMENT_KINDS.has(document.kind) || seen.has(document.kind) || typeof document.name !== 'string' || document.name.length > 200 || typeof document.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(document.data)) return { error: 'Invalid registration document.' };
    const content = Buffer.from(document.data, 'base64');
    const png = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = content[0] === 255 && content[1] === 216 && content[2] === 255;
    const pdf = content.subarray(0, 5).toString() === '%PDF-';
    const valid = (document.mimeType === 'image/png' && png) || (document.mimeType === 'image/jpeg' && jpeg) || (document.mimeType === 'application/pdf' && pdf);
    if (!valid || !content.length || content.length > MAX_DOCUMENT_SIZE) return { error: 'Registration documents must be valid PDF, PNG, or JPEG files up to 2 MB each.' };
    seen.add(document.kind); total += content.length; files.push({ kind: document.kind, name: document.name, mimeType: document.mimeType, size: content.length, content });
  }
  if (total > MAX_TOTAL_DOCUMENT_SIZE) return { error: 'Registration documents exceed the 5 MB total limit.' };
  const satisfied = new Set([...existingDocumentKinds, ...seen]);
  if (requireAadhaar && !satisfied.has('AADHAAR')) return { error: 'An identity document is required.' };
  if (requireStateAssociationId && !satisfied.has('STATE_ASSOCIATION_ID')) return { error: 'A State Chess Association ID document is required for this tournament.' };
  if (paymentRequired && !satisfied.has('PAYMENT_SCREENSHOT')) return { error: 'Payment evidence is required for this tournament.' };
  return { files };
}

function numberOrNull(value) { if (value === '' || value === undefined || value === null) return null; const number = Number(value); return Number.isFinite(number) && number >= 0 && number <= 4000 ? number : null; }
function calculateAge(dob, eventDate) { const event = new Date(eventDate); let age = event.getUTCFullYear() - dob.getUTCFullYear(); if (event.getUTCMonth() < dob.getUTCMonth() || (event.getUTCMonth() === dob.getUTCMonth() && event.getUTCDate() < dob.getUTCDate())) age -= 1; return age; }
function ratingMatchesEligibility(rating, eligibility) { const range = String(eligibility).match(/(\d+)\s*-\s*(\d+)/); if (range) return rating >= Number(range[1]) && rating <= Number(range[2]); const minimum = String(eligibility).match(/(?:>=|minimum\s+)(\d+)/i); if (minimum) return rating >= Number(minimum[1]); const maximum = String(eligibility).match(/(?:<=|maximum\s+)(\d+)/i); if (maximum) return rating <= Number(maximum[1]); return true; }
