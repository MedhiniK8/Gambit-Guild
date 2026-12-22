import { getMongoClient, getMongoDatabase } from '../mongoClient.js';
import { generateId } from '../idGenerator.js';

export class DuplicateRegistrationError extends Error { constructor() { super('The player is already registered for this tournament.'); this.code = 'DUPLICATE_REGISTRATION'; } }

export function createRegistrationsRepository({ getDatabase = getMongoDatabase, getClient = getMongoClient, allocateId = generateId, now = () => new Date() } = {}) {
  const registrations = () => getDatabase().collection('registrations');
  const documents = () => getDatabase().collection('registration_documents');
  const tournaments = () => getDatabase().collection('tournaments');
  const withTransaction = async (operation) => { const session = getClient().startSession(); try { return await session.withTransaction(() => operation(session)); } finally { await session.endSession(); } };

  async function createRegistration({ tournamentId, tournamentName, playerId, values, files, resubmittedFromRegistrationId = null }) {
    const id = await allocateId('registrations'); const timestamp = now();
    const registration = { _id: id, tournamentId, tournamentName, playerId, resubmittedFromRegistrationId, ...values, status: 'PENDING', paymentStatus: values.paymentRequired ? 'PENDING' : 'NOT_REQUIRED', reviewReason: null, reviewedBy: null, reviewedAt: null, statusHistory: [], paymentHistory: [], createdAt: timestamp, updatedAt: timestamp, documents: [] };
    const fileDocuments = [];
    for (const file of files) { const documentId = await allocateId('registration_documents'); registration.documents.push({ id: documentId, kind: file.kind, name: file.name, mimeType: file.mimeType, size: file.size }); fileDocuments.push({ _id: documentId, registrationId: id, tournamentId, playerId, kind: file.kind, name: file.name, mimeType: file.mimeType, size: file.size, content: file.content, createdAt: timestamp }); }
    try {
      await withTransaction(async (session) => { await registrations().insertOne(registration, { session }); for (const file of fileDocuments) await documents().insertOne(file, { session }); });
    } catch (error) {
      if (error?.code === 11000 || error?.code === 'DUPLICATE_REGISTRATION') throw new DuplicateRegistrationError();
      throw error;
    }
    return id;
  }

  async function findById(id) { return registrations().findOne({ _id: id }); }
  async function findForPlayer(id, playerId) { const registration = await registrations().findOne({ _id: id, playerId }); return registration ? publicRegistration(registration) : null; }
  async function getForPlayerEdit(id, playerId) { const registration = await registrations().findOne({ _id: id, playerId }); return registration ? publicRegistration(registration) : null; }
  async function listForPlayer(playerId) { const list = await registrations().find({ playerId }).sort({ createdAt: -1 }).toArray(); return list.map(publicRegistration); }
  async function listForOrganizer({ tournamentId, status, search } = {}) {
    const filter = {}; if (Number.isSafeInteger(tournamentId)) filter.tournamentId = tournamentId; if (status && ['PENDING', 'APPROVED', 'REJECTED'].includes(status)) filter.status = status;
    let list = await registrations().find(filter).sort({ createdAt: -1 }).toArray();
    if (search) { const needle = String(search).toLowerCase(); list = list.filter((item) => String(item._id).includes(needle) || item.fullName.toLowerCase().includes(needle)); }
    return list.map(organizerRegistration);
  }
  async function getOrganizerRegistration(id) { const registration = await findById(id); return registration ? organizerRegistration(registration) : null; }
  async function getDocument(registrationId, documentId) { return documents().findOne({ registrationId, _id: documentId }); }
  async function updatePayment(id, organizerId, status, reason) {
    const allowed = ['VERIFIED', 'REJECTED']; if (!allowed.includes(status)) return { error: 'Invalid payment status.' };
    if (status === 'REJECTED' && (!reason || reason.trim().length < 3 || reason.length > 1000)) return { error: 'A payment rejection reason is required.' };
    const registration = await findById(id); if (!registration) return { missing: true }; if (!registration.paymentRequired) return { ok: true, unchanged: true }; if (registration.paymentStatus === status) return { ok: true, unchanged: true }; if (registration.paymentStatus !== 'PENDING' && (!reason || reason.trim().length < 3)) return { error: 'A reason is required to correct a previous payment decision.' };
    const timestamp = now(); const update = { paymentStatus: status, paymentReviewReason: status === 'REJECTED' ? reason.trim() : null, paymentReviewedBy: organizerId, paymentReviewedAt: timestamp, updatedAt: timestamp }; const history = { previousStatus: registration.paymentStatus, newStatus: status, reason: update.paymentReviewReason, changedBy: organizerId, changedAt: timestamp };
    await registrations().updateOne({ _id: id, status: 'PENDING' }, { $set: update, $push: { paymentHistory: history } }); return { ok: true };
  }
  async function approve(id, organizerId) {
    const registration = await findById(id); if (!registration) return { missing: true }; if (registration.status !== 'PENDING') return { error: 'Only pending registrations can be approved.' }; if (registration.paymentRequired && registration.paymentStatus !== 'VERIFIED') return { error: 'Payment must be verified before approval.' };
    const timestamp = now(); const history = { previousStatus: registration.status, newStatus: 'APPROVED', reason: null, changedBy: organizerId, changedAt: timestamp }; await registrations().updateOne({ _id: id, status: 'PENDING' }, { $set: { status: 'APPROVED', reviewedBy: organizerId, reviewedAt: timestamp, reviewReason: null, updatedAt: timestamp }, $push: { statusHistory: history } }); return { ok: true };
  }
  async function reject(id, organizerId, reason) {
    if (!reason || reason.trim().length < 3 || reason.length > 1000) return { error: 'A rejection reason is required.' }; const registration = await findById(id); if (!registration) return { missing: true }; if (registration.status !== 'PENDING') return { error: 'Only pending registrations can be rejected.' };
    const timestamp = now(); const history = { previousStatus: registration.status, newStatus: 'REJECTED', reason: reason.trim(), changedBy: organizerId, changedAt: timestamp }; await registrations().updateOne({ _id: id, status: 'PENDING' }, { $set: { status: 'REJECTED', reviewedBy: organizerId, reviewedAt: timestamp, reviewReason: reason.trim(), updatedAt: timestamp }, $push: { statusHistory: history } }); return { ok: true };
  }
  async function listParticipants(tournamentId) { const list = await registrations().find({ tournamentId, status: 'APPROVED' }).sort({ _id: 1 }).toArray(); return list.map((item) => ({ registrationId: item._id, playerId: item.playerId, fullName: item.fullName, section: item.selectedSection, ageCategory: item.ageCategory, fideId: item.fideId, rapidRating: item.rapidRating, blitzRating: item.blitzRating, standardRating: item.standardRating, approvedAt: item.reviewedAt })); }
  async function countActive(tournamentId) { return registrations().countDocuments({ tournamentId, status: { $in: ['PENDING', 'APPROVED'] } }); }
  return { createRegistration, findForPlayer, getForPlayerEdit, listForPlayer, listForOrganizer, getOrganizerRegistration, getDocument, updatePayment, approve, reject, listParticipants, countActive };
}

function publicRegistration(item) { return { id: item._id, tournamentId: item.tournamentId, tournamentName: item.tournamentName, resubmittedFromRegistrationId: item.resubmittedFromRegistrationId, status: item.status, paymentStatus: item.paymentStatus, reviewReason: item.reviewReason, reviewedAt: item.reviewedAt, paymentReviewReason: item.paymentReviewReason, paymentReviewedAt: item.paymentReviewedAt, fullName: item.fullName, dob: item.dob, ageAtTournament: item.ageAtTournament, fideId: item.fideId, gender: item.gender, stateFederation: item.stateFederation, address: item.address, rapidRating: item.rapidRating, blitzRating: item.blitzRating, standardRating: item.standardRating, mobile: item.mobile, alternativeMobile: item.alternativeMobile, amountPaid: item.amountPaid, upiTransactionId: item.upiTransactionId, senderUpiVpa: item.senderUpiVpa, refundDetails: item.refundDetails, selectedSection: item.selectedSection, ageCategory: item.ageCategory, documents: item.documents?.map(({ id, kind, name, mimeType, size }) => ({ id, kind, name, mimeType, size })), statusHistory: item.statusHistory?.map(({ previousStatus, newStatus, reason, changedAt }) => ({ previousStatus, newStatus, reason, changedAt })), paymentHistory: item.paymentHistory?.map(({ previousStatus, newStatus, reason, changedAt }) => ({ previousStatus, newStatus, reason, changedAt })), createdAt: item.createdAt, updatedAt: item.updatedAt }; }
function organizerRegistration(item) { return { ...publicRegistration(item), playerId: item.playerId, dob: item.dob, ageAtTournament: item.ageAtTournament, fideId: item.fideId, gender: item.gender, stateFederation: item.stateFederation, address: item.address, rapidRating: item.rapidRating, blitzRating: item.blitzRating, standardRating: item.standardRating, mobile: item.mobile, alternativeMobile: item.alternativeMobile, amountPaid: item.amountPaid, upiTransactionId: item.upiTransactionId, senderUpiVpa: item.senderUpiVpa, refundDetails: item.refundDetails, paymentReviewReason: item.paymentReviewReason, paymentReviewedBy: item.paymentReviewedBy, paymentReviewedAt: item.paymentReviewedAt, reviewedBy: item.reviewedBy, reviewedAt: item.reviewedAt, documents: item.documents }; }
