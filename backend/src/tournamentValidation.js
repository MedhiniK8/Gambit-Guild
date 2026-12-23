const TYPES = new Set(['CLASSICAL', 'RAPID', 'BLITZ']);
const RATINGS = new Set(['FIDE_RATED', 'UNRATED']);
const FORMATS = new Set(['SWISS', 'ROUND_WISE_POINTS']);

const text = (body, key) => typeof body?.[key] === 'string' ? body[key].trim() : '';
const optionalDate = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

export function validateAttachments(attachments = []) {
  if (!Array.isArray(attachments) || attachments.length > 4 ||
      attachments.filter((file) => file?.kind === 'BROCHURE').length > 1 ||
      attachments.filter((file) => file?.kind === 'IMAGE').length > 3) {
    return { error: 'Attach one brochure and up to three images.' };
  }
  let total = 0;
  const files = [];
  for (const file of attachments) {
    if (!file || !['BROCHURE', 'IMAGE'].includes(file.kind) || typeof file.name !== 'string' ||
        !file.name.trim() || file.name.length > 200 || typeof file.data !== 'string' ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)) return { error: 'Invalid attachment.' };
    const content = Buffer.from(file.data, 'base64');
    const pdf = content.subarray(0, 5).toString() === '%PDF-';
    const png = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = content[0] === 255 && content[1] === 216 && content[2] === 255;
    const validType = (file.mimeType === 'application/pdf' && pdf) ||
      (file.mimeType === 'image/png' && png) || (file.mimeType === 'image/jpeg' && jpeg);
    total += content.length;
    if (!validType || (file.kind === 'IMAGE' && pdf) || !content.length ||
        content.length > (file.kind === 'BROCHURE' ? 1500000 : 750000) || total > 3000000) {
      return { error: 'Use PDF, PNG or JPEG brochures (max 1.5 MB), PNG/JPEG images (max 750 KB each), and max 3 MB total.' };
    }
    files.push({ name: file.name, kind: file.kind, mimeType: file.mimeType, content });
  }
  return { files };
}

export const DEFAULT_ALLOWED_SCORES = Object.freeze([0, 0.5, 1]);

export function normalizeAllowedScores(value) {
  if (!Array.isArray(value) || !value.length) return [...DEFAULT_ALLOWED_SCORES];
  const unique = [...new Set(value.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0 && v <= 10))];
  return unique.length >= 2 ? unique.sort((a, b) => a - b) : [...DEFAULT_ALLOWED_SCORES];
}

export function validateTournamentInput(body, { partial = false } = {}) {
  const fields = ['name', 'venue', 'associations', 'description', 'prizePool'];
  const values = {};
  for (const key of fields) {
    if (!partial || body?.[key] !== undefined) values[key] = text(body, key);
  }
  if (!partial && (!values.name || !values.venue || !values.associations)) {
    return { error: 'Tournament name, venue, and organizing associations are required.' };
  }
  if (values.name?.length > 200 || values.venue?.length > 300 || values.associations?.length > 500 ||
      values.description?.length > 5000 || values.prizePool?.length > 100) {
    return { error: 'Tournament text exceeds the permitted field limits.' };
  }

  const dateKeys = ['startsAt', 'endsAt', 'registrationOpensAt', 'registrationClosesAt'];
  for (const key of dateKeys) {
    if (!partial || body?.[key] !== undefined) {
      const date = optionalDate(body?.[key]);
      if (body?.[key] !== undefined && date === null) return { error: `Invalid ${key}.` };
      if (date) values[key] = new Date(Math.floor(date.getTime() / 1000) * 1000);
    }
  }
  if (!partial && (!values.startsAt || values.startsAt.getUTCFullYear() < 1900 || values.startsAt.getUTCFullYear() > 2100)) {
    return { error: 'A valid tournament start date and time is required.' };
  }
  if (values.endsAt && values.startsAt && values.endsAt < values.startsAt) return { error: 'Tournament end must be after its start.' };
  if (values.registrationOpensAt && values.registrationClosesAt && values.registrationClosesAt < values.registrationOpensAt) return { error: 'Registration closing must be after registration opening.' };
  if (values.registrationClosesAt && values.startsAt && values.registrationClosesAt > values.startsAt) return { error: 'Registration must close before the tournament starts.' };

  const enumFields = { tournamentType: TYPES, ratingCategory: RATINGS, format: FORMATS };
  for (const [key, allowed] of Object.entries(enumFields)) {
    if (!partial || body?.[key] !== undefined) {
      const value = text(body, key).toUpperCase();
      if (value && !allowed.has(value)) return { error: `Invalid ${key}.` };
      if (value) values[key] = value;
    }
  }
  const integerFields = ['maxParticipants', 'totalRounds', 'timeControlMinutes', 'incrementSeconds', 'defaultArrivalGraceMinutes'];
  for (const key of integerFields) {
    if (body?.[key] !== undefined && body?.[key] !== '') {
      const value = Number(body?.[key]);
      if (!Number.isSafeInteger(value) || value < 0 || (key === 'totalRounds' && value < 1)) return { error: `Invalid ${key}.` };
      values[key] = value;
    }
  }
  if (values.maxParticipants === 0) return { error: 'maxParticipants must be greater than zero.' };
  if (body?.entryFee !== undefined) {
    const value = Number(body.entryFee);
    if (!Number.isFinite(value) || value < 0) return { error: 'Invalid entryFee.' };
    values.entryFee = value;
  }
  for (const key of ['upiPaymentInstructions', 'ratingEligibility']) {
    if (body?.[key] !== undefined) {
      values[key] = text(body, key);
      if (values[key].length > 2000) return { error: `${key} exceeds the permitted field limit.` };
    }
  }
  for (const key of ['ageCategories', 'sections']) {
    if (body?.[key] !== undefined) {
      if (!Array.isArray(body?.[key]) || body[key].some((item) => typeof item !== 'string' || item.trim().length > 100) || body[key].length > 30) return { error: `Invalid ${key}.` };
      values[key] = body[key].map((item) => item.trim());
    }
  }
  for (const key of ['requireAadhaar', 'requireStateAssociationId']) {
    if (body?.[key] !== undefined) {
      if (typeof body[key] === 'boolean') {
        values[key] = body[key];
      } else if (body[key] === 'true' || body[key] === 'false') {
        values[key] = body[key] === 'true';
      } else {
        return { error: `Invalid ${key}.` };
      }
    }
  }
  if (body?.allowedScores !== undefined && body?.allowedScores !== '') {
    const rawList = Array.isArray(body.allowedScores)
      ? body.allowedScores
      : String(body.allowedScores).split(',').map((item) => item.trim()).filter(Boolean);
    if (!rawList.length || rawList.length > 6) {
      return { error: 'allowedScores must contain between 2 and 6 numeric score values.' };
    }
    const parsed = rawList.map((item) => Number(item));
    if (parsed.some((n) => !Number.isFinite(n) || n < 0 || n > 10)) {
      return { error: 'allowedScores values must be numbers between 0 and 10.' };
    }
    const unique = [...new Set(parsed)].sort((a, b) => a - b);
    if (unique.length < 2) {
      return { error: 'allowedScores must contain at least 2 distinct score values.' };
    }
    values.allowedScores = unique;
  }
  return { values };
}
