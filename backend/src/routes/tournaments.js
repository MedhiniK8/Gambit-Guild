import express from 'express';

function parseNumericId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function createTournamentRouter({ tournaments, auth, now = () => new Date() }) {
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

  function organizerOnly(req, res, next) {
    if (req.user?.role !== 'ORGANIZER') return res.status(403).json({ error: 'Organizer access required.' });
    next();
  }

  router.get('/tournaments', asyncRoute(async (req, res) => {
    const filter = req.query.status;
    if (filter && !['upcoming', 'past', 'all'].includes(filter)) {
      return res.status(400).json({ error: 'Invalid tournament filter.' });
    }
    res.json({ tournaments: await tournaments.listTournaments(filter) });
  }));

  router.get('/tournaments/:id', asyncRoute(async (req, res) => {
    const id = parseNumericId(req.params.id);
    const tournament = id === null ? null : await tournaments.getTournament(id);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found.' });
    res.json({ tournament });
  }));

  router.get('/tournament-assets/:id', asyncRoute(async (req, res) => {
    const id = parseNumericId(req.params.id);
    const asset = id === null ? null : await tournaments.getAsset(id);
    if (!asset) return res.status(404).json({ error: 'Attachment not found.' });
    res.set('X-Content-Type-Options', 'nosniff').type(asset.mimeType).send(toBuffer(asset.content));
  }));

  router.post('/tournaments', auth, organizerOnly, asyncRoute(async (req, res) => {
    const text = (key) => typeof req.body[key] === 'string' ? req.body[key].trim() : '';
    const name = text('name');
    const venue = text('venue');
    const associations = text('associations');
    const description = text('description');
    const prizePool = text('prizePool');
    const submittedStartsAt = new Date(text('startsAt'));
    if (
      !name ||
      name.length > 200 ||
      !venue ||
      venue.length > 300 ||
      !associations ||
      associations.length > 500 ||
      description.length > 5000 ||
      prizePool.length > 100 ||
      !Number.isFinite(submittedStartsAt.getTime()) ||
      submittedStartsAt.getUTCFullYear() < 1900 ||
      submittedStartsAt.getUTCFullYear() > 2100
    ) {
      return res.status(400).json({ error: 'Enter a tournament name, venue, valid date and time, and organizing associations within the field limits.' });
    }

    const attachments = req.body.attachments ?? [];
    if (
      !Array.isArray(attachments) ||
      attachments.length > 4 ||
      attachments.filter((file) => file?.kind === 'BROCHURE').length > 1 ||
      attachments.filter((file) => file?.kind === 'IMAGE').length > 3
    ) {
      return res.status(400).json({ error: 'Attach one brochure and up to three images.' });
    }

    let total = 0;
    const files = [];
    for (const file of attachments) {
      if (
        !file ||
        !['BROCHURE', 'IMAGE'].includes(file.kind) ||
        typeof file.name !== 'string' ||
        !file.name.trim() ||
        file.name.length > 200 ||
        typeof file.data !== 'string' ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)
      ) {
        return res.status(400).json({ error: 'Invalid attachment.' });
      }
      const content = Buffer.from(file.data, 'base64');
      const pdf = content.subarray(0, 5).toString() === '%PDF-';
      const png = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const jpeg = content[0] === 255 && content[1] === 216 && content[2] === 255;
      const validType = file.mimeType === 'application/pdf' && pdf ||
        file.mimeType === 'image/png' && png ||
        file.mimeType === 'image/jpeg' && jpeg;
      total += content.length;
      if (
        !validType ||
        (file.kind === 'IMAGE' && pdf) ||
        !content.length ||
        content.length > (file.kind === 'BROCHURE' ? 1500000 : 750000) ||
        total > 3000000
      ) {
        return res.status(400).json({ error: 'Use PDF, PNG or JPEG brochures (max 1.5 MB), PNG/JPEG images (max 750 KB each), and max 3 MB total.' });
      }
      files.push({ name: file.name, kind: file.kind, mimeType: file.mimeType, content });
    }

    const startsAt = new Date(`${submittedStartsAt.toISOString().slice(0, 19)}Z`);
    const id = await tournaments.createTournament({
      name,
      venue,
      startsAt,
      prizePool,
      associations,
      description,
      createdBy: req.user.id,
      assets: files
    });
    res.status(201).json({ id, message: 'Tournament added.' });
  }));

  return router;
}

function toBuffer(content) {
  if (Buffer.isBuffer(content)) return content;
  if (content && typeof content.value === 'function') return Buffer.from(content.value(true));
  if (content?.buffer && Number.isInteger(content.position)) {
    return Buffer.from(content.buffer).subarray(0, content.position);
  }
  throw new Error('Stored tournament asset has an invalid binary representation.');
}
