/**
 * Journalisation sans secrets.
 *
 * L'événement API Gateway complet contient le corps (mots de passe, codes de
 * réinitialisation, refreshToken) et les en-têtes (Authorization). Il ne doit
 * jamais partir dans CloudWatch : on n'en journalise qu'un résumé.
 * Garde-fou : src/utils/__tests__/journal.test.ts.
 */

export interface ResumeRequete {
  methode?: string;
  ressource?: string;
  requestId?: string;
  userId?: string;
  ip?: string;
}

/**
 * Méthode, ressource (ou chemin), requestId, userId de l'authorizer et IP
 * source. Jamais le corps, les en-têtes ni les paramètres de requête.
 */
export function resumeRequete(event: any): ResumeRequete {
  const ctx = event?.requestContext ?? {};
  const resume: ResumeRequete = {
    methode: event?.httpMethod ?? ctx.httpMethod ?? ctx.http?.method,
    ressource: event?.resource ?? ctx.resourcePath ?? event?.path ?? ctx.http?.path,
    requestId: ctx.requestId,
    userId: ctx.authorizer?.userId ?? ctx.authorizer?.lambda?.userId,
    ip: ctx.identity?.sourceIp ?? ctx.http?.sourceIp,
  };
  for (const cle of Object.keys(resume) as (keyof ResumeRequete)[]) {
    if (resume[cle] === undefined || resume[cle] === null) delete resume[cle];
    else resume[cle] = String(resume[cle]);
  }
  return resume;
}

export interface ResumeErreur {
  name?: string;
  message?: string;
  httpStatusCode?: number;
}

/**
 * Nom, message et, pour une erreur AWS, le code HTTP. Jamais l'objet complet,
 * qui peut embarquer la requête (corps, en-têtes) ou la réponse brute.
 */
export function resumeErreur(err: unknown): ResumeErreur {
  if (err === null || err === undefined) return {};
  if (typeof err !== 'object') return { message: String(err) };
  const e = err as any;
  const resume: ResumeErreur = {};
  if (typeof e.name === 'string') resume.name = e.name;
  if (typeof e.message === 'string') resume.message = e.message;
  const statut = e.$metadata?.httpStatusCode;
  if (typeof statut === 'number') resume.httpStatusCode = statut;
  return resume;
}
